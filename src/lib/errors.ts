import type { z } from "zod";
import { Prisma } from "@/generated/prisma/client";

/**
 * A refusal the caller should see as is: a JSON error with this `status` on the
 * web, an `isError` result over MCP. Anything else that is thrown is a bug.
 */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly issues?: { field: string; problem: string }[],
    /** What a person on the web sees in place of `message`. */
    readonly webMessage = message
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Untrusted input → what the schema makes of it, or an AppError naming each bad field. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((issue) => ({
    field: issue.path.join(".") || "(root)",
    problem: issue.message,
  }));
  throw new AppError(issues[0].problem, 400, issues);
}

/** The row, or a 404. Another user's id reads the same as one that doesn't exist. */
export function found<T>(row: T | null, what: string, id: string): T {
  if (row === null) {
    const webMessage = `This ${what} no longer exists. Reload the page.`;
    throw new AppError(`No ${what} with id "${id}".`, 404, undefined, webMessage);
  }
  return row;
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Run a write; when it breaks a unique rule, refuse with `message` instead. */
export async function uniqueOr<T>(message: string, write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (e) {
    throw isUniqueViolation(e) ? new AppError(message, 409) : e;
  }
}
