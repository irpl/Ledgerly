"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Check,
  Trash2,
  RefreshCw,
  EyeOff,
  Plus,
  Pencil,
  ChevronDown,
  Mail,
  TriangleAlert,
} from "lucide-react";
import type { AccountDTO } from "@/lib/account-shared";
import { send, type SendResult } from "@/lib/send";
import { editHref, type PossibleDuplicate, type TransactionDTO } from "@/lib/transaction-shared";
import { AddSection } from "@/components/add-section";
import { CategoryOptions, FormError, SelectField } from "@/components/fields";
import { DIRECTIONS, ParserRuleForm, type EditableRule } from "@/components/parser-rule-form";
import {
  Button,
  Newest,
  RowActions,
  Section,
  TransactionRow,
  transactionName,
} from "@/components/ui";
import { closeForm, useSend } from "@/components/use-form";

// Dates are text from the server, whose time zone the browser may not share.
type PendingItem = TransactionDTO & {
  date: string;
  email: { from: string; subject: string } | null;
  /** Another transaction that looks like the same purchase. */
  duplicate: PossibleDuplicate | null;
};

type CategoryOption = { id: string; name: string; kind: string };

type UnmatchedEmail = {
  id: string;
  fromAddress: string;
  subject: string;
  body: string;
  /** Some banks leave the amount out of the alert. */
  missingAmount: boolean;
  receivedAt: string;
  parseStatus: string;
  parseError: string | null;
};

type RuleItem = EditableRule & { accountName: string; parsedEmails: number };

