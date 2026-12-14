import ScheduleSkeleton from "./ScheduleSkeleton";

// Shown the moment the Schedule link is pressed, in the page's own shape.
export default function ScheduleLoading() {
  return (
    <div className="container page">
      <h1 className="page__title">Airing schedule</h1>
      <ScheduleSkeleton />
    </div>
  );
}
