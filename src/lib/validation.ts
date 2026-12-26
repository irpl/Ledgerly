// What the web API and the MCP tools accept. Both use these schemas, so a rule
// lives in one place. Amounts come in as major units (1234.56) and leave as
// BigInt minor units; dates come in as text and leave as `Date`. The
// descriptions are what an MCP client reads.
import { z } from "zod";
import { en } from "zod/locales";
import { ACCOUNT_TYPES, LOAN_KINDS } from "@/lib/account-shared";
import { isoToDateColumn, MAX_DUE_DATE, MIN_DUE_DATE } from "@/lib/bills-shared";
import { FREQUENCIES, PAYMENT_METHODS } from "@/lib/budget-shared";
import { CATEGORY_KINDS } from "@/lib/category-shared";
import { localDayStart } from "@/lib/dates";
import { majorToMinor } from "@/lib/money";
import { MAX_BUDGET_START_DAY, MIN_BUDGET_START_DAY } from "@/lib/period";
import { THEME_IDS } from "@/lib/themes";

// zod loads its English messages itself, but the production build drops that
// line and every message would read "Invalid input".
z.config(en());

/** Keeps every figure, in cents, well inside what a JS number holds exactly. */
const MAX_AMOUNT = 1_000_000_000_000;
const amount = z.number().min(-MAX_AMOUNT).max(MAX_AMOUNT);
const toMinor = (major: number) => BigInt(majorToMinor(major));
const money = amount.transform(toMinor);
/** At least one cent, so a stored amount is never zero. */
const positiveMoney = amount.min(0.01, "Enter an amount of at least 0.01").transform(toMinor);
const nonnegativeMoney = amount.nonnegative("Can't be negative").transform(toMinor);

const id = z.string().min(1);
const label = (max: number) => z.string().trim().min(1, "This can't be blank").max(max);
/** Optional text. Blank or null clears it; left out, it is undefined. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((s) => (s === "" ? null : s));

/** A real calendar date, "YYYY-MM-DD". */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => localDayStart(s) !== null, "Not a real date")
  // Catches two-digit-year typos such as 0026.
  .refine((s) => s >= "1900" && s < "2200", "Check the year");
/** A calendar date → its `Date` at UTC midnight, as date-only fields are stored. */
const calendarDate = z
  .string()
  .transform((s) => s.trim().slice(0, 10))
  .pipe(isoDate)
  .transform(isoToDateColumn);
const moment = (addDays: 0 | 1) =>
  z.string().transform((s, ctx) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(s.trim())
      ? localDayStart(s.trim(), addDays)
      : new Date(Date.parse(s) + addDays);
    const year = date?.getFullYear();
    if (date && year && year >= 1900 && year < 2200) return date;
    ctx.addIssue('Not a valid date. Use "YYYY-MM-DD" or a full ISO timestamp.');
    return z.NEVER;
  });
/** The moment something happened. A date on its own means local midnight, not UTC's. */
export const instant = moment(0);
/** An inclusive "up to", as the exclusive end a query needs: a date covers its whole day. */
export const instantEnd = moment(1);

// ---------- Accounts ----------

export const loanDetailsInput = z.object({
  loanKind: z.enum(LOAN_KINDS),
  originalPrincipal: nonnegativeMoney.describe("Amount borrowed, major units."),
  interestRate: z.number().min(0).max(100).describe("Annual rate as a percentage, e.g. 7.25."),
  termMonths: z.number().int().positive().max(1200),
  startDate: calendarDate.describe("YYYY-MM-DD."),
  monthlyPayment: nonnegativeMoney.describe("Contractual payment, major units."),
  // Loan terms are always replaced whole, so anything left out is cleared.
  monthlyBudget: nonnegativeMoney
    .nullable()
    .default(null)
    .describe("Planned monthly payment when it differs from the contractual one."),
  lender: z.string().trim().max(200).nullable().default(null),
  nextPaymentDate: calendarDate.nullable().default(null).describe("YYYY-MM-DD."),
});

