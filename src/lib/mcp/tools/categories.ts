// MCP tools: categories and the vendor memory.
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createCategory, deleteCategory, updateCategory } from "@/lib/categories";
import { CATEGORY_KINDS } from "@/lib/category-shared";
import { listVendors } from "@/lib/transactions";
import { categoryInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";

export const categoryTools = [
  defineTool({
    name: "list_categories",
    title: "List categories",
    description:
      "Every category with its kind (expense, income, or both), parent, and how many transactions use it. " +
      "Categories are per user and unique on name + kind.",
    readOnly: true,
    inputSchema: z.object({
      kind: z.enum(CATEGORY_KINDS).optional().describe("Filter to one kind."),
    }),
    handler: async ({ kind }, { userId }) => {
      const categories = await prisma.category.findMany({
        where: { userId, kind },
        omit: { userId: true },
        orderBy: [{ kind: "asc" }, { name: "asc" }],
        include: { _count: { select: { transactions: true, budgetLines: true } } },
      });
      return {
        categories: categories.map(({ _count, ...category }) => ({
          ...category,
          transactionCount: _count.transactions,
          budgetLineCount: _count.budgetLines,
        })),
      };
    },
  }),
  defineTool({
    name: "create_category",
    title: "Create category",
    description:
      'Create a category. `kind` decides where it can be used: "expense" for spending, "income" for money in, ' +
      '"both" for categories like Transfer. Check list_categories first — a duplicate name and kind is rejected.',
    inputSchema: categoryInput,
    handler: async (args, { userId }) => ({ category: await createCategory(userId, args) }),
  }),
  defineTool({
    name: "update_category",
    title: "Update category",
    description:
      "Rename or restyle a category, or move it under a different parent. Transactions keep their link, so a " +
      "rename applies to history too.",
    inputSchema: categoryInput.partial().extend({ categoryId: z.string() }),
    handler: async ({ categoryId, ...data }, { userId }) => ({
      category: await updateCategory(userId, categoryId, data),
    }),
  }),
  defineTool({
    name: "delete_category",
    title: "Delete category",
    description:
      "Delete a category. Transactions are kept but become uncategorized, so recategorize them first if the " +
      "history matters. A category used by a budget line, now or in a past month, cannot be deleted.",
    destructive: true,
    inputSchema: z.object({ categoryId: z.string() }),
    handler: async ({ categoryId }, { userId }) => ({
      deleted: true,
      uncategorizedTransactions: await deleteCategory(userId, categoryId),
    }),
  }),
  defineTool({
    name: "list_vendors",
    title: "List vendors",
    description:
      "The vendor memory built from past transactions: who the user pays, how often, and the category last used " +
      "with each. Useful for matching a merchant name to the category it usually belongs to.",
    readOnly: true,
    inputSchema: z.object({
      search: z.string().optional().describe("Case-insensitive substring of the vendor name."),
      limit: z.number().int().min(1).max(100).default(25),
    }),
    handler: async ({ search, limit }, { userId }) => ({
      vendors: (await listVendors(userId, search, limit)).map((v) => ({
        id: v.id,
        name: v.name,
        // The stored counter only sorts: it also goes up when a transaction is edited.
        usageCount: v._count.transactions,
        lastUsedAt: v.lastUsedAt,
        defaultCategoryId: v.defaultCategoryId,
        defaultCategory: v.defaultCategory?.name ?? null,
      })),
    }),
  }),
];
