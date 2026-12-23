import { z } from "zod";
import { ACCOUNT_TYPES, LOAN_KINDS } from "@/lib/account-shared";
import { CATEGORY_KINDS } from "@/lib/category-shared";
import { FREQUENCIES, PAYMENT_METHODS } from "@/lib/budget-shared";
import { MAX_DUE_DATE, MIN_DUE_DATE } from "@/lib/bills-shared";
import { MAX_BUDGET_START_DAY, MIN_BUDGET_START_DAY } from "@/lib/period";

// Amounts arrive from forms in major units (e.g. 1234.56) and are
// converted to integer minor units at the API boundary.

export const loanDetailsInput = z.object({
  loanKind: z.enum(LOAN_KINDS),
  originalPrincipal: z.number().nonnegative(),
  interestRate: z.number().min(0).max(100),
  termMonths: z.number().int().positive(),
  startDate: z.string().min(1),
  monthlyPayment: z.number().nonnegative(),
  monthlyBudget: z.number().nonnegative().nullish(),
  lender: z.string().trim().max(200).nullish(),
  nextPaymentDate: z.string().nullish(),
});

export const accountInput = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(ACCOUNT_TYPES),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((s) => s.toUpperCase()),
  openingBalance: z.number(),
  creditLimit: z.number().positive().nullish(),
  monthlyBudget: z.number().nonnegative().nullish(),
  color: z.string().trim().max(50).nullish(),
  icon: z.string().trim().max(50).nullish(),
  loanDetails: loanDetailsInput.nullish(),
});

export type AccountInput = z.infer<typeof accountInput>;

export const categoryInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(CATEGORY_KINDS),
  parentId: z.string().nullish(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullish(),
  icon: z.string().trim().max(50).nullish(),
});

export type CategoryInput = z.infer<typeof categoryInput>;

