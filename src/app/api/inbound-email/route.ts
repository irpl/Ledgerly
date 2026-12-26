import { z } from "zod";
import { inboundRoute } from "@/lib/api";
import { parseRawMime } from "@/lib/email-parser";

const inboundEmailInput = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().max(200_000).nullish(),
  html: z.string().max(500_000).nullish(),
  // Raw RFC-822/MIME message (e.g. from the Cloudflare Email Worker). When
  // present it takes precedence: we parse clean fields out of it.
  raw: z.string().max(5_000_000).nullish(),
  receivedAt: z.string().nullish(),
});

export const POST = inboundRoute(
  ({ headers }) =>
    headers.get("x-inbound-email-secret") ??
    headers.get("authorization")?.replace(/^Bearer\s+/i, ""),
  async ({ body }) => {
    const data = await body(inboundEmailInput);
    // Prefer fields recovered from the raw MIME; fall back to any provided
    // directly (a plain JSON caller sends from/subject/text/html and no raw).
    const mime = data.raw ? await parseRawMime(data.raw) : null;
    return {
      from: mime?.from || data.from,
      // `data.to` is the caller-supplied recipient — for the Cloudflare Worker
      // that is the SMTP envelope recipient, which is where the inbound key
      // lives on a forwarded alert. `mime.to` is only the To: header.
      envelopeTo: data.to,
      to: mime?.to,
      subject: mime?.subject || data.subject,
      text: mime?.text ?? data.text,
      html: mime?.html ?? data.html,
      receivedAt: data.receivedAt,
    };
  }
);
