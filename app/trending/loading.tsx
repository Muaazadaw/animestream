// Shown while a season's page loads, so switching seasons doesn't sit on a blank screen.
export default function TrendingLoading() {
  return (
    <div className="container page trending" aria-busy="true" aria-label="Loading trending">
      <div className="trending__head">
        <div>
          <div className="skel skel--line" style={{ width: 160, height: 26, marginBottom: 10 }} />
          <div className="skel skel--line" style={{ width: 200 }} />
        </div>
      </div>
      <div className="tgrid">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="tcard">
            <span className="skel" style={{ width: 112, aspectRatio: "2 / 3", borderRadius: 8, flexShrink: 0 }} />
            <span className="tcard__body">
              <span className="skel skel--line" style={{ width: "80%" }} />
              <span className="skel skel--line" style={{ width: "55%" }} />
              <span className="skel skel--line" style={{ width: "90%" }} />
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