function PendingRow({ item, categories }: { item: PendingItem; categories: CategoryOption[] }) {
  const { busy, error, run, confirmDelete } = useSend();
  const [categoryId, setCategoryId] = useState(item.categoryId ?? "");
  const { email, duplicate } = item;
  const url = `/api/transactions/${item.id}`;

  const confirm = () => run(`${url}/confirm`, "POST", { categoryId: categoryId || null });
  const discard = () =>
    confirmDelete(`${url}?pending`, "Discard this transaction? The email will be marked ignored.");

  return (
    <li className="p-4 space-y-2">
      <TransactionRow t={item}>
        <div className="text-xs text-muted truncate">
          {item.accountName} · {item.date}
        </div>
        {item.notes && <p className="mt-0.5 text-xs wrap-anywhere">{item.notes}</p>}
        {email && (
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <Mail size={12} className="shrink-0" aria-hidden />
            <span className="truncate">
              {email.from} — {email.subject}
            </span>
          </div>
        )}
      </TransactionRow>
      {duplicate && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden />
          <span>
            Same amount as{" "}
            <Link href={editHref(duplicate.id, "/review")} className="underline">
              {duplicate.name} on {duplicate.occurredAt}
            </Link>
            {duplicate.status === "confirmed" ? ", already recorded" : ", also pending"}. If
            it&apos;s the same purchase, discard one.
          </span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <SelectField
          label={`Category for ${transactionName(item) ?? "this transaction"}`}
          labelClass="sr-only"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          disabled={busy}
          box="w-full sm:w-48"
          className="h-7.5! px-2! text-xs"
        >
          <option value="">No category</option>
          <CategoryOptions categories={categories} moneyIn={item.amount > 0} chosen={categoryId} />
        </SelectField>
        <Button icon={Check} size={14} onClick={confirm} disabled={busy} className="btn-primary btn-sm">
          Confirm
        </Button>
        <Link href={editHref(item.id, "/review")} className="btn-ghost btn-sm">
          Edit first
        </Link>
        <Button icon={Trash2} size={14} onClick={discard} disabled={busy} className="btn-danger btn-sm">
          Discard
        </Button>
      </div>
      <FormError error={error} className="text-xs" />
    </li>
  );
}

type ReparseOutcome = { outcome?: { status: string; reason?: string } };

function EmailRow({ email, accounts }: { email: UnmatchedEmail; accounts: AccountDTO[] }) {
  const { busy, error, attempt, run, confirmDelete } = useSend();
  const [writingRule, setWritingRule] = useState(false);
  const url = `/api/raw-emails/${email.id}`;

  const reparse = () =>
    attempt(async (): Promise<SendResult<ReparseOutcome>> => {
      const failure = "Couldn't re-parse this email. Try again.";
      const result = await send<ReparseOutcome>(`${url}/reparse`, "POST", undefined, failure);
      if (result.error !== null) return result;
      const { outcome } = result.data;
      if (outcome?.status === "parsed") return result;
      const failed = outcome?.status === "failed" && `Still failing: ${outcome.reason}`;
      return { data: null, error: failed || "Still no rule matches this sender/subject." };
    });

  return (
    <li className="p-4 space-y-2">
      <div>
        <div className="text-sm font-medium truncate">{email.subject || "(no subject)"}</div>
        <div className="text-xs text-muted truncate">
          {email.fromAddress} · {email.receivedAt} ·{" "}
          <span className={email.parseStatus === "failed" ? "text-negative" : ""}>
            {email.parseStatus}
          </span>
        </div>
        {email.parseError && (
          <div className="text-xs text-negative mt-0.5 break-words">{email.parseError}</div>
        )}
        {email.missingAmount && (
          <div className="text-xs mt-0.5">
            The bank left the amount out. Add it, or ignore this if it&apos;s already recorded.
          </div>
        )}
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted hover:text-foreground transition-colors">
          Show email body
        </summary>
        <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-raised p-3 max-h-48 overflow-y-auto">
          {email.body || "(empty)"}
        </pre>
      </details>
      <div className="flex flex-wrap gap-2">
        <Link href={`/transactions/new?email=${email.id}`} className="btn-primary btn-sm">
          {email.missingAmount ? "Add the amount" : "Record it"}
        </Link>
        <Button
          icon={Plus}
          size={14}
          data-opens={email.id}
          onClick={() => setWritingRule(!writingRule)}
          className="btn-secondary btn-sm"
        >
          Create rule from this
        </Button>
        <Button icon={RefreshCw} size={14} onClick={reparse} disabled={busy} className="btn-ghost btn-sm">
          Re-parse
        </Button>
        <Button
          icon={EyeOff}
          size={14}
          onClick={() => run(url, "PATCH", { parseStatus: "ignored" })}
          disabled={busy}
          className="btn-ghost btn-sm"
        >
          Ignore
        </Button>
        <Button
          icon={Trash2}
          size={14}
          onClick={() => confirmDelete(url, "Delete this email permanently?")}
          disabled={busy}
          className="btn-danger btn-sm"
        >
          Delete
        </Button>
      </div>
      <FormError error={error} className="text-xs" />
      {writingRule && (
        <div className="rounded-lg border border-border-subtle p-3 mt-2">
          <ParserRuleForm
            accounts={accounts}
            email={email}
            onClose={(saved) => {
              closeForm(email.id, () => setWritingRule(false));
              if (saved) void reparse();
            }}
          />
        </div>
      )}
    </li>
  );
}

function RuleDetails({ rule, onEdit }: { rule: RuleItem; onEdit: () => void }) {
  const details: [label: string, value: ReactNode, className?: string][] = [
    ["Rule name", rule.name],
    ["Sender contains", rule.senderMatch, "amount"],
    ["Subject pattern", rule.subjectPattern ?? "— (any subject)", "amount"],
    ["Account", rule.accountName],
    ["Priority", `${rule.priority} (lower is tried first)`],
    ["Emails parsed", rule.parsedEmails],
    ["Default direction", new Map<string, string>(DIRECTIONS).get(rule.defaultDirection)],
  ];
  return (
    <div className="rounded-lg border border-border-subtle p-3 space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {details.map(([label, value, className = ""]) => (
          <div key={label}>
            <div className="label">{label}</div>
            <div className={`text-xs break-all ${className}`}>{value}</div>
          </div>
        ))}
      </div>
      <div>
        <div className="label">Body pattern</div>
        <pre className="amount mt-1 whitespace-pre-wrap break-all rounded-lg bg-surface-raised p-3 text-xs">
          {rule.bodyPattern}
        </pre>
      </div>
      <Button icon={Pencil} size={14} onClick={onEdit} className="btn-ghost btn-sm">
        Edit rule
      </Button>
    </div>
  );
}

