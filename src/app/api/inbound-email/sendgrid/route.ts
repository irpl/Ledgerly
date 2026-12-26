import { z } from "zod";
import { inboundRoute } from "@/lib/api";
import { AppError, parse } from "@/lib/errors";

// Adapter for SendGrid Inbound Parse (docs/email-ingestion.md, Option B).
// SendGrid POSTs multipart/form-data and cannot set custom headers, so the
// shared secret is passed as a `key` query parameter instead:
//   https://{app}/api/inbound-email/sendgrid?key={INBOUND_EMAIL_SECRET}
// Configure the Parse webhook WITHOUT "POST the raw, full MIME message" so
// SendGrid sends parsed `text`/`html` fields.

const sendgridInput = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  // The actual delivery address: the To: header may name the original
  // (pre-forward) recipient instead.
  envelopeTo: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().max(200_000).optional(),
  html: z.string().max(500_000).optional(),
});

/** SendGrid's `envelope` field is JSON: {"to":["a@b.c"],"from":"..."}. */
function envelopeRecipient(envelope: unknown): string | undefined {
  try {
    return (JSON.parse(String(envelope)) as { to?: string[] } | null)?.to?.[0] || undefined;
  } catch {
    return undefined;
  }
}

export const POST = inboundRoute(
  (req) => req.nextUrl.searchParams.get("key"),
  async ({ req }) => {
    const form = await req.formData().catch(() => null);
    if (!form) throw new AppError("Expected multipart/form-data");
    const fields = Object.fromEntries(form);
    return parse(sendgridInput, { ...fields, envelopeTo: envelopeRecipient(fields.envelope) });
  }
);
