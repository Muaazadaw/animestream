"use client";

import Link from "next/link";
import { useRef } from "react";
import { CHANGELOG } from "@/lib/changelog";
import { VERSION } from "@/lib/version";

/** The footer's links: "What's new" opens the changelog over the page; Status has its own page. */
export default function FooterLinks() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <nav className="footer__links">
        <button type="button" onClick={() => dialog.current?.showModal()}>
          What&apos;s new
        </button>
        <Link href="/status">Status</Link>
      </nav>
      {/* Clicking the dimmed backdrop (the dialog itself, outside its box) closes it. */}
      <dialog ref={dialog} className="whatsnew" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="whatsnew__box">
          <h2>
            What&apos;s new <span className="whatsnew__ver">v{VERSION}</span>
          </h2>
          <div className="whatsnew__body">
            {CHANGELOG.map((g) => (
              <section key={g.title}>
                <h3>{g.title}</h3>
                <ul>
                  {g.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <form method="dialog" className="whatsnew__foot">
            <button className="btn btn--primary">Done</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
