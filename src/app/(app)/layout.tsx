import { SidebarNav, BottomNav, type Badges } from "@/components/nav";
import { AddTransactionFab } from "@/components/fab";
import { APP_VERSION } from "@/lib/version";
import { prisma } from "@/lib/prisma";
import { getUserId } from "@/lib/current-user";
import { billsDueCount } from "@/lib/bills";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Bills overdue or due soon show as a count on Dashboard, where the Bills card is,
  // and pending transactions and unmatched emails as one on Review. A failure here must
  // never take the whole app down, so it falls back to no badge: the page then fails by
  // itself, inside error.tsx.
  const userId = await getUserId().catch(() => null);
  const [billsDue, pending, emails] = userId
    ? await Promise.all([
        billsDueCount(userId).catch(() => 0),
        prisma.transaction
          .count({ where: { status: "pending_review", account: { userId } } })
          .catch(() => 0),
        prisma.rawEmail
          .count({ where: { userId, parseStatus: { in: ["unparsed", "failed"] } } })
          .catch(() => 0),
      ])
    : [0, 0, 0];
  const badges: Badges = {
    "/": { count: billsDue, label: billsDue === 1 ? "bill due" : "bills due" },
    "/review": { count: pending + emails, label: "to review" },
  };

  return (
    <div className="flex min-h-dvh">
      <SidebarNav version={APP_VERSION} badges={badges} />
      <main className="flex-1 min-w-0 p-4 md:p-8 pb-40 md:pb-8 max-w-5xl">
        {children}
        <AddTransactionFab />
      </main>
      <BottomNav version={APP_VERSION} badges={badges} />
    </div>
  );
}
