// Shown the moment a manga is opened, while its page is put together: the page's shape, so the
// click answers at once instead of after a wait.
export default function MangaLoading() {
  return (
    <div className="detail manga-detail" aria-busy="true" aria-label="Loading manga">
      <div className="detail__banner" />
      <div className="container detail__main">
        <div className="detail__cover skel" style={{ aspectRatio: "2 / 3" }} />
        <div className="detail__info">
          <div className="skel skel--title" style={{ width: "60%", height: 44 }} />
          <div className="skel skel--line" style={{ width: "30%" }} />
          <div className="skel skel--line" style={{ width: "45%" }} />
          <div className="skel-row" style={{ justifyContent: "flex-start" }}>
            {[170, 130].map((w, i) => (
              <div key={i} className="skel skel--btn" style={{ width: w }} />
            ))}
          </div>
          <div className="skel skel--line" style={{ width: "90%", marginTop: 16 }} />
          <div className="skel skel--line" style={{ width: "80%" }} />
        </div>
      </div>
      <div className="container">
        <div className="dabout">
          <section className="dabout__facts">
            <h2>About this manga</h2>
            <div className="skel" style={{ height: 420, borderRadius: 12 }} />
          </section>
          <section className="chapters">
            <div className="chapters__head">
              <h2 className="chapters__title">Chapters</h2>
            </div>
            <div className="skel" style={{ height: 420, borderRadius: 14 }} />
          </section>
        </div>
      </div>
    </div>
  );
}
