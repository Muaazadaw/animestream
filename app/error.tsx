"use client";

import Link from "next/link";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container page center">
      <h1 className="page__title">This page couldn’t load</h1>
      <p className="empty">
        Something was busy for a moment. Trying again usually works.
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
