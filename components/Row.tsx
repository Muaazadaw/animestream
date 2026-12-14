"use client";

import Link from "next/link";
import { ShelfArrows, useShelf } from "./Shelf";

/** `size` is the card width this row aims for (sm 140, md 175, lg 210 px): rows differ in how many cards they show. */
export default function Row({ title, href, size = "md", children }: { title: string; href?: string; size?: "sm" | "md" | "lg"; children: React.ReactNode }) {
  const shelf = useShelf();

  return (
    <section className="row">
      <div className="row__head">
        <h2>{title}</h2>
        <div className="row__tools">
          {href ? (
            <Link href={href} className="row__more">
              View all
            </Link>
          ) : null}
          <ShelfArrows shelf={shelf} />
        </div>
      </div>
      <div className="row__track" data-size={size} {...shelf.props}>
        {children}
      </div>
    </section>
  );
}
