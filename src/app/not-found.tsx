import NotFoundCard from "./(app)/not-found";

/** Addresses that match no page at all, so there is no app layout around them. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <NotFoundCard />
    </main>
  );
}
