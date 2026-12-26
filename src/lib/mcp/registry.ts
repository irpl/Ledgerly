// The MCP tool catalog: every tool the server exposes, plus the JSON Schema
// the client sees. Adding a tool means adding it to its file's list — nothing else.
import { z } from "zod";
import type { McpTool } from "@/lib/mcp/types";
import { accountTools } from "@/lib/mcp/tools/accounts";
import { budgetTools } from "@/lib/mcp/tools/budget";
import { categoryTools } from "@/lib/mcp/tools/categories";
import { emailTools } from "@/lib/mcp/tools/email";
import { insightTools } from "@/lib/mcp/tools/insights";
import { profileTools } from "@/lib/mcp/tools/profile";
import { transactionTools } from "@/lib/mcp/tools/transactions";

export const TOOLS: McpTool[] = [
  ...profileTools,
  ...insightTools,
  ...accountTools,
  ...transactionTools,
  ...categoryTools,
  ...budgetTools,
  ...emailTools,
];

export function findTool(name: string): McpTool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

/**
 * Zod → JSON Schema for the wire. `io: "input"` describes what the client must
 * send (before defaults and transforms are applied); `unrepresentable: "any"`
 * keeps a schema that cannot be expressed in JSON Schema from breaking
 * tools/list — it degrades to an unconstrained value instead. The meta-schema
 * pointer is noise to a client, so it is dropped.
 */
function toInputSchema(schema: z.ZodType) {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  delete json.$schema;
  return { type: "object", properties: {}, ...json };
}

export function describeTool({ name, title, description, inputSchema, ...tool }: McpTool) {
  const readOnlyHint = tool.readOnly ?? false;
  return {
    name,
    title,
    description,
    inputSchema: toInputSchema(inputSchema),
    annotations: {
      title,
      readOnlyHint,
      destructiveHint: tool.destructive ?? false,
      idempotentHint: tool.idempotent ?? readOnlyHint,
      /** This server only ever touches the user's own ledger. */
      openWorldHint: false,
    },
  };
}

/** Tool list for a token: read-scoped tokens never see the writing tools. */
export function listTools(scope: "read" | "full") {
  return TOOLS.filter((tool) => scope === "full" || tool.readOnly).map(describeTool);
}
