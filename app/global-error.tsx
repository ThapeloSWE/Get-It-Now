"use client";

export default function GlobalError({
  error,
  reset,
}: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  return (
    <html lang="en-ZA">
      <body>
        <main className="error-shell" role="alert">
          <section>
            <p className="error-eyebrow">GET IT NOW</p>
            <h1>Get It Now is temporarily unavailable.</h1>
            <p>Refresh the app or try again in a moment.</p>
            {error.digest && <small>Reference: {error.digest}</small>}
            <button type="button" onClick={reset}>Try again</button>
          </section>
        </main>
      </body>
    </html>
  );
}
