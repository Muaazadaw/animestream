"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { VERSION } from "@/lib/version";
import { useSheet } from "./useSheet";

/** When the manga feed is next checked for new chapters: every quarter hour (custom-worker.ts), shown in the visitor's own time. */
const CHECK_MS = 15 * 60_000;
function NextCheck() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    // "2 PM" on the hour, "2:15 PM" otherwise.
    const tick = () => {
      const d = new Date(Math.ceil((Date.now() + 1) / CHECK_MS) * CHECK_MS);
      setNext(d.toLocaleTimeString(undefined, d.getMinutes() === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" }));
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, []);
  // Empty until mounted: the server's clock isn't the visitor's.
  return (
    <span className="footer__clock" title="New manga chapters are looked up every 15 minutes" suppressHydrationWarning>
      {next ?? " "}
    </span>
  );
}

/** The footer's links: "What's new" opens the changelog over the page; Status has its own page. */
export default function FooterLinks({ latest }: { latest: { date: string; items: string[] } | null }) {
  const { sheet: dialog, grab, dismiss } = useSheet<HTMLDialogElement>(() => dialog.current?.close());
  return (
    <>
      <nav className="footer__links">
        <button type="button" onClick={() => dialog.current?.showModal()}>
          What&apos;s new
        </button>
        {/* Loading it ahead of time would run every one of its checks. */}
        <Link href="/status" prefetch={false}>Status</Link>
        <NextCheck />
      </nav>
      {/* Clicking the dimmed backdrop (the dialog itself, outside its box) closes it. */}
      <dialog ref={dialog} className="whatsnew" onClick={(e) => e.target === e.currentTarget && dismiss()}>
        <div className="whatsnew__box">
          <div {...grab}>
            <div className="sheet-handle">
              <span />
            </div>
            <h2>
              What&apos;s new <span className="whatsnew__ver">v{VERSION}</span>
            </h2>
          </div>
          {/* Only the latest update's additions. */}
          <div className="whatsnew__body">
            <p className="whatsnew__date">{latest ? new Date(`${latest.date}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "long" }) : null}</p>
            <ul>
              {latest?.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
          </div>
          <div className="whatsnew__foot">
            <button type="button" className="btn btn--primary" onClick={dismiss}>Done</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
