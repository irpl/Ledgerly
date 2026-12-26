"use client";

import { useEffect } from "react";
import { RotateCcw } from "lucide-react";

export default function AppError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="card max-w-lg space-y-3">
      <h1 className="text-lg font-bold">This page didn&apos;t load</h1>
      <p className="text-sm text-muted">
        Your records are safe. Try again, and if it keeps happening, check that the database is
        running.
      </p>
      {error.digest && (
        <p className="text-xs text-muted">
          Reference for the server log: <span className="amount">{error.digest}</span>
        </p>
      )}
      <button onClick={() => unstable_retry()} className="btn-primary">
        <RotateCcw size={16} aria-hidden />
        Try again
      </button>
    </div>
  );
}
