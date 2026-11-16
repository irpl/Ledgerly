// Tick a bill's due date off by hand ("Mark paid"), or undo that tick.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUserId } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { isoDate } from "@/lib/validation";
import { isoToDateColumn } from "@/lib/bills-shared";
import { isDueDateOf } from "@/lib/bills";

type Params = { params: Promise<{ id: string }> };

const body = z.object({ dueDate: isoDate });

async function load(req: NextRequest, params: Params["params"]) {
  const userId = await getUserId();
  if (!userId) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { id } = await params;
  const line = await prisma.budgetLine.findFirst({ where: { id, userId } });
  if (!line) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return { error: NextResponse.json({ error: "Invalid input", issues: parsed.error.issues }, { status: 400 }) };
  }
  if (!isDueDateOf(line, parsed.data.dueDate)) {
    return { error: NextResponse.json({ error: "That isn't one of this bill's due dates." }, { status: 400 }) };
  }
  return { line, dueDate: isoToDateColumn(parsed.data.dueDate) };
}

export async function POST(req: NextRequest, { params }: Params) {
  const r = await load(req, params);
  if ("error" in r) return r.error;
  await prisma.billMark.upsert({
    where: { budgetLineId_dueDate: { budgetLineId: r.line.id, dueDate: r.dueDate } },
    create: { budgetLineId: r.line.id, dueDate: r.dueDate },
    update: {},
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const r = await load(req, params);
  if ("error" in r) return r.error;
  await prisma.billMark.deleteMany({ where: { budgetLineId: r.line.id, dueDate: r.dueDate } });
  return NextResponse.json({ ok: true });
}
