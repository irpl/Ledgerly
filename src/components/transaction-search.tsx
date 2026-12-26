"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import type { SearchParams } from "@/lib/transaction-search";
import { Field, SelectField, nameOptions, type Option } from "@/components/fields";
import { Button } from "@/components/ui";

/** The Transactions page's search box and filters, filled in from the URL's `params`. */
export function TransactionSearch({
  params,
  accounts,
  categories,
  currencies,
}: {
  params: SearchParams;
  accounts: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  currencies: string[];
}) {
  const router = useRouter();
  // Kept here, so a search leaves the panel as the user had it.
  const [open, setOpen] = useState(Object.keys(params).some((key) => key !== "q"));

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const filled = [...new FormData(e.currentTarget)].filter(([, value]) => value) as [string, string][];
    router.push(`/transactions?${new URLSearchParams(filled)}`);
  }

  const field = (name: keyof SearchParams, label: string) => ({
    id: `f-${name}`,
    name,
    label,
    defaultValue: params[name] ?? "",
  });
  const select = (name: keyof SearchParams, label: string, list: Option[], ...any: Option[]) => (
    <SelectField {...field(name, label)} list={[...any, ...list]} />
  );
  // Following a link to other filters refills the fields.
  const key = JSON.stringify(params);

  return (
    <form action="/transactions" onSubmit={search} className="space-y-3" role="search">
      <div className="flex gap-2">
        <input
          key={key}
          type="search"
          name="q"
          defaultValue={params.q}
          aria-label="Search vendor, description or notes"
          placeholder="Vendor, description or notes"
          className="input min-w-0"
        />
        <Button icon={Search} type="submit" className="btn-secondary shrink-0">
          Search
        </Button>
      </div>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="w-fit cursor-pointer text-sm text-muted hover:text-foreground transition-colors duration-200">
          Filters
        </summary>
        <div key={key} className="mt-3 grid grid-cols-2 md:grid-cols-3 gap-3">
          {select("account", "Account", nameOptions(accounts), ["", "All accounts"])}
          {select("category", "Category", nameOptions(categories), ["", "All categories"], [
            "none",
            "No category",
          ])}
          {select("direction", "Direction", [["out", "Money out"], ["in", "Money in"]], [
            "",
            "In and out",
          ])}
          {select(
            "status",
            "Status",
            [["confirmed", "Confirmed"], ["pending_review", "Pending review"]],
            ["", "Any status"]
          )}
          <Field {...field("from", "From")} type="date" />
          <Field {...field("to", "To")} type="date" />
          {currencies.length > 1 &&
            select("currency", "Currency", currencies.map((c) => [c, c]), ["", "All currencies"])}
        </div>
        <button type="submit" className="btn-ghost mt-3">
          Apply filters
        </button>
      </details>
    </form>
  );
}
