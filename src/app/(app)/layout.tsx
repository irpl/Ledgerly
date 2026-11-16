import { SidebarNav, BottomNav } from "@/components/nav";
import { AddTransactionFab } from "@/components/fab";
import { APP_VERSION } from "@/lib/version";
import { getUserId } from "@/lib/current-user";
import { billsDueCount } from "@/lib/bills";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Bills overdue or due soon show as a count on Dashboard, where the Bills card is.
  // A failure here must never take the whole app down, so it falls back to no badge.
  const userId = await getUserId();
  const billsDue = userId ? await billsDueCount(userId).catch(() => 0) : 0;
  const badges: Record<string, number> = billsDue > 0 ? { "/": billsDue } : {};

  return (
    <div className="flex min-h-dvh">
      <SidebarNav version={APP_VERSION} badges={badges} />
      <main className="flex-1 min-w-0 p-4 md:p-8 pb-24 md:pb-8 max-w-5xl">{children}</main>
      <AddTransactionFab />
      <BottomNav version={APP_VERSION} badges={badges} />
    </div>
  );
}
