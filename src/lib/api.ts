// Server-only: what every API route shares. A handler returns the JSON to send
// (or a Response of its own); a thrown AppError becomes its error response.
import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { getAdminUser, getUserId } from "@/lib/current-user";
import { AppError, parse } from "@/lib/errors";
import {
  ingestInboundEmail,
  rateLimited,
  secretMatches,
  type InboundEmail,
} from "@/lib/inbound-email";
import { SIGNED_OUT } from "@/lib/send";

type Call = {
  req: NextRequest;
  /** The path's one dynamic segment, e.g. the id in /api/accounts/[id]. */
  id: string;
  /** Read and validate the JSON body. */
  body: <S extends z.ZodType>(schema: S) => Promise<z.output<S>>;
};
type Handler<Args> = (args: Args) => Promise<unknown>;

export function route(handle: Handler<Call>, status = 200) {
  return async (req: NextRequest, { params }: { params: Promise<object> }) => {
    try {
      const result = await handle({
        req,
        // A route without a dynamic segment gets no params at all.
        id: Object.values((await params) ?? {})[0],
        body: async (schema) => parse(schema, await req.json().catch(() => null)),
      });
      return result instanceof Response
        ? result
        : NextResponse.json(result ?? { ok: true }, { status });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return NextResponse.json({ error: e.webMessage, issues: e.issues }, { status: e.status });
    }
  };
}

/** The session cookie also comes along when a sibling subdomain's page makes the request. */
function refuseOtherSites({ method, headers }: NextRequest) {
  const from = headers.get("sec-fetch-site");
  if (method !== "GET" && from && from !== "same-origin") throw new AppError("Forbidden", 403);
}

/** A route for the signed-in user. */
export function userRoute(handle: Handler<Call & { userId: string }>, status?: number) {
  return route(async (call) => {
    refuseOtherSites(call.req);
    const userId = await getUserId();
    if (!userId) throw new AppError(SIGNED_OUT, 401);
    return handle({ ...call, userId });
  }, status);
}

/** A route for admins only; `userId` is the admin's. */
export function adminRoute(handle: Handler<Call & { userId: string }>, status?: number) {
  return route(async (call) => {
    refuseOtherSites(call.req);
    const admin = await getAdminUser();
    if (!admin) throw new AppError("Forbidden", 403);
    return handle({ ...call, userId: admin.id });
  }, status);
}

/** An email provider's webhook, let in by the shared secret. `read` picks the email out of it. */
export function inboundRoute(
  secret: (req: NextRequest) => string | null | undefined,
  read: (call: Call) => Promise<InboundEmail>
) {
  return route(async (call) => {
    if (!secretMatches(secret(call.req))) throw new AppError("Unauthorized", 401);
    if (rateLimited()) throw new AppError("Too many requests", 429);
    return ingestInboundEmail(await read(call));
  }, 201);
}
