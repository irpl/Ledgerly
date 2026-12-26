// Client-safe transaction types.
import type { loadVendors } from "@/lib/page-data";
import type { toTransactionDTO } from "@/lib/transactions";

export type TransactionDTO = ReturnType<typeof toTransactionDTO>;
export type VendorSuggestion = Awaited<ReturnType<typeof loadVendors>>[number];

/** Another transaction that looks like the same purchase as a pending one. */
export type PossibleDuplicate = {
  id: string;
  name: string;
  occurredAt: string;
  status: TransactionDTO["status"];
};
