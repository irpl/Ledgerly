// Server-only: parse bank-alert emails into pending-review transactions (§5.5).
import { runInNewContext } from "node:vm";
import PostalMime from "postal-mime";
import { prisma } from "@/lib/prisma";
import type { Prisma, RawEmail } from "@/generated/prisma/client";
import { upsertVendor } from "@/lib/transactions";
import { localDayStart } from "@/lib/dates";
import { AppError, found, isUniqueViolation } from "@/lib/errors";
import { majorToMinor } from "@/lib/money";
import { instant } from "@/lib/validation";

export type ParsedMime = {
  from: string;
  to: string | null;
  subject: string;
  text: string | null;
  html: string | null;
};

/**
 * Parse a raw RFC-822 / MIME message into clean fields. Used when a webhook
 * forwards the raw email (e.g. the Cloudflare Email Worker) instead of an
 * already-extracted body — decodes quoted-printable/base64 parts and drops
 * the envelope headers that would otherwise pollute rule matching.
 */
export async function parseRawMime(raw: string): Promise<ParsedMime> {
  // Parsing time grows with the square of the number of parts.
  if ((raw.match(/^--/gm)?.length ?? 0) > 500) throw new AppError("The email has too many parts.");
  const email = await PostalMime.parse(raw);
  return {
    from: email.from?.address ?? email.from?.name ?? "",
    // deliveredTo covers Bcc-style delivery where To: doesn't name us.
    to: email.to?.[0]?.address ?? email.deliveredTo ?? null,
    subject: email.subject ?? "",
    text: email.text ?? null,
    html: email.html ?? null,
  };
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
};

/**
 * Crude HTML → text for alert emails that arrive without a text part. Anyone can
 * send one, so no pattern here may rescan the rest of the text from every "<".
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)\b[\s\S]*?(<\/\1>|$)/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^<>]+>/g, " ")
    // In one pass, so that "&amp;lt;" stays the text "&lt;".
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(nbsp|amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) =>
      name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))
    )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

/** "JMD 4,512.35" / "$4,512.35" → minor units, or null. */
export function parseAmount(raw: string): number | null {
  // A dot that ends a currency code ("JMD. 4,512.35") is not a decimal point.
  const number = /\d[\d,]*(\.\d+)?|(?<![A-Za-z])\.\d+/.exec(raw.replace(/(\d) (?=\d{3})/g, "$1"));
  const minor = majorToMinor(Number(number?.[0].replaceAll(",", "")));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Local midnight on a day of the calendar, or null when there is no such day. */
function calendarDay(year: string, month: string | number, day: string): Date | null {
  return localDayStart(`${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`);
}

/** Best-effort date parsing for common bank formats; null when it is no real date. */
export function parseEmailDate(raw: string): Date | null {
  const trimmed = raw.trim();
  // dd-MMM-yyyy or dd MMM yyyy (e.g. "02-Jul-2026")
  let m = /^(\d{1,2})[-\s/]([A-Za-z]{3,})[-\s/](\d{4})/.exec(trimmed);
  if (m) return calendarDay(m[3], (MONTHS[m[2].slice(0, 3).toLowerCase()] ?? NaN) + 1, m[1]);
  // yyyy-mm-dd; one with a time ("…T02:30Z") is an exact moment and is read as such below.
  m = /^(\d{4})-(\d{2})-(\d{2})(?!T\d)/i.exec(trimmed);
  if (m) return calendarDay(m[1], m[2], m[3]);
  // dd/mm/yyyy (day-first — JM convention), or mm/dd/yyyy when it can only be that.
  // Also dd-mm-yyyy, dd.mm.yyyy and dd/mm/yy.
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|[2-9]\d)(?!\d)/.exec(trimmed);
  if (m) {
    const year = m[3].padStart(4, "20");
    return calendarDay(year, m[2], m[1]) ?? calendarDay(year, m[1], m[2]);
  }
  // Date.parse puts a date without a year in 2001.
  const date = instant.safeParse(trimmed).data;
  return date && date.getFullYear() !== 2001 ? date : null;
}

const OUTFLOW = /\b(debit|purchase|withdr|spen[dt])|\b(dr|out|outflow|outgoing)\b/i;
const INFLOW = /\b(credit|deposit|receiv|refund)|\b(cr|in|inflow|incoming)\b/i;

function parseDirection(raw: string | undefined): "outflow" | "inflow" | null {
  const words = raw?.replaceAll("_", " ") ?? "";
  if (OUTFLOW.test(words)) return "outflow";
  return INFLOW.test(words) ? "inflow" : null;
}

export type RuleAttempt = { ruleId: string; ruleName: string; reason: string };