function RuleRow({ rule, accounts }: { rule: RuleItem; accounts: AccountDTO[] }) {
  const { busy, error, confirmDelete } = useSend();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);

  function toggleEdit() {
    // On a folded row this shows the form again, with what was typed.
    setEditing(!(editing && expanded));
    setExpanded(true);
  }

  return (
    <li className="p-3 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((s) => !s)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer group"
        >
          <ChevronDown
            size={15}
            aria-hidden
            className={`mt-0.5 shrink-0 text-muted transition-transform duration-200 group-hover:text-foreground motion-reduce:transition-none ${
              expanded ? "rotate-0" : "-rotate-90"
            }`}
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium truncate transition-colors group-hover:text-accent">
              {rule.name}
            </span>
            <span className="block text-xs text-muted truncate">
              #{rule.priority} · {rule.senderMatch} → {rule.accountName} ·{" "}
              {rule.defaultDirection === "outflow" ? "out" : "in"} by default ·{" "}
              {rule.parsedEmails} parsed
            </span>
            {!expanded && (
              <span className="block text-xs text-muted amount truncate mt-0.5">
                {rule.bodyPattern}
              </span>
            )}
          </span>
        </button>
        <div className="flex shrink-0 gap-2">
          <RowActions
            id={rule.id}
            name={rule.name}
            busy={busy}
            onEdit={busy ? undefined : toggleEdit}
            onDelete={() =>
              confirmDelete(`/api/parser-rules/${rule.id}`, `Delete rule "${rule.name}"?`)
            }
          />
        </div>
      </div>

      <FormError error={error} className="text-xs" />

      {expanded && !editing && <RuleDetails rule={rule} onEdit={() => setEditing(true)} />}

      {editing && (
        // Only hidden when the row is folded up, so what was typed is kept.
        <div hidden={!expanded} className="rounded-lg border border-border-subtle p-3">
          <ParserRuleForm
            accounts={accounts}
            rule={rule}
            onClose={() => closeForm(rule.id, () => setEditing(false))}
          />
        </div>
      )}
    </li>
  );
}

function List({ empty, children }: { empty: string; children: ReactNode[] }) {
  if (children.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return <ul className="list-card">{children}</ul>;
}

export function ReviewQueue({
  pending,
  unmatchedEmails,
  unmatchedCount,
  rules,
  accounts,
  categories,
}: {
  pending: PendingItem[];
  /** The newest of the `unmatchedCount` there are. */
  unmatchedEmails: UnmatchedEmail[];
  unmatchedCount: number;
  rules: RuleItem[];
  accounts: AccountDTO[];
  categories: CategoryOption[];
}) {
  return (
    <div className="space-y-8">
      <Section title={`Pending transactions (${pending.length})`}>
        <List empty="Nothing waiting for review.">
          {pending.map((item) => (
            <PendingRow key={item.id} item={item} categories={categories} />
          ))}
        </List>
      </Section>

      <Section title={`Unmatched emails (${unmatchedCount})`}>
        <List empty="No unmatched emails.">
          {unmatchedEmails.map((email) => (
            <EmailRow key={email.id} email={email} accounts={accounts} />
          ))}
        </List>
        <Newest shown={unmatchedEmails.length} total={unmatchedCount} />
      </Section>

      <AddSection
        title={`Parser rules (${rules.length})`}
        add="Rule"
        form={(close) => <ParserRuleForm accounts={accounts} onClose={close} />}
      >
        <List empty="No rules yet. Rules match incoming bank alerts by sender and extract the amount, merchant, and date with a regex.">
          {rules.map((rule) => (
            <RuleRow key={rule.id} rule={rule} accounts={accounts} />
          ))}
        </List>
      </AddSection>
    </div>
  );
}
