import Link from "next/link";
import type { AccountDTO } from "@/lib/account-shared";
import { ACCOUNT_TYPE_LABELS, availableCredit, creditUsed, payoffProgress } from "@/lib/account-shared";
import { formatMoney, amountClass } from "@/lib/money";
import { Meter, Tag } from "@/components/ui";

function Gauge({ label, note, percent, fill }: { label: string; note: string; percent: number; fill: string }) {
  return (
    <div className="mt-3">
      <div className="flex justify-between text-xs text-muted mb-1">
        <span>{label}</span>
        <span>{note}</span>
      </div>
      <Meter percent={percent} fill={fill} />
    </div>
  );
}

function AccountCard({ account }: { account: AccountDTO }) {
  const { currency } = account;
  const credit = availableCredit(account);
  const used = creditUsed(account);
  const payoff = payoffProgress(account);

  return (
    <Link
      href={`/accounts/${account.id}`}
      className="card block cursor-pointer transition-colors duration-200 hover:border-secondary/50 focus-ring"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium truncate">
            {account.name}
            {account.archived && <Tag>archived</Tag>}
          </div>
          <div className="text-xs text-muted">
            {ACCOUNT_TYPE_LABELS[account.type]} · {currency}
          </div>
        </div>
        <div className={`text-right font-semibold ${amountClass(account.currentBalance)}`}>
          {formatMoney(account.currentBalance, currency)}
        </div>
      </div>

      {credit !== null && (
        <Gauge
          label={`Available ${formatMoney(credit, currency)}`}
          note={`${Math.round(used)}% used`}
          percent={used}
          fill="bg-amber-500"
        />
      )}
      {payoff !== null && (
        <Gauge
          label="Payoff progress"
          note={`${Math.round(payoff * 100)}%`}
          percent={payoff * 100}
          fill="bg-accent"
        />
      )}
    </Link>
  );
}

export function AccountGrid({ accounts }: { accounts: AccountDTO[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {accounts.map((a) => (
        <AccountCard key={a.id} account={a} />
      ))}
    </div>
  );
}
