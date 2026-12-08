import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAnime, titleOf } from "@/lib/anilist";
import { raceTimeout } from "@/lib/timeout";
import type { Audio } from "@/lib/storage";
import WatchGate from "./WatchGate";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ep?: string; source?: string; audio?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return {};
  // A busy AniList must not hold the page open: the page below is a shell that loads in the
  // browser, so it can start painting without the title.
  const m = await raceTimeout(getAnime(id), 2500, "watch metadata");
  return m ? { title: `Watch ${titleOf(m.title)}` } : {};
}

export default async function WatchPage({ params, searchParams }: Props) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const sp = await searchParams;
  const initialAudio: Audio | null = sp.audio === "dub" ? "dub" : sp.audio === "sub" ? "sub" : null;

  // The page's shape is sent at once; the player's data (episode lists, titles, art) is fetched
  // in the browser, so a slow source never leaves the visitor on a blank player. See WatchGate.
  return (
    <WatchGate
      id={id}
      initialAudio={initialAudio}
      initialEp={Number(sp.ep) || null}
      initialSource={sp.source ?? null}
    />
  );
}