export const transactionInput = z.object({
  accountId: z.string().min(1),
  // Positive major-unit amount; `direction` sets the sign.
  amount: z.number().positive(),
  direction: z.enum(["out", "in"]),
  occurredAt: z.string().min(1), // ISO instant; the form resolves the user's offset (lib/dates.ts)
  categoryId: z.string().nullish(),
  vendorName: z.string().trim().max(200).nullish(),
  description: z.string().trim().max(500).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

/** Creating also accepts the bank alert it records and a duplicate-warning override. */
export const newTransactionInput = transactionInput.extend({
  rawEmailId: z.string().min(1).optional(),
  allowDuplicate: z.boolean().optional(),
});

export type TransactionInput = z.infer<typeof transactionInput>;

export const transferInput = z
  .object({
    fromAccountId: z.string().min(1),
    toAccountId: z.string().min(1),
    // Amount leaving the source account, in its major units.
    amount: z.number().positive(),
    // Amount arriving at the destination; required when currencies differ.
    toAmount: z.number().positive().nullish(),
    occurredAt: z.string().min(1),
    description: z.string().trim().max(500).nullish(),
    notes: z.string().trim().max(2000).nullish(),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: "Source and destination must differ",
    path: ["toAccountId"],
  });

export type TransferInput = z.infer<typeof transferInput>;

/** A real calendar date, "YYYY-MM-DD". */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, "Not a real date");

/** A bill's due date: a real date between 2000 and 2099 (catches two-digit-year typos). */
export const dueDateInput = isoDate.refine(
  (s) => s >= MIN_DUE_DATE && s <= MAX_DUE_DATE,
  "Pick a date between 2000 and 2099"
);

export const budgetLineInput = z.object({
  name: z.string().trim().min(1).max(200),
  categoryId: z.string().min(1),
  amount: z.number().positive(), // major units
  frequency: z.enum(FREQUENCIES),
  paymentMethod: z.enum(PAYMENT_METHODS),
  fundingAccountId: z.string().min(1),
  active: z.boolean().optional(),
  /** "YYYY-MM": start in this coming budget period instead of now. */
  effectivePeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  loanAccountId: z.string().min(1).nullable().optional(),
  countPast: z.boolean().optional(),
  /** How each payment is shared between accounts (major units); [] sends it all to the loan. */
  loanSplits: z
    .array(z.object({ accountId: z.string().min(1), amount: z.number().positive() }))
    .max(10)
    .optional(),
  /** First due date, "YYYY-MM-DD"; null makes it an ordinary line again. */
  dueDate: dueDateInput.nullable().optional(),
  /** Blank or null clears it. */
  billMatch: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
});

export type BudgetLineInput = z.infer<typeof budgetLineInput>;

export const incomePlanInput = z.object({
  label: z.string().trim().min(1).max(200),
  monthlyAmount: z.number().nonnegative(), // major units
});

export type IncomePlanInput = z.infer<typeof incomePlanInput>;

export const periodBudgetOverrideInput = z.object({
  period: z.string().regex(/^\d{4}-\d{2}$/, "period must be YYYY-MM"),
  categoryId: z.string().min(1),
  /** Major units (>= 0), or null to reset back to the saved budget-line snapshot. */
  budgeted: z.number().nonnegative().nullable(),
});

export type PeriodBudgetOverrideInput = z.infer<typeof periodBudgetOverrideInput>;

function validRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

export const parserRuleInput = z.object({
  name: z.string().trim().min(1).max(200),
  senderMatch: z.string().trim().min(1).max(500),
  subjectPattern: z
    .string()
    .trim()
    .max(1000)
    .refine(validRegex, "Not a valid regular expression")
    .nullish()
    .or(z.literal("").transform(() => null)),
  bodyPattern: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine(validRegex, "Not a valid regular expression")
    .refine(
      (p) => p.includes("(?<amount>"),
      "Body pattern must contain a named group (?<amount>…)"
    ),
  accountId: z.string().min(1),
  defaultDirection: z.enum(["outflow", "inflow"]),
  // Lower runs first. Optional so a PATCH without it keeps the stored value;
  // the database default (100) applies on create.
  priority: z.number().int().min(0).max(10_000).optional(),
});

export type ParserRuleInput = z.infer<typeof parserRuleInput>;

// ---------- User settings & admin (multi-user) ----------

export const changePasswordInput = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(200),
});

export type ChangePasswordInput = z.infer<typeof changePasswordInput>;

export const profileInput = z.object({
  email: z.string().trim().email().max(320).optional(),
  displayName: z.string().trim().max(100).nullish(),
  // Anchor day for the budget period; 1 = calendar months.
  budgetStartDay: z
    .number()
    .int()
    .min(MIN_BUDGET_START_DAY)
    .max(MAX_BUDGET_START_DAY)
    .optional(),
});

export type ProfileInput = z.infer<typeof profileInput>;

export const forwardAddressInput = z.object({
  address: z
    .string()
    .trim()
    .email()
    .max(320)
    .transform((s) => s.toLowerCase()),
});

export type ForwardAddressInput = z.infer<typeof forwardAddressInput>;

export const adminCreateUserInput = z.object({
  email: z.string().trim().email().max(320),
  displayName: z.string().trim().max(100).nullish(),
  password: z.string().min(8).max(200),
  role: z.enum(["admin", "user"]).default("user"),
});

export type AdminCreateUserInput = z.infer<typeof adminCreateUserInput>;

export const adminResetPasswordInput = z.object({
  password: z.string().min(8).max(200),
});

export type AdminResetPasswordInput = z.infer<typeof adminResetPasswordInput>;

// ---------- API tokens (MCP access) ----------

export const apiTokenInput = z.object({
  name: z.string().trim().min(1).max(100),
  // read = the read-only MCP tools; full = everything the MCP server exposes.
  scope: z.enum(["read", "full"]).default("full"),
  // Optional lifetime. Null/omitted means the token lasts until revoked.
  expiresInDays: z.number().int().min(1).max(3650).nullish(),
});

export type ApiTokenInput = z.infer<typeof apiTokenInput>;
