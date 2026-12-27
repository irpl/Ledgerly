// Client-safe transaction types.
import type { loadVendors } from "@/lib/page-data";
import type { toTransactionDTO } from "@/lib/transactions";

export type TransactionDTO = ReturnType<typeof toTransactionDTO>;
export type VendorSuggestion = Awaited<ReturnType<typeof loadVendors>>[number];

/** The address of a transaction's form. Saving or deleting there goes back to `page`. */
export const editHref = (id: string, page: string) =>
  `/transactions/${id}/edit?back=${encodeURIComponent(page)}`;

/** The page an `editHref` names. Any other address, such as another site's, gives the list. */
export const returnPage = (back: unknown) =>
  typeof back === "string" && /^\/(budget|review|transactions)\b/.test(back) ? back : "/transactions";

/** Another transaction that looks like the same purchase as a pending one. */
export type PossibleDuplicate = {
  id: string;
  name: string;
  occurredAt: string;
  status: TransactionDTO["status"];
};