export type ParseOutcome =
  | { status: "parsed"; transactionId: string; ruleId: string }
  | { status: "failed"; reason: string; attempts: RuleAttempt[] }
  | { status: "unparsed" };

/** Rule order everywhere: explicit priority (lower first), then name, then id. */
export const PARSER_RULE_ORDER = [
  { priority: "asc" },
  { name: "asc" },
  { id: "asc" },
] satisfies Prisma.ParserRuleOrderByWithRelationInput[];

// Three-letter English words that are also currency codes would misfire in all-caps alerts.
const CURRENCY_CODES = new Set(
  Intl.supportedValuesOf("currency").filter((c) => !["ALL", "TOP", "TRY", "CUP"].includes(c))
);

/** The currency written right next to an amount ("240.00 USD", "US$240.00"), or null. */
export function currencyAt(body: string, start: number, end: number): string | null {
  const before = body.slice(Math.max(0, start - 8), start);
  if (/\bUS\s*\$\s*$/i.test(before)) return "USD";
  const codes = [
    /^\s*([A-Za-z]{3})\b/.exec(body.slice(end, end + 8))?.[1],
    /\b([A-Za-z]{3})[.\s]*\$?\s*$/.exec(before)?.[1],
  ];
  return codes.map((c) => c?.toUpperCase()).find((c) => c && CURRENCY_CODES.has(c)) ?? null;
}

type Extracted = {
  amountMinor: number;
  currency: string | null;
  direction: "outflow" | "inflow";
  occurredAt: Date;
  merchant: string | null;
};

/**
 * Run a pattern the user wrote. One that backtracks without end is stopped, or
 * it would freeze the app for everyone.
 */
function runPattern(pattern: string, text: string): RegExpExecArray | null {
  const re = new RegExp(pattern, "id");
  return runInNewContext("re.exec(text)", { re, text }, { timeout: 500 });
}

/** Run one rule's body pattern; a string is the reason it didn't fit. */
function extract(
  rule: { bodyPattern: string; defaultDirection: string },
  email: RawEmail
): Extracted | string {
  let match: RegExpExecArray | null;
  try {
    match = runPattern(rule.bodyPattern, email.body);
  } catch (e) {
    return e instanceof SyntaxError
      ? "body pattern is not a valid regex"
      : "body pattern took too long to run";
  }
  if (!match?.groups?.amount) return "body pattern did not match or has no `amount` group";
  const amountMinor = parseAmount(match.groups.amount);
  if (amountMinor === null) return `could not parse amount "${match.groups.amount}"`;
  // From the first digit to the last: a pattern may take in the currency too.
  const { amount } = match.groups;
  const [start, end] = match.indices!.groups!.amount;
  const digits = [start + amount.search(/\d/), end - /\D*$/.exec(amount)![0].length] as const;
  return {
    amountMinor,
    currency: currencyAt(email.body, ...digits),
    direction:
      parseDirection(match.groups.direction) ?? (rule.defaultDirection as "outflow" | "inflow"),
    occurredAt: (match.groups.date ? parseEmailDate(match.groups.date) : null) ?? email.receivedAt,
    // Cut to what the transaction form accepts, or it couldn't be saved again.
    merchant: match.groups.merchant?.trim().slice(0, 200) || null,
  };
}

/**
 * An alert in another currency is estimated at the latest stored rate, with a note
 * saying so; the bank's final amount replaces it in Review.
 */
async function inAccountCurrency(
  { amountMinor, currency }: Extracted,
  accountCurrency: string
): Promise<{ amountMinor: number; notes: string | null }> {
  if (!currency || currency === accountCurrency) return { amountMinor, notes: null };
  const charged = `Charged ${(amountMinor / 100).toFixed(2)} ${currency}`;
  const fx = await prisma.fxRate.findFirst({
    where: { fromCurrency: currency, toCurrency: accountCurrency },
    orderBy: { asOf: "desc" },
  });
  if (!fx) {
    const notes = `${charged}, not converted. Change the amount to ${accountCurrency} before confirming.`;
    return { amountMinor, notes };
  }
  const rate = Number(fx.rate);
  return {
    amountMinor: Math.max(1, Math.round(amountMinor * rate)),
    notes: `${charged}. Amount is an estimate at ${rate}; change it to the final ${accountCurrency} amount.`,
  };
}

/** The category last used with a vendor, unless it is for money going the other way. */
async function rememberedCategory(
  tx: Prisma.TransactionClient,
  vendorId: string | null,
  direction: Extracted["direction"]
): Promise<string | null> {
  if (!vendorId) return null;
  const { defaultCategory } = await tx.vendor.findUniqueOrThrow({
    where: { id: vendorId },
    select: { defaultCategory: { select: { id: true, kind: true } } },
  });
  const wrongKind = direction === "outflow" ? "income" : "expense";
  return defaultCategory && defaultCategory.kind !== wrongKind ? defaultCategory.id : null;
}

