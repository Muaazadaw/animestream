// Shown while the search page gathers results, so moving between filters doesn't feel blank.
export default function SearchLoading() {
  return (
    <div className="container page search-page" aria-busy="true" aria-label="Searching">
      <div className="search-page__head">
        <div>
          <div className="skel skel--line" style={{ width: 140, height: 26, marginBottom: 10 }} />
          <div className="skel skel--line" style={{ width: 300 }} />
        </div>
      </div>
      <div className="skel" style={{ height: 52, borderRadius: 12, margin: "18px 0 24px" }} />
      <div className="latest__grid">
        {Array.from({ length: 14 }, (_, i) => (
          <span key={i} className="pcard">
            <span className="pcard__img skel" />
            <span className="skel skel--line" style={{ width: "70%" }} />
          </span>
        ))}
      </div>
    </div>
  );
}
