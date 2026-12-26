import { z } from "zod";
import { inboundRoute } from "@/lib/api";

// Adapter for Postmark inbound webhooks (docs/email-ingestion.md, Option C).
// Postmark POSTs JSON with PascalCase fields; the shared secret is passed as a
// `key` query parameter (same convention as the SendGrid adapter):
//   https://{app}/api/inbound-email/postmark?key={INBOUND_EMAIL_SECRET}

const postmarkInput = z.object({
  From: z.string().nullish(),
  To: z.string().nullish(),
  // The actual delivery address (survives forwarding).
  OriginalRecipient: z.string().nullish(),
  Subject: z.string().nullish(),
  TextBody: z.string().max(200_000).nullish(),
  HtmlBody: z.string().max(500_000).nullish(),
  Date: z.string().nullish(),
});

export const POST = inboundRoute(
  (req) => req.nextUrl.searchParams.get("key"),
  async ({ body }) => {
    const data = await body(postmarkInput);
    return {
      from: data.From,
      to: data.To,
      envelopeTo: data.OriginalRecipient,
      subject: data.Subject,
      text: data.TextBody,
      html: data.HtmlBody,
      receivedAt: data.Date,
    };
  }
);
