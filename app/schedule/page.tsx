import type { Metadata } from "next";
import { Suspense } from "react";
import { getSchedule } from "@/lib/anilist";
import ScheduleSkeleton from "./ScheduleSkeleton";
import ScheduleView from "./ScheduleView";

export const metadata: Metadata = { title: "Schedule" };
// On demand, not prerendered: a build that hits AniList while it is rate-limiting would otherwise fail the deploy.
export const dynamic = "force-dynamic";

/** The shell (title and placeholder days) is sent at once; the days fill in when AniList answers. */
export default function SchedulePage() {
  return (
    <div className="container page">
      <h1 className="page__title">Airing schedule</h1>
      <Suspense fallback={<ScheduleSkeleton />}>
        <ScheduleData />
      </Suspense>
    </div>
  );
}

async function ScheduleData() {
  const items = await getSchedule(7);
  return <ScheduleView items={items} />;
}
