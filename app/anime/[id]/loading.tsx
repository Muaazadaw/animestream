import { RowSkeleton } from "@/components/Skeletons";

// Shown the moment an anime is opened, while its page is put together: the page's shape, so the
// click answers at once instead of after a wait.
export default function AnimeLoading() {
  return (
    <div className="detail" aria-busy="true" aria-label="Loading anime">
      <div className="detail__banner" />
      <div className="container detail__main detail__main--wide">
        <div className="detail__cover skel" style={{ aspectRatio: "2 / 3" }} />
        <div className="detail__info">
          <div className="skel skel--title" style={{ width: "60%", height: 44 }} />
          <div className="skel skel--line" style={{ width: "30%" }} />
          <div className="skel skel--line" style={{ width: "45%" }} />
          <div className="skel-row" style={{ justifyContent: "flex-start" }}>
            {[130, 120].map((w, i) => (
              <div key={i} className="skel skel--btn" style={{ width: w }} />
            ))}
          </div>
          <div className="skel skel--line" style={{ width: "90%", marginTop: 16 }} />
          <div className="skel skel--line" style={{ width: "80%" }} />
        </div>
      </div>
      <div className="container">
        <RowSkeleton cards={6} />
      </div>
    </div>
  );
}
