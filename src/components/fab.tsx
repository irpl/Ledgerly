"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";

/** Phones only: on wider screens it would cover the page, and the sidebar has the same link. */
export function AddTransactionFab() {
  const pathname = usePathname();
  // Hide on the form itself.
  if (pathname.startsWith("/transactions/new")) return null;
  return (
    <Link
      href="/transactions/new"
      aria-label="Add transaction"
      className="md:hidden fixed bottom-20 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-button text-button-text shadow-lg shadow-black/40 cursor-pointer transition-colors duration-200 hover:bg-button-hover focus-ring"
    >
      <Plus size={26} strokeWidth={2.5} aria-hidden />
    </Link>
  );
}
