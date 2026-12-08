"use client";

import Link from "next/link";

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container page center">
      <h1 className="page__title">This page couldn’t load</h1>
      <p className="empty">
        {error.message && !/Server Components|omitted in production|digest/i.test(error.message)
          ? error.message
          : "AniList or a source was busy. Trying again usually works."}
      </p>
      <div className="hero__actions">
        <button className="btn btn--primary" onClick={reset}>
          Try again
        </button>
        <Link className="btn" href="/">
          Go home
        </Link>
      </div>
    </div>
  );
}
