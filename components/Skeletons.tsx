// Placeholders in the shape of the real page, shown while a section is still loading, so a
// page appears at once and fills in piece by piece instead of sitting behind a spinner.

/** The home page's banner carousel. */
export function HeroSkeleton() {
  return (
    <section className="hero" aria-busy="true" aria-label="Loading">
      <div className="hero__banner skel" style={{ borderRadius: 0 }} />
    </section>
  );
}

/** A row of poster cards, like components/Row with AnimeCards. */
export function RowSkeleton({ cards = 8 }: { cards?: number }) {
  return (
    <section className="row" aria-busy="true">
      <div className="row__head">
        <div className="skel skel--line" style={{ width: 200, height: 20 }} />
      </div>
      <div className="row__track">
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="card">
            <div className="card__img skel" />
            <div className="skel skel--line" style={{ width: "80%" }} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** A side list such as Top Airing (components/SideList). */
export function SideListSkeleton({ items = 5 }: { items?: number }) {
  return (
    <section className="slist" aria-busy="true">
      <div className="skel skel--line" style={{ width: 140, height: 18 }} />
      {Array.from({ length: items }, (_, i) => (
        <div key={i} className="skel" style={{ height: 64, borderRadius: 10 }} />
      ))}
    </section>
  );
}

/** The Latest Episodes block and the side lists above the poster rows. */
export function HomeLatestSkeleton() {
  return (
    <div className="home__split">
      <section className="latest">
        <RowSkeleton />
      </section>
      <aside className="home__lists">
        <SideListSkeleton />
        <SideListSkeleton />
      </aside>
    </div>
  );
}

/** The poster rows below the Latest Episodes block. */
export function HomeRowsSkeleton() {
  return (
    <>
      <RowSkeleton />
      <RowSkeleton />
      <RowSkeleton />
    </>
  );
}

/** A manga shelf (Trending, Latest Updates or Popular) while its feed data is still loading. */
export function MangaShelfSkeleton({ title, tabs = 0 }: { title: string; tabs?: number }) {
  return (
    <section className="mshelf" aria-busy="true" aria-label={`Loading ${title}`}>
      <div className="row__head">
        <div className="mshelf__title">
          <h2>{title}</h2>
        </div>
        <div className="row__tools">
          <div className="mtabs">
            {Array.from({ length: tabs }, (_, i) => (
              <div key={i} className="skel" style={{ width: 44, height: 22, borderRadius: 8 }} />
            ))}
          </div>
        </div>
      </div>
      <div className="mshelf__track" data-size="lg">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="card">
            <div className="card__img skel" />
            <div className="skel skel--line" style={{ width: "80%" }} />
          </div>
        ))}
      </div>
    </section>
  );
}
