// Server-only: shared ingestion pipeline for inbound-email webhooks.
// Provider adapters (JSON webhook, SendGrid Inbound Parse) normalize their
// payloads into InboundEmail and call ingestInboundEmail().
import { createHash, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { createRateLimiter } from "@/lib/rate-limit";
import { applyParserRules, htmlToText, type ParseOutcome } from "@/lib/email-parser";
import { instant } from "@/lib/validation";

export type InboundEmail = {
  from?: string | null;
  to?: string | null;
  /**
   * SMTP envelope recipient (RCPT TO), when the provider reports it separately.
   * Forwarding does not rewrite the To: header, so for a forwarded alert this is
   * the only place the inbound key appears — it must win over `to` for routing.
   */
  envelopeTo?: string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  receivedAt?: string | null;
};

/** "Jane Doe <a@b.c>" / "a@b.c" → "a@b.c" (lowercased), or null. */
export function normalizeAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(raw);
  const bare = angled?.[1] ?? raw.trim();
  return /^[^\s@\0]+@[^\s@\0]+$/.test(bare) ? bare.toLowerCase() : null;
}

/**
 * Route an inbound email to a user (§ multi-user):
 *  a) a recipient local-part carries an inbound key — "key@domain" or
 *     "anything+key@domain" → User.inboundKey. Several recipients may be given
 *     (envelope first, then the To: header, which can be a list); the first key
 *     that resolves wins;
 *  b) sender is one of a user's registered forward addresses (manual forwards
 *     arrive From: the user's own mailbox);
 *  c) otherwise null = unrouted (admin can assign it in the review queue).
 */
export async function resolveInboundUser(
  toAddress: string | null | (string | null)[],
  fromAddress: string
): Promise<string | null> {
  const recipients = (Array.isArray(toAddress) ? toAddress : [toAddress])
    .flatMap((addresses) => addresses?.split(",") ?? [])
    .flatMap((address) => normalizeAddress(address) ?? []);
  const keys = recipients.flatMap((to) => {
    const localPart = to.split("@")[0];
    return [localPart.split("+").pop()!, localPart];
  });
  const users = await prisma.user.findMany({
    where: { inboundKey: { in: keys } },
    select: { id: true, inboundKey: true },
  });
  const byKey = keys.flatMap((key) => users.find((u) => u.inboundKey === key) ?? [])[0];
  if (byKey) return byKey.id;

  const from = normalizeAddress(fromAddress);
  if (from) {
    const forward = await prisma.forwardAddress.findUnique({
      where: { address: from },
      select: { userId: true },
    });
    if (forward) return forward.userId;
  }

  return null;
}

// Shared across all inbound-email endpoints. High enough for a batch of forwarded
// alerts: one refused here is lost.
const limiter = createRateLimiter(300, 60_000);

export function rateLimited(): boolean {
  return limiter.hit("inbound");
}

export function secretMatches(provided: string | null | undefined): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  if (!secret || !provided) return false;
  // Hash both sides so the comparison takes the same time whatever was sent.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(secret));
}

/** Store the raw email, route it to a user, and run that user's parser rules. */
export async function ingestInboundEmail(
  data: InboundEmail
): Promise<{ id: string; outcome: ParseOutcome }> {
  // Postgres can't store a NUL character.
  const clean = (text: string | null | undefined) => text?.replaceAll("\0", "") ?? "";
  // Cut to length, never refused for it: an email refused here is lost.
  const header = (text: string | null | undefined, max: number) => clean(text).trim().slice(0, max);
  const from = header(data.from, 500);
  if (!from) throw new AppError("The email has no `from` address.");
  const to = header(data.to, 5000);
  const envelopeTo = header(data.envelopeTo, 500);
  const body = clean(data.text?.trim() || (data.html ? htmlToText(data.html) : ""));
  // Envelope first: a forwarded alert carries the inbound key there and the
  // original mailbox in To:, so preferring To: would lose the key entirely.
  const userId = await resolveInboundUser([envelopeTo, to], from);

  const email = await prisma.rawEmail.create({
    data: {
      userId,
      fromAddress: from,
      toAddress: envelopeTo || to || null,
      subject: header(data.subject, 1000),
      body,
      receivedAt: instant.safeParse(data.receivedAt).data ?? new Date(),
    },
  });

  // Unrouted emails are never parsed — rules are per-user. The email is saved by
  // now, so a failure here must not make the provider send it again: it waits in
  // the review queue, where it can be re-parsed.
  const outcome = await applyParserRules(email).catch((e): ParseOutcome => {
    console.error(`[inbound-email] parsing ${email.id} failed`, e);
    return { status: "unparsed" };
  });
  return { id: email.id, outcome };
}