export const accountInput = z.object({
  name: label(200),
  type: z.enum(ACCOUNT_TYPES),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "Use a 3-letter currency code, e.g. JMD")
    .transform((s) => s.toUpperCase())
    .describe("ISO 4217 code, e.g. JMD or USD."),
  openingBalance: money.describe("Signed, major units."),
  creditLimit: positiveMoney.nullish().describe("Credit cards only, major units."),
  monthlyBudget: nonnegativeMoney
    .nullish()
    .describe("Credit cards only: planned monthly spend, major units."),
  color: text(50),
  icon: text(50),
  loanDetails: loanDetailsInput.nullish(),
});
export type AccountInput = z.output<typeof accountInput>;

export const accountPatch = accountInput.partial().extend({ archived: z.boolean().optional() });

// ---------- Categories ----------

export const categoryInput = z.object({
  name: label(100),
  kind: z.enum(CATEGORY_KINDS),
  parentId: z
    .string()
    .nullish()
    .describe("Id of a top-level category to put this one under; null for the top level."),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color, e.g. #3b82f6")
    .nullish()
    .describe("Hex color, e.g. #3b82f6."),
  icon: text(50),
});
export type CategoryInput = z.output<typeof categoryInput>;

// ---------- Transactions and transfers ----------

export const transactionInput = z.object({
  accountId: id,
  amount: positiveMoney.describe("Positive major units, e.g. 4512.35."),
  direction: z.enum(["out", "in"]).describe("Sets the sign: out = spending, in = income."),
  // Forms send an instant with the user's offset resolved (lib/dates.ts).
  occurredAt: instant.describe("When it happened. YYYY-MM-DD or ISO timestamp."),
  categoryId: z.string().nullish(),
  vendorName: text(200).describe("Merchant or payer name."),
  description: text(500),
  notes: text(2000),
});

/** What the web form adds: the bank alert this records, and a check for duplicates. */
export const newTransactionInput = transactionInput.extend({
  rawEmailId: id.optional(),
  allowDuplicate: z.boolean().default(false),
});
export type TransactionInput = z.output<typeof transactionInput> &
  Partial<Pick<z.output<typeof newTransactionInput>, "rawEmailId" | "allowDuplicate">>;

export const transferInput = z
  .object({
    fromAccountId: id,
    toAccountId: id,
    amount: positiveMoney.describe("Amount leaving the source, major units."),
    toAmount: positiveMoney
      .nullish()
      .describe("Amount arriving, major units. Required when the currencies differ."),
    occurredAt: instant.describe("YYYY-MM-DD or ISO timestamp."),
    description: text(500),
    notes: text(2000),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: "Source and destination must differ",
    path: ["toAccountId"],
  });
export type TransferInput = z.output<typeof transferInput>;

// ---------- Budget ----------

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must be YYYY-MM");

export const budgetLineInput = z.object({
  name: label(200),
  categoryId: id,
  amount: positiveMoney.describe("Per occurrence, major units."),
  frequency: z.enum(FREQUENCIES),
  paymentMethod: z.enum(PAYMENT_METHODS),
  fundingAccountId: id,
  active: z.boolean().optional(),
  loanAccountId: id
    .nullish()
    .describe(
      "A loan account this line pays down. Confirmed spending in the line's category is then mirrored onto " +
        "the loan as a payment. The line must be the only one using its category. null removes the link."
    ),
  countPast: z
    .boolean()
    .optional()
    .describe("With loanAccountId: also count transactions recorded before the link was made."),
  loanSplits: z
    .array(z.object({ accountId: id, amount: positiveMoney }))
    .max(10)
    .optional()
    .describe("With loanAccountId: how each payment is shared between accounts; [] sends it all to the loan."),
  dueDate: isoDate
    .refine((s) => s >= MIN_DUE_DATE && s <= MAX_DUE_DATE, "Pick a date between 2000 and 2099")
    .transform(isoToDateColumn)
    .nullish()
    .describe(
      "Makes the line a bill: the first due date (YYYY-MM-DD) — normally the next one not yet paid. Later " +
        "due dates follow the frequency. null makes it an ordinary line again."
    ),
  billMatch: text(100).describe(
    "With dueDate: text a confirmed payment's vendor name or description must contain (case-insensitive) " +
      'to tick the bill off, e.g. "JPS". null or blank: bills are only ticked off by hand.'
  ),
  effectivePeriod: period.optional().describe("Start in this coming budget period instead of now."),
});
export type BudgetLineInput = z.output<typeof budgetLineInput>;

