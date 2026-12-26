import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card max-w-lg space-y-3">
      <h1 className="text-lg font-bold">Page not found</h1>
      <p className="text-sm text-muted">
        It may have been deleted, or the link may be out of date.
      </p>
      <Link href="/" className="btn-primary">
        Go to the dashboard
      </Link>
    </div>
  );
}
