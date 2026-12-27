import { Download } from "lucide-react";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { MAX_BUDGET_START_DAY, formatBudgetPeriod, resolveBudgetPeriod } from "@/lib/period";
import { THEME_COOKIE } from "@/lib/themes";
import { ProfileForm } from "@/components/settings/profile-form";
import { PasswordForm } from "@/components/settings/password-form";
import { InboundEmailCard } from "@/components/settings/inbound-email-card";
import { BudgetPeriodForm } from "@/components/settings/budget-period-form";
import { OtherSessions } from "@/components/settings/other-sessions";
import { McpAccess } from "@/components/settings/mcp-access";
import { ThemePicker } from "@/components/settings/theme-picker";
import { UserManagement } from "@/components/settings/user-management";
import { Page, Section, also } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

const EXPORTS: [entity: string, label: string, note: string][] = [
  ["transactions", "Transactions", "every transaction with account, category, vendor"],
  ["accounts", "Accounts", "balances, limits, budgets"],
  ["loans", "Loan details", "principal, rate, term, payments"],
  ["categories", "Categories", "names, kinds, colors"],
  ["vendors", "Vendors", "autocomplete memory"],
  ["budget-lines", "Budget lines", "planned expenses with normalized monthly"],
  ["income-plan", "Income plan", "planned monthly income"],
  ["budget-actuals", "Budget vs actual history", "every period so far, by category"],
  ["parser-rules", "Parser rules", "email matching rules"],
  ["raw-emails", "Raw emails", "ingested bank alerts, full bodies"],
];

/** Today's budget period for each day it could start on. */
const periodsByStartDay = () =>
  Array.from({ length: MAX_BUDGET_START_DAY }, (_, i) =>
    formatBudgetPeriod(resolveBudgetPeriod(i + 1))
  );

const shortDate = (date: Date) =>
  date.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });

function tokenHistory(t: { createdAt: Date; lastUsedAt: Date | null; expiresAt: Date | null }) {
  const used = t.lastUsedAt ? shortDate(t.lastUsedAt) : "never";
  const expired = t.expiresAt && t.expiresAt <= new Date();
  const expiry = t.expiresAt && (expired ? "expired" : `expires ${shortDate(t.expiresAt)}`);
  return `created ${shortDate(t.createdAt)} · last used ${used}${also(expiry)}`;
}

/** Admin-only. */
async function Users({ currentUserId }: { currentUserId: string }) {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      displayName: true,
      role: true,
      _count: { select: { accounts: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return (
    <Section title="Users (admin)">
      <UserManagement
        users={users.map(({ _count, ...u }) => ({ ...u, accountCount: _count.accounts }))}
        currentUserId={currentUserId}
      />
    </Section>
  );
}

export default async function SettingsPage() {
  const userId = await requireUserId();
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      forwardAddresses: { select: { id: true, address: true }, orderBy: { address: "asc" } },
      apiTokens: { orderBy: { createdAt: "desc" } },
    },
  });

  // The MCP URL has to be the address the user's client will dial, which behind
  // a proxy is the forwarded host, not the container's own.
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const proto = requestHeaders.get("x-forwarded-proto") ?? "https";

  return (
    <Page title="Settings" className="space-y-8">
      <Section title="Profile">
        <ProfileForm email={user.email} displayName={user.displayName} />
      </Section>
      <Section title="Theme">
        <ThemePicker initial={(await cookies()).get(THEME_COOKIE)?.value} />
      </Section>
      <Section title="Password">
        <PasswordForm />
      </Section>
      <Section title="Budget period">
        <BudgetPeriodForm startDay={user.budgetStartDay} periods={periodsByStartDay()} />
      </Section>
      <Section title="Email ingestion">
        <InboundEmailCard
          inboundKey={user.inboundKey}
          inboundDomain={process.env.INBOUND_EMAIL_DOMAIN ?? null}
          forwardAddresses={user.forwardAddresses}
        />
      </Section>
      <Section title="Claude / MCP access">
        <McpAccess
          tokens={user.apiTokens.map((t) => ({
            id: t.id,
            name: t.name,
            prefix: t.prefix,
            scope: t.scope,
            history: tokenHistory(t),
          }))}
          mcpUrl={host ? `${proto}://${host}/api/mcp` : "/api/mcp"}
        />
      </Section>
      <Section title="Sessions">
        <OtherSessions />
      </Section>
      <Section title="Export data (CSV backup)">
        <ul className="list-card max-w-2xl">
          {EXPORTS.map(([entity, label, note]) => (
            <li key={entity} className="flex items-center justify-between gap-3 p-3">
              <div>
                <div className="text-sm font-medium">{label}</div>
                <div className="text-xs text-muted">{note}</div>
              </div>
              <a href={`/api/export?entity=${entity}`} download className="btn-ghost btn-sm shrink-0">
                <Download size={14} aria-hidden />
                CSV
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted max-w-2xl">
          Amounts are exported in major units (e.g. 4512.35). Exports contain your data
          only. For full database backups, use the scheduled Postgres backups on the
          server (see docs/deploy-coolify.md).
        </p>
      </Section>
      {user.role === "admin" && <Users currentUserId={userId} />}
    </Page>
  );
}
