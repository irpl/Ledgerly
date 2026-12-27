"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Wallet,
  ArrowLeftRight,
  PiggyBank,
  Landmark,
  Tags,
  Inbox,
  Settings,
  LogOut,
  MoreHorizontal,
  Plus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui";
import { useSend } from "@/components/use-form";

type NavItem = { href: string; label: string; Icon: typeof LayoutDashboard };

const REVIEW: NavItem = { href: "/review", label: "Review", Icon: Inbox };
const SETTINGS: NavItem = { href: "/settings", label: "Settings", Icon: Settings };

const MAIN_ITEMS: NavItem[] = [
  { href: "/", label: "Dashboard", Icon: LayoutDashboard },
  { href: "/accounts", label: "Accounts", Icon: Wallet },
  { href: "/transactions", label: "Transactions", Icon: ArrowLeftRight },
  { href: "/budget", label: "Budget", Icon: PiggyBank },
];

// Lower-traffic destinations: sidebar on desktop, "More" sheet on mobile.
const SECONDARY_ITEMS: NavItem[] = [
  { href: "/liabilities", label: "Loans & credit", Icon: Landmark },
  { href: "/categories", label: "Categories", Icon: Tags },
];

const SIDEBAR_ITEMS = [...MAIN_ITEMS, ...SECONDARY_ITEMS, REVIEW];
const BOTTOM_ITEMS = [...MAIN_ITEMS, REVIEW];
const MORE_ITEMS = [...SECONDARY_ITEMS, SETTINGS];

type BadgeInfo = { count: number; label: string };
/** Counts shown on nav items, keyed by href (e.g. bills due on "/"). */
export type Badges = Record<string, BadgeInfo>;
type NavProps = { version: string; badges: Badges };

function Badge({ badge, className }: { badge?: BadgeInfo; className: string }) {
  if (!badge?.count) return null;
  const { count, label } = badge;
  return (
    <span
      className={`min-w-[1.25rem] h-5 px-1.5 rounded-full bg-warning text-background text-[11px] font-bold leading-5 text-center ${className}`}
    >
      <span aria-hidden>{count}</span>
      <span className="sr-only">
        , {count} {label}
      </span>
    </span>
  );
}

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

const ROW =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer transition-colors duration-200 focus-ring";
const IDLE_ROW = `${ROW} text-muted hover:bg-surface-raised hover:text-foreground`;

/** A link in the sidebar or the "More" sheet. */
function NavRow({
  item: { href, label, Icon },
  badge,
  onClick,
}: {
  item: NavItem;
  badge?: BadgeInfo;
  onClick?: () => void;
}) {
  const active = isActive(usePathname(), href);
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={active ? `${ROW} bg-primary/20 text-secondary` : IDLE_ROW}
    >
      <Icon size={18} aria-hidden />
      {label}
      <Badge badge={badge} className="ml-auto" />
    </Link>
  );
}

function SignOutButton() {
  const { attempt } = useSend({ refresh: false, alert: true });
  // Don't follow the URL Auth.js returns: behind Coolify's proxy it builds it
  // from the container's host (https://localhost:3000). A relative hard
  // navigation stays on whatever host the user is actually on.
  const leave = () =>
    attempt(async () => {
      await signOut({ redirect: false });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- see above
      window.location.assign("/login");
      return { data: true, error: null };
    });
  return (
    <Button icon={LogOut} size={18} onClick={leave} className={`${IDLE_ROW} w-full`}>
      Sign out
    </Button>
  );
}

export function SidebarNav({ version, badges }: NavProps) {
  return (
    <nav
      aria-label="Main"
      className="hidden md:flex md:flex-col w-56 shrink-0 border-r border-border-subtle p-4 gap-1 h-dvh sticky top-0 self-start overflow-y-auto"
    >
      <div className="mb-4 px-2">
        <div className="font-bold text-lg leading-tight tracking-tight">Ledgerly</div>
        <div className="text-xs text-muted amount">v{version}</div>
      </div>
      <Link href="/transactions/new" className="btn-primary mb-3">
        <Plus size={16} aria-hidden />
        Add transaction
      </Link>
      {SIDEBAR_ITEMS.map((item) => (
        <NavRow key={item.href} item={item} badge={badges[item.href]} />
      ))}
      <div className="mt-auto">
        <NavRow item={SETTINGS} />
        <SignOutButton />
      </div>
    </nav>
  );
}

/**
 * Settings and Sign out live only in here on mobile, so it has to close
 * reliably. A modal <dialog> brings the focus trap, Escape, and focus going
 * back to the More button.
 */
function MoreSheet({ version, onClose }: { version: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => ref.current?.close();

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label="More"
      onClose={onClose}
      // A click on the dialog itself is one outside its content.
      onClick={(e) => e.target === e.currentTarget && close()}
      className="fixed inset-x-0 top-auto bottom-0 w-full max-w-none rounded-t-2xl border-t border-border-subtle bg-surface text-foreground shadow-lg shadow-black/40 backdrop:bg-black/60 motion-safe:animate-[slideUp_200ms_ease-out]"
    >
      <div className="p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-semibold">More</span>
          <Button
            icon={X}
            size={18}
            onClick={close}
            aria-label="Close menu"
            className="btn-ghost px-2! py-1!"
          />
        </div>
        {/* Tapping a destination dismisses the sheet, including when it links
            to the page you're already on. */}
        {MORE_ITEMS.map((item) => (
          <NavRow key={item.href} item={item} onClick={close} />
        ))}
        <SignOutButton />
        <div className="px-3 pt-2 pb-1 text-xs text-muted">
          Ledgerly <span className="amount">v{version}</span>
        </div>
      </div>
    </dialog>
  );
}

const TAB =
  "relative flex-1 flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium cursor-pointer transition-colors duration-200";

export function BottomNav({ version, badges }: NavProps) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = moreOpen || MORE_ITEMS.some((i) => isActive(pathname, i.href));
  const color = (active: boolean) => (active ? "text-secondary" : "text-muted");

  return (
    <>
      {moreOpen && <MoreSheet version={version} onClose={() => setMoreOpen(false)} />}

      <nav
        aria-label="Main"
        className="md:hidden fixed bottom-0 inset-x-0 border-t border-border-subtle bg-background/90 backdrop-blur flex z-40"
      >
        {BOTTOM_ITEMS.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(pathname, href) ? "page" : undefined}
            className={`${TAB} ${color(isActive(pathname, href))}`}
          >
            <Icon size={20} aria-hidden />
            <Badge badge={badges[href]} className="absolute top-1 left-1/2 ml-1.5" />
            {label}
          </Link>
        ))}
        <button
          type="button"
          onClick={(e) => {
            // Safari doesn't focus a tapped button, so closing the sheet would have no way back.
            e.currentTarget.focus();
            setMoreOpen(true);
          }}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          className={`${TAB} focus-ring ${color(moreActive)}`}
        >
          <MoreHorizontal size={20} aria-hidden />
          More
        </button>
      </nav>
    </>
  );
}
