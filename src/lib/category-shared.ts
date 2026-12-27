// Client-safe category types and constants.
import type { loadCategories } from "@/lib/page-data";

export const CATEGORY_KINDS = ["expense", "income", "both"] as const;
export type CategoryKindValue = (typeof CATEGORY_KINDS)[number];

export const CATEGORY_KIND_LABELS: Record<CategoryKindValue, string> = {
  expense: "Expense",
  income: "Income",
  both: "Both",
};

export type CategoryDTO = Awaited<ReturnType<typeof loadCategories>>[number];

/** Preset palette tuned for the dark surface: each color and its name. */
export const CATEGORY_COLORS = {
  "#3b82f6": "Blue",
  "#059669": "Green",
  "#f59e0b": "Amber",
  "#ef4444": "Red",
  "#8b5cf6": "Violet",
  "#ec4899": "Pink",
  "#14b8a6": "Teal",
  "#f97316": "Orange",
  "#84cc16": "Lime",
  "#64748b": "Slate",
};
