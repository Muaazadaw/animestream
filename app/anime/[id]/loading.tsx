// Shown the moment an anime is opened, while its page is put together: the page's shape, so the
// click answers at once instead of after a wait.
export default function AnimeLoading() {
  return (
    <div className="detail manga-detail" aria-busy="true" aria-label="Loading anime">
      <div className="detail__banner" />
      <div className="container detail__main">
        <div className="detail__cover skel" style={{ aspectRatio: "2 / 3" }} />
        <div className="detail__info">
          <div className="skel-row" style={{ justifyContent: "flex-start" }}>
            {[64, 84, 48].map((w, i) => (
              <div key={i} className="skel skel--btn" style={{ width: w, height: 26 }} />
            ))}
          </div>
          <div className="skel skel--title" style={{ width: "70%" }} />
          <div className="skel skel--line" style={{ width: "40%" }} />
          <div className="skel-row" style={{ justifyContent: "flex-start" }}>
            {[150, 120, 42].map((w, i) => (
              <div key={i} className="skel skel--btn" style={{ width: w }} />
            ))}
          </div>
          <div className="skel skel--line" style={{ width: "90%", marginTop: 16 }} />
          <div className="skel skel--line" style={{ width: "80%" }} />
        </div>
      </div>
      <div className="container">
        <div className="skel skel--line" style={{ width: 120, marginTop: 24 }} />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skel" style={{ height: 40, marginTop: 8 }} />
        ))}
      </div>
    </div>
  );
}
