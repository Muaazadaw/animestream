"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Shown when AniList is momentarily rate-limited (or slow) for a title that isn't cached yet.
 * It retries by itself a few times — the shared proxy's one-minute window usually clears —
 * and then leaves a button rather than a dead end.
 */
export default function BusyRetry({ what = "this title" }: { what?: string }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (tries >= 3) return;
    timer.current = setTimeout(() => {
      setTries((n) => n + 1);
      router.refresh();
    }, 2000 + tries * 1500);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [tries, router]);

  return (
    <div className="container page center">
      <h1 className="page__title">AniList is a little busy</h1>
      <p className="empty">
        Couldn’t load {what} just now. {tries < 3 ? "Trying again…" : "Give it another go in a moment."}
      </p>
      <button
        className="btn btn--primary"
        onClick={() => {
          setTries(0);
          router.refresh();
        }}
      >
        Try again
      </button>
    </div>
  );
}
