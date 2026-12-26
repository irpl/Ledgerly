"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { useSend } from "@/components/use-form";

export function DeleteTransactionButton({
  transactionId,
  isTransfer = false,
  returnTo,
}: {
  transactionId: string;
  isTransfer?: boolean;
  /** Page to go to once it is gone. */
  returnTo: string;
}) {
  const { busy, error, confirmDelete } = useSend({ to: returnTo });
  const question = isTransfer
    ? "Delete this transfer? Both linked entries will be removed and balances recalculated."
    : "Delete this transaction? The account balance will be recalculated.";

  return (
    <div className="flex items-center gap-3">
      {error && (
        <span role="alert" className="text-sm text-negative">
          {error}
        </span>
      )}
      <Button
        icon={Trash2}
        size={15}
        onClick={() => confirmDelete(`/api/transactions/${transactionId}`, question)}
        disabled={busy}
        className="btn-danger"
      >
        {busy ? "Deleting…" : "Delete"}
      </Button>
    </div>
  );
}
