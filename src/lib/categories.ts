// Server-only: categories, from the web API and the MCP tools alike.
import type { Prisma } from "@/generated/prisma/client";
import { prisma, userTransaction } from "@/lib/prisma";
import { AppError, found, uniqueOr } from "@/lib/errors";
import type { CategoryInput } from "@/lib/validation";

const DUPLICATE = "A category with that name and kind already exists.";

export async function requireCategory(
  userId: string,
  id: string,
  db: Prisma.TransactionClient = prisma
) {
  return found(await db.category.findFirst({ where: { id, userId } }), "category", id);
}

/**
 * Refuse a parent the category can't have. The tree is two levels deep, which also
 * rules out loops: a parent has no parent of its own, and a category with children
 * can't be moved under another.
 */
async function checkParent(userId: string, parentId: string | null | undefined, id?: string) {
  if (parentId == null) return;
  if (parentId === id) throw new AppError("A category cannot be its own parent.");
  const parent = await prisma.category.findFirst({
    where: { id: parentId, userId },
    select: { parentId: true },
  });
  if (!parent) throw new AppError("Parent category not found.");
  if (parent.parentId) throw new AppError("Pick a top-level category as the parent.");
  if (id && (await prisma.category.count({ where: { parentId: id } })) > 0) {
    throw new AppError("This category has subcategories, so it can't move under another one.");
  }
}

export async function createCategory(userId: string, data: CategoryInput) {
  await checkParent(userId, data.parentId);
  return uniqueOr(DUPLICATE, prisma.category.create({ data: { ...data, userId } }));
}

export async function updateCategory(userId: string, id: string, data: Partial<CategoryInput>) {
  await requireCategory(userId, id);
  await checkParent(userId, data.parentId, id);
  return uniqueOr(DUPLICATE, prisma.category.update({ where: { id }, data }));
}

/** Its transactions stay, uncategorised. Returns how many there were. */
export async function deleteCategory(userId: string, id: string): Promise<number> {
  return userTransaction(userId, async (tx) => {
    const { _count: used, name } = found(
      await tx.category.findFirst({
        where: { id, userId },
        include: { _count: { select: { budgetLines: true, transactions: true } } },
      }),
      "category",
      id
    );
    if (used.budgetLines > 0) {
      throw new AppError(
        `"${name}" is used by ${used.budgetLines} budget line(s). Reassign or delete those first.`,
        409
      );
    }
    const otherBudgets =
      (await tx.budgetLineRevision.count({ where: { categoryId: id } })) +
      (await tx.budgetPeriodActual.count({
        where: { categoryId: id, budgetOverride: { not: null } },
      }));
    if (otherBudgets > 0) {
      throw new AppError(
        `"${name}" has budgets saved for other months, which deleting it would erase. Rename it instead.`,
        409
      );
    }
    await tx.category.delete({ where: { id } });
    return used.transactions;
  });
}
