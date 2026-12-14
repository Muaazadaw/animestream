import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAnime, titleOf } from "@/lib/anilist";
import { getShowArt } from "@/lib/extras";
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
  // browser, so it can start painting without the title. (The title is only the tab's wording;
  // the show's name is in the page itself once the browser has it.)
  const m = await raceTimeout(getAnime(id), 1200, "watch metadata");
  return m ? { title: `Watch ${titleOf(m.title)}` } : {};
}

export default async function WatchPage({ params, searchParams }: Props) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const sp = await searchParams;
  const initialAudio: Audio | null = sp.audio === "dub" ? "dub" : sp.audio === "sub" ? "sub" : null;

  // The page's shape is sent at once; the player's data (episode lists, titles, art) is fetched
  // in the browser, so a slow source never leaves the visitor on a blank player. See WatchGate.
  // The title and art for the loading logo, if they're to hand (both are cached after a visit to the
  // show's page); never waited on for long.
  const shell = await raceTimeout(
    (async () => {
      const m = await getAnime(id);
      if (!m) return null;
      const art = await getShowArt(m).catch(() => null);
      return { title: titleOf(m.title), backdrop: art?.backdrop ?? m.bannerImage ?? m.coverImage.extraLarge ?? null, logo: art?.logo ?? null };
    })(),
    900,
    "watch shell",
  );

  return (
    <WatchGate
      shell={shell}
      id={id}
      initialAudio={initialAudio}
      initialEp={Number(sp.ep) || null}
      initialSource={sp.source ?? null}
    />
  );
}
