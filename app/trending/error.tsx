"use client";

// A safety net for anything unexpected in the trending page (its query already falls back to
// the browser when AniList is busy), so it doesn't become the site-wide error screen.
export default function TrendingError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container page center">
      <h1 className="page__title">Trending is taking a break</h1>
      <p className="empty">AniList may be busy for a moment.</p>
      <button className="btn btn--primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