export const billPaidInput = z.object({ dueDate: isoDate });
export const scheduledChangeInput = z.object({ period });

export const incomePlanInput = z.object({
  label: label(200).describe('e.g. "Salary" or "Rental income".'),
  monthlyAmount: nonnegativeMoney.describe("Major units, per month."),
});
export type IncomePlanInput = z.output<typeof incomePlanInput>;

export const periodBudgetOverrideInput = z.object({
  period,
  categoryId: id,
  /** null goes back to what the budget lines said at the time. */
  budgeted: nonnegativeMoney.nullable(),
});

// ---------- Email parser rules ----------

const regex = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((pattern) => {
      try {
        return !!new RegExp(pattern);
      } catch {
        return false;
      }
    }, "Not a valid regular expression");

export const BODY_PATTERN_HELP =
  "JavaScript regular expression with named groups. (?<amount>…) is required; (?<date>…), " +
  "(?<merchant>…) and (?<direction>…) are optional and fill in the rest of the transaction.";

export const parserRuleInput = z.object({
  name: label(200),
  senderMatch: label(500).describe('Substring of the sender address, e.g. "alerts@ncb.com".'),
  subjectPattern: regex(1000)
    .nullish()
    .transform((s) => (s === "" ? null : s))
    .describe("Optional regex the subject must match, to narrow the rule further. null removes it."),
  bodyPattern: regex(2000)
    .refine(
      (p) => p.includes("(?<amount>"),
      "Body pattern must contain a named group (?<amount>…)"
    )
    .describe(BODY_PATTERN_HELP),
  accountId: id.describe("Account the matched transactions belong to."),
  defaultDirection: z
    .enum(["outflow", "inflow"])
    .describe("Used when the pattern has no (?<direction>…) group."),
  // No default here: a change that leaves it out keeps the stored value.
  priority: z
    .number()
    .int()
    .min(0)
    .max(10_000)
    .optional()
    .describe(
      "Evaluation order, lower first (default 100; ties break by name). Every rule whose sender and subject match " +
        "is tried in this order until one body pattern parses, so several rules can share a sender and tell its " +
        "alert types apart by body."
    ),
});
export type ParserRuleInput = z.output<typeof parserRuleInput>;

// ---------- User settings and admin ----------

const email = z
  .string()
  .trim()
  .max(320)
  .pipe(z.email("Enter a valid email address."))
  .transform((s) => s.toLowerCase());
const newPassword = z.string().min(8, "Use at least 8 characters.").max(200);

export const changePasswordInput = z.object({ currentPassword: z.string().min(1), newPassword });
export const adminResetPasswordInput = z.object({ password: newPassword });
export const adminCreateUserInput = z.object({
  email,
  displayName: text(100),
  password: newPassword,
  role: z.enum(["admin", "user"]).default("user"),
});

export const profileInput = z.object({
  email: email.optional(),
  displayName: text(100),
  // Anchor day for the budget period; 1 = calendar months.
  budgetStartDay: z.number().int().min(MIN_BUDGET_START_DAY).max(MAX_BUDGET_START_DAY).optional(),
});

export const themeInput = z.object({ theme: z.enum(THEME_IDS) });

export const forwardAddressInput = z.object({ address: email });

export const apiTokenInput = z.object({
  name: label(100),
  // read = the read-only MCP tools; full = everything the MCP server exposes.
  scope: z.enum(["read", "full"]).default("full"),
  // Left out or null, the token lasts until it is revoked.
  expiresInDays: z.number().int().min(1).max(3650).nullish(),
});
