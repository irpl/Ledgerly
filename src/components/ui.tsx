import Link from "next/link";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { Pencil, Trash2, type LucideIcon } from "lucide-react";
import { amountClass, formatMoney } from "@/lib/money";

/** A page: its title, buttons beside it, then its sections. */
export function Page({
  title,
  actions,
  className = "space-y-6",
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const heading = <h1 className="text-2xl font-bold wrap-anywhere">{title}</h1>;
  return (
    <div className={className}>
      {actions ? (
        <header className="flex items-center justify-between gap-4 flex-wrap">
          {heading}
          {actions}
        </header>
      ) : (
        heading
      )}
      {children}
    </div>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: ReactNode;
  /** A button or link at the other end of the title's line. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="section-title">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A figure in a card. `children` go under it. */
export function Stat({
  label,
  value,
  className = "text-xl font-bold",
  children,
}: {
  label: ReactNode;
  value?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className="card">
      <div className="text-xs text-muted mb-1">{label}</div>
      {value !== undefined && <div className={className}>{value}</div>}
      {children}
    </div>
  );
}

/** A progress bar. Colour it with a class in `fill` or with `style`. */
export function Meter({
  percent,
  fill = "",
  style,
  className = "h-1.5",
}: {
  percent: number;
  fill?: string;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <div className={`${className} rounded-full bg-surface-raised overflow-hidden`}>
      <div className={`h-full ${fill}`} style={{ width: `${Math.min(100, percent)}%`, ...style }} />
    </div>
  );
}

/** What is left of a budget, or by how much it was passed. `label` follows an amount left. */
export function BudgetLeft({
  left,
  money,
  label,
}: {
  left: number;
  money: (minor: number) => string;
  label?: string;
}) {
  if (left < 0) return <span className="text-negative">over by {money(-left)}</span>;
  return (
    <>
      {money(left)}
      {label && <span className="text-muted"> {label}</span>}
    </>
  );
}

type Column = readonly [label: string, className?: string];

/** Columns are [label, class]; a blank label heads the buttons column. */
export function Table({
  columns,
  foot,
  className = "card p-0! overflow-x-auto",
  children,
}: {
  columns: readonly Column[];
  foot?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  // `relative` keeps the hidden heading inside the box that scrolls, or it widens the page.
  return (
    <div className={`relative ${className}`}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wide text-muted">
            {columns.map(([label, cell = ""]) => (
              <th key={label} className={`p-3 font-semibold ${cell}`}>
                {label || <span className="sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">{children}</tbody>
        {foot && (
          <tfoot>
            <tr className="border-t border-border-subtle">{foot}</tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** A button with an icon, and its text or an aria-label. */
export function Button({
  icon: Icon,
  size = 16,
  children,
  ...button
}: ComponentProps<"button"> & { icon: LucideIcon; size?: number }) {
  return (
    <button type="button" {...button}>
      <Icon size={size} aria-hidden />
      {children}
    </button>
  );
}

/** Edit and Delete icon buttons for one row; without `onEdit`, Edit is disabled. */
export function RowActions({
  id,
  name,
  busy,
  onEdit,
  onDelete,
}: {
  /** For `closeForm`. */
  id: string;
  name: string;
  busy: boolean;
  onEdit?: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <Button
        icon={Pencil}
        size={15}
        data-opens={id}
        onClick={onEdit}
        disabled={!onEdit}
        className="btn-ghost p-2!"
        aria-label={`Edit ${name}`}
      />
      <Button
        icon={Trash2}
        size={15}
        onClick={onDelete}
        disabled={busy}
        className="btn-danger p-2!"
        aria-label={`Delete ${name}`}
      />
    </>
  );
}

type TransactionLine = {
  vendorName: string | null;
  description: string | null;
  amount: number;
  accountCurrency: string;
};

export const transactionName = (t: Pick<TransactionLine, "vendorName" | "description">) =>
  t.vendorName ?? t.description;

/** One transaction in a list: its name, `badges` beside it, `children` under it, and the amount. */
export function TransactionRow({
  t,
  badges,
  children,
}: {
  t: TransactionLine;
  badges?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{transactionName(t) ?? "—"}</span>
          {badges}
        </div>
        {children}
      </div>
      <div className={`text-sm font-semibold whitespace-nowrap shrink-0 ${amountClass(t.amount)}`}>
        {formatMoney(t.amount, t.accountCurrency, { sign: true })}
      </div>
    </div>
  );
}

/** A TransactionRow that opens the transaction. */
export function TransactionLink({
  href,
  children,
  ...row
}: Parameters<typeof TransactionRow>[0] & { href: string }) {
  return (
    <li>
      <Link href={href} className="block p-3 cursor-pointer transition-colors duration-200 hover:bg-surface-raised">
        <TransactionRow {...row}>
          <div className="text-xs text-muted truncate">{children}</div>
        </TransactionRow>
      </Link>
    </li>
  );
}

/** Under a list that stops before the end. */
export function Newest({ shown, total }: { shown: number; total: number }) {
  if (shown >= total) return null;
  return <p className="mt-2 text-xs text-muted">Only the newest {shown} are listed.</p>;
}

/** " · extra" when there is something extra to say. */
export const also = (text: string | null | undefined | false) => (text ? ` · ${text}` : "");

/** A small grey word after a name, such as "archived". */
export function Tag({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <span className={`ml-2 text-xs rounded bg-surface-raised px-1.5 py-0.5 text-muted ${className}`}>
      {children}
    </span>
  );
}

export function NoAccounts() {
  return (
    <p className="text-muted">
      No accounts yet.{" "}
      <Link href="/accounts/new" className="text-secondary underline">
        Create your first account
      </Link>
      .
    </p>
  );
}