/**
 * Run the user's ParserRules against a raw email. Every rule whose sender and
 * subject match is a candidate; candidates are tried in priority order and the
 * first whose body pattern extracts an amount wins, creating one
 * pending-review transaction (balances are untouched until it is confirmed).
 * The email is `failed` only when every candidate fails, and the reason names
 * each rule that was tried.
 */
export async function applyParserRules(email: RawEmail): Promise<ParseOutcome> {
  // Rules are per-user; an unrouted email (no owner) is never parsed.
  if (!email.userId) return { status: "unparsed" };
  const rules = await prisma.parserRule.findMany({
    where: { userId: email.userId },
    include: { account: { select: { currency: true } } },
    orderBy: PARSER_RULE_ORDER,
  });
  const from = email.fromAddress.toLowerCase();
  const attempts: RuleAttempt[] = [];

  for (const rule of rules) {
    // The sender check is the safety gate: a rule is never tried on mail from
    // anyone else, whatever its body pattern would match.
    if (!from.includes(rule.senderMatch.toLowerCase())) continue;
    if (rule.subjectPattern) {
      try {
        if (!runPattern(rule.subjectPattern, email.subject)) continue;
      } catch {
        continue;
      }
    }

    const result = extract(rule, email);
    if (typeof result === "string") {
      attempts.push({ ruleId: rule.id, ruleName: rule.name, reason: result });
      continue;
    }

    const { direction, occurredAt, merchant } = result;
    const { amountMinor, notes } = await inAccountCurrency(result, rule.account.currency);
    const signed = direction === "outflow" ? -BigInt(amountMinor) : BigInt(amountMinor);
    const transaction = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const vendorId = await upsertVendor(tx, email.userId!, merchant, null);
      const categoryId = await rememberedCategory(tx, vendorId, direction);
      const created = await tx.transaction.create({
        data: {
          accountId: rule.accountId,
          amount: signed,
          occurredAt,
          vendorId,
          categoryId,
          description: merchant ?? email.subject.slice(0, 500),
          notes,
          source: "email",
          status: "pending_review",
          rawEmailId: email.id,
        },
      });
      await tx.rawEmail.update({
        where: { id: email.id },
        data: {
          parseStatus: "parsed",
          parseError: null,
          matchedRuleId: rule.id,
          createdTransactionId: created.id,
        },
      });
      return created;
    });

    // First success wins: one email never produces two transactions.
    return { status: "parsed", transactionId: transaction.id, ruleId: rule.id };
  }

  if (attempts.length > 0) {
    const reason = describeFailure(attempts);
    await prisma.rawEmail.update({
      where: { id: email.id },
      data: { parseStatus: "failed", parseError: reason, matchedRuleId: null },
    });
    return { status: "failed", reason, attempts };
  }

  await prisma.rawEmail.update({
    where: { id: email.id },
    data: { parseStatus: "unparsed", parseError: null, matchedRuleId: null },
  });
  return { status: "unparsed" };
}

/** "Tried 2 rules for this sender and subject; none parsed: "A" — …; "B" — …" */
export function describeFailure(attempts: RuleAttempt[]): string {
  const n = attempts.length;
  const head =
    n === 1
      ? "Tried 1 rule for this sender and subject; it did not parse"
      : `Tried ${n} rules for this sender and subject; none parsed`;
  return `${head}: ${attempts.map((a) => `"${a.ruleName}" — ${a.reason}`).join("; ")}`;
}

export const ALREADY_PARSED = "This email already created a transaction.";

/**
 * Run the owner's rules on an email that has no transaction yet: after a rule
 * was fixed, or once an admin has routed it to `owner`.
 */
export async function reparseEmail(
  where: Prisma.RawEmailWhereInput & { id: string },
  owner?: string
): Promise<ParseOutcome> {
  const email = found(
    await prisma.rawEmail.findFirst({ where, include: { transaction: true } }),
    "email",
    where.id
  );
  if (email.transaction) throw new AppError(ALREADY_PARSED, 409);
  if (owner) {
    await prisma.rawEmail.update({ where: { id: email.id }, data: { userId: owner } });
    email.userId = owner;
  }
  try {
    return await applyParserRules(email);
  } catch (e) {
    // Two re-parses at once both pass the check above; the unique
    // Transaction.rawEmailId then rejects the second insert.
    const raced =
      isUniqueViolation(e) &&
      (await prisma.transaction.count({ where: { rawEmailId: email.id } })) > 0;
    throw raced ? new AppError(ALREADY_PARSED, 409) : e;
  }
}
