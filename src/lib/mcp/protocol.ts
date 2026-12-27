// Model Context Protocol over JSON-RPC 2.0.
//
// This is a stateless server: every request carries its own bearer token and
// is answered on the spot, so there is no session to resume, no SSE stream to
// keep open, and nothing to clean up if a client disappears. The HTTP shell
// lives in src/app/api/mcp/route.ts; everything here is transport-agnostic and
// unit-testable.
import { z } from "zod";
import { APP_VERSION } from "@/lib/version";
import { localISO } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { findTool, listTools } from "@/lib/mcp/registry";
import type { ToolContext } from "@/lib/mcp/types";

export const LATEST_PROTOCOL_VERSION = "2025-06-18";

/** Older revisions we still answer, newest first. */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  LATEST_PROTOCOL_VERSION,
  "2025-03-26",
  "2024-11-05",
];

export const SERVER_INFO = {
  name: "ledgerly",
  title: "Ledgerly",
  version: APP_VERSION,
};

/**
 * Shown to the model once, at connection. It carries the conventions that are
 * easy to get wrong and expensive when wrong: what the signs mean, which
 * figures are planned versus actual, and when to ask before writing.
 */
export const SERVER_INSTRUCTIONS = [
  "Ledgerly is the user's personal finance ledger: accounts, transactions, budget and debts.",
  "",
  "Conventions:",
  "- Every amount is in major units (4512.35), never cents. Each account carries its own currency;",
  "  never add figures from different currencies together.",
  "- Times are the user's local time with its offset, so the first ten characters are the day.",
  "- Transaction amounts are signed: money out is negative, money in is positive. create_transaction takes a",
  "  positive amount plus a direction.",
  "- Moving money between the user's own accounts — including paying a credit card or loan — is a transfer,",
  "  not an expense. Use create_transfer so both legs stay linked and stay out of income/expense rollups.",
  "- Transactions parsed from bank alerts start as pending_review and do not affect balances until",
  "  confirm_transaction accepts them. Check list_review_queue when the user asks what needs attention.",
  "- Budget lines and the income plan are the *plan*; list_transactions and get_financial_overview are what",
  "  actually happened. get_budget_vs_actual compares them over the user's own budget period, which may not",
  "  be a calendar month.",
  "",
  "Working with this ledger:",
  "- Start with get_profile or list_accounts to learn the account ids, currencies and period anchor.",
  "- Ask the user before deleting anything or editing history you were not asked to touch. Deletions cannot",
  "  be undone; accounts are archived rather than deleted.",
  "- This is real financial data. Report the figures as they are, and say so when something looks wrong",
  "  rather than correcting it silently.",
].join("\n");

// ---------- JSON-RPC envelope ----------

export const JSONRPC_VERSION = "2.0";

export const ErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
} as const;

export type JsonRpcId = string | number | null;

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string } };

const requestSchema = z.object({
  jsonrpc: z.literal(JSONRPC_VERSION),
  // Absent on notifications, which expect no response.
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

function result(id: JsonRpcId, value: unknown): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, result: value };
}

export function failure(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, error: { code, message } };
}

/** Every instant a tool returns, in local time. Date-only fields must already be "YYYY-MM-DD". */
const inLocalTime = (_key: string, value: unknown) =>
  typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    ? localISO(value)
    : value;

/** Tool results are text content; a failed call is flagged rather than thrown. */
function toolResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, inLocalTime, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

// ---------- Method handlers ----------

function handleInitialize(params: unknown) {
  const requested = (params as { protocolVersion?: string } | undefined)?.protocolVersion;
  return {
    // Echo the client's revision when we speak it, else offer our newest and
    // let the client decide whether it can continue.
    protocolVersion:
      requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : LATEST_PROTOCOL_VERSION,
    capabilities: { tools: { listChanged: false } },
    serverInfo: SERVER_INFO,
    instructions: SERVER_INSTRUCTIONS,
  };
}

const callParamsSchema = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

async function callTool({ name, arguments: args }: z.output<typeof callParamsSchema>, ctx: ToolContext) {
  try {
    const tool = findTool(name);
    if (!tool) throw new AppError(`Unknown tool "${name}".`);
    if (!tool.readOnly && ctx.scope === "read") {
      throw new AppError(
        `This API token is read-only, so "${name}" is not available. ` +
          "Create a full-access token in Ledgerly under Settings → Claude / MCP access."
      );
    }
    return toolResult(await tool.run(args, ctx));
  } catch (e) {
    if (e instanceof AppError) {
      const { message, issues } = e;
      return toolResult(
        issues ? { error: `Invalid arguments for "${name}".`, issues } : { error: message },
        true
      );
    }
    // A bug or a database failure: keep the detail server-side, tell the model
    // enough to stop and report rather than retry blindly.
    console.error(`[mcp] tool "${name}" failed`, e);
    return toolResult(
      { error: `"${name}" failed unexpectedly. The error was logged on the server.` },
      true
    );
  }
}

/**
 * Answer one JSON-RPC message. Returns null for notifications, which by
 * definition get no reply — not even an error for an unknown one.
 */
export async function handleRpcMessage(
  message: unknown,
  ctx: ToolContext
): Promise<JsonRpcResponse | null> {
  const parsed = requestSchema.safeParse(message);
  if (!parsed.success) {
    return failure(null, ErrorCode.InvalidRequest, "Not a valid JSON-RPC 2.0 request.");
  }
  const { id, method, params } = parsed.data;
  if (id === undefined) return null;

  switch (method) {
    case "initialize":
      return result(id, handleInitialize(params));
    case "ping":
      return result(id, {});
    case "tools/list":
      return result(id, { tools: listTools(ctx.scope) });
    case "tools/call": {
      const call = callParamsSchema.safeParse(params);
      return call.success
        ? result(id, await callTool(call.data, ctx))
        : failure(
            id,
            ErrorCode.InvalidParams,
            "tools/call needs a tool `name` and an `arguments` object."
          );
    }
    default:
      return failure(id, ErrorCode.MethodNotFound, `Unknown method "${method}".`);
  }
}
