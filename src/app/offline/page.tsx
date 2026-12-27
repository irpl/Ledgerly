export const dynamic = "force-static";
export const metadata = { title: "Offline" };

export default function OfflinePage() {
  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-2xl font-bold">You&apos;re offline</h1>
      <p className="text-muted max-w-sm">
        Ledgerly needs a connection to load your data. Reconnect and try again.
      </p>
      {/* The service worker shows this page at the address that failed to load. */}
      <a href="" className="btn-primary">
        Try again
      </a>
    </main>
  );
}
