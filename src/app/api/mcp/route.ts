// MCP endpoint (Streamable HTTP, stateless JSON).
//
// Auth is a personal API token — `Authorization: Bearer ldg_…`, minted in
// Settings → Claude / MCP access. Session cookies are deliberately NOT accepted
// here: a cookie-authenticated endpoint that mutates the ledger would be
// reachable by any site the user's browser visits. A bearer token can only be
// sent by something the user gave it to.
import { NextRequest, NextResponse } from "next/server";
import { authenticateToken, bearerFromHeader, touchToken } from "@/lib/api-tokens";
import { applyScheduledBudgetChanges } from "@/lib/budget";
import {
  ErrorCode,
  LATEST_PROTOCOL_VERSION,
  failure,
  handleRpcMessage,
  type JsonRpcResponse,
} from "@/lib/mcp/protocol";

/** This route reads per-request auth headers; it must never be prerendered. */
export const dynamic = "force-dynamic";

function refuse(
  status: number,
  message: string,
  headers?: HeadersInit,
  code: number = ErrorCode.InvalidRequest
) {
  return NextResponse.json(failure(null, code, message), { status, headers });
}

const unauthorized = (message: string) =>
  refuse(401, message, {
    "WWW-Authenticate": 'Bearer realm="Ledgerly MCP", error="invalid_token"',
  });

export async function POST(req: NextRequest) {
  const raw = bearerFromHeader(req.headers.get("authorization"));
  if (!raw) {
    return unauthorized(
      "Missing bearer token. Send `Authorization: Bearer <token>` using a token from " +
        "Ledgerly → Settings → Claude / MCP access."
    );
  }
  const token = await authenticateToken(raw);
  if (!token) return unauthorized("That API token is unknown, revoked, or expired.");
  touchToken(token.tokenId);
  await applyScheduledBudgetChanges(token.userId, token.budgetStartDay).catch((e) =>
    console.error("Applying scheduled budget changes failed", e)
  );

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return refuse(400, "Request body is not valid JSON.", undefined, ErrorCode.ParseError);
  }

  // A batch is answered with a batch; older clients (protocol 2025-03-26 and
  // earlier) may still send one.
  const isBatch = Array.isArray(body);
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  if (messages.length === 0) return refuse(400, "Empty JSON-RPC batch.");
  const responses: JsonRpcResponse[] = [];
  for (const message of messages) {
    const response = await handleRpcMessage(message, token);
    if (response) responses.push(response);
  }
  // Nothing but notifications: acknowledge with no body, per the spec.
  if (responses.length === 0) return new NextResponse(null, { status: 202 });
  return NextResponse.json(isBatch ? responses : responses[0], {
    headers: {
      "MCP-Protocol-Version": LATEST_PROTOCOL_VERSION,
      // Tokens travel in the request; nothing here is cacheable or shareable.
      "Cache-Control": "no-store",
    },
  });
}

/**
 * The spec lets a server decline the optional server-initiated SSE stream.
 * This one is stateless — every exchange is a single POST — so there is
 * nothing to stream and no session to terminate with DELETE.
 */
export async function GET() {
  return refuse(
    405,
    "This MCP server is stateless: POST JSON-RPC requests to this URL. " +
      "It offers no server-initiated event stream.",
    { Allow: "POST" }
  );
}
export { GET as DELETE };
