import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BillsCard } from "@/components/bills-card";
import { BudgetLineForm } from "@/components/budget-line-form";
import type { AccountDTO } from "@/lib/account-shared";
import type { BillDTO } from "@/lib/bills-shared";
import type { BudgetLineDTO } from "@/lib/budget-shared";
import { editHref, returnPage } from "@/lib/transaction-shared";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it("the Bills card is about the oldest unpaid date, listed or not", () => {
  const bill = {
    budgetLineId: "b", name: "JPS", amount: 100, currency: "JMD", frequency: "weekly", billMatch: null,
    nextUnpaid: "2020-01-25", due: [{ date: "2026-11-14", overdue: true }], dueCount: 300, lastPaid: null,
    firstDue: "2020-01-25", paid: [],
  } satisfies BillDTO;
  const html = renderToStaticMarkup(createElement(BillsCard, { bills: [bill], today: "2026-11-23" }));
  expect(html).toMatch(/Overdue since [^<]*2020/);
  expect(html).toContain("299 more unpaid");
});

it("a transaction's form goes back to the page it was opened from, never to another site", () => {
  for (const page of ["/review", "/transactions?q=a%26b&page=2", "/budget/c1?month=2026-11&currency=JMD"]) {
    const { searchParams } = new URL(editHref("t1", page), "http://app");
    expect(returnPage(searchParams.get("back"))).toBe(page);
  }
  for (const other of [undefined, ["/review"], "", "https://x.example", "//x.example", "/\\x.example", "/\t/x.example"]) {
    expect(returnPage(other)).toBe("/transactions");
  }
});

it("the budget line form offers an archived account only where the line uses it", () => {
  const account = (id: string, type: string, archived: boolean) =>
    ({ id, name: id, type, archived, currency: "JMD" }) as AccountDTO;
  const html = renderToStaticMarkup(
    createElement(BudgetLineForm, {
      line: {
        amount: 100, fundingAccountId: "open", loanAccountId: "oldloan", loanSplits: [] as BudgetLineDTO["loanSplits"],
      } as BudgetLineDTO,
      coming: [],
      categories: [],
      accounts: [account("open", "checking", false), account("oldloan", "loan", true), account("oldbank", "checking", true)],
      onClose: () => {},
    })
  );
  expect(html.match(/value="oldloan"/g)).toHaveLength(1);
  expect(html).not.toContain('value="oldbank"');
});
