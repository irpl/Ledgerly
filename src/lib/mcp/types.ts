// Shared types for the MCP tool layer.
//
// Tools are plain async functions over a validated argument object. They never
// see HTTP: the route handler authenticates the bearer token, builds a
// ToolContext, and hands the tool its arguments. An AppError a tool throws is
// for the model to read and act on; anything else is reported as a server bug.
import type { z } from "zod";
import type { ApiTokenScope } from "@/generated/prisma/client";
import { parse } from "@/lib/errors";

export type ToolContext = {
  /** Owner of the token. Every query in every tool is scoped to this id. */
  userId: string;
  scope: ApiTokenScope;
};

type ToolInfo<Schema extends z.ZodType> = {
  name: string;
  /** Human-readable label shown in client UIs. */
  title: string;
  description: string;
  /** True when the tool only reads. Read-scoped tokens may call only these. */
  readOnly?: boolean;
  /** True when a call can destroy data that cannot be reconstructed. */
  destructive?: boolean;
  /** True when repeating the same call has no additional effect. */
  idempotent?: boolean;
  inputSchema: Schema;
};

/** A tool as the dispatcher sees it: arguments arrive untyped, so `run` owns the parse. */
export type McpTool = ToolInfo<z.ZodType> & {
  run: (rawArgs: unknown, ctx: ToolContext) => Promise<unknown>;
};

/** Bind a schema to its handler; `args` stays typed inside `handler`. */
export function defineTool<Schema extends z.ZodType>({
  handler,
  ...info
}: ToolInfo<Schema> & {
  handler: (args: z.output<Schema>, ctx: ToolContext) => Promise<unknown>;
}): McpTool {
  return { ...info, run: async (rawArgs, ctx) => handler(parse(info.inputSchema, rawArgs), ctx) };
}
