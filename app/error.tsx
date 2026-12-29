"use client";

export default function ErrorPage({
  error,
  reset,
}: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  return (
    <main className="error-shell" role="alert">
      <section>
        <p className="error-eyebrow">GET IT NOW</p>
        <h1>We could not load this page.</h1>
        <p>Check your connection and try again. Your cart and account data are not affected.</p>
        {error.digest && <small>Reference: {error.digest}</small>}
        <button type="button" onClick={reset}>Try again</button>
      </section>
    </main>
  );
}
