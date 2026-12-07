"use client";

// A safety net for anything unexpected in the search page (the query itself already falls
// back to the browser when AniList is busy). Keeps the page's own message instead of the
// site-wide "Something went wrong" screen.
export default function SearchError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container page center">
      <h1 className="page__title">Search is taking a break</h1>
      <p className="empty">AniList may be busy for a moment. Your search hasn&apos;t been lost.</p>
      <button className="btn btn--primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
