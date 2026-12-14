// The airing schedule's shape while its data is on the way, so the page title and day tabs don't
// sit alone on a blank page.
export default function ScheduleSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading schedule">
      <div className="tabs">
        {Array.from({ length: 3 }, (_, i) => (
          <span key={i} className="skel" style={{ width: 74, height: 52, borderRadius: 10 }} />
        ))}
      </div>
      <div className="schedule">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="sched">
            <span className="skel skel--line" style={{ width: 44 }} />
            <span className="skel" style={{ width: 56, height: 78, borderRadius: 6 }} />
            <span className="sched__body">
              <span className="skel skel--line" style={{ width: "70%" }} />
              <span className="skel skel--line" style={{ width: "40%" }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
