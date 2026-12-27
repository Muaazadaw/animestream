// Chapter discovery for the manga pages: ask every source at once, answer with what is ready.
//
// The sources differ wildly in speed: MangaPill and WeebCentral usually answer in under
// a second, while MangaDex's id lookup, Asura and a site that has to be searched by name can take
// several. Waiting for all of them before showing anything made the chapter list feel broken, so a
// first request is answered as soon as the quick sources are in and says `partial`; the browser then
// asks once more for the complete list. Each source's own answer is cached (lib/cache), and a source
// that was still loading keeps loading in the background, so the follow-up is cheap and a source is
// only ever slow once.

import { getManga, type MediaDetail, type MediaTitle } from "../anilist";
import { cached, peekCache } from "../cache";
import { raceTimeout } from "../timeout";
import { findMangaDexId, getChapters, getChapterTitles, type Chapter } from "./mangadex";
import { getChapters as getAsuraChapters } from "./asura";
import { getChapters as getAtsumaruChapters, getNovelChapters as getAtsumaruNovelChapters } from "./atsumaru";
import { getChapters as getMangaBuddyUkChapters } from "./mangabuddy1";
import { getChapters as getWeebCentralChapters } from "./weebcentral";
import { getChapters as getMangaKatanaChapters } from "./mangakatana";
import { getChapters as getMangaPillChapters } from "./mangapill";
import { getExternalChapters, isExternalKey } from "./external";
import * as lncrawl from "./lncrawl";
import { fillNames, type ChapterNames } from "./names";
import { chapterNames } from "./wikipedia";
import type { MangaSourceId, SourceChapters } from "./sources";

/** How long the first answer waits for one source; a slower one keeps loading in the background. */
const FAST_MS = 2200;
/** How long the follow-up waits, with everything that answered last time already cached. */
const FULL_MS = 7000;
/** After the first source has chapters, how long the first answer waits for the other quick ones. */
const EARLY_GRACE_MS = 400;
/** A retry under another of the manga's names is given up on after this long. */
const ALT_MS = 4000;

export type ChaptersPage = {
  sources: SourceChapters;
  /** Some sources hadn't answered yet; the same request with `full=1` will have them. */
  partial?: boolean;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One source's chapters, waiting at most `budget` ms. `null` means "no answer yet" (it keeps
 * loading in the background); an empty list means the source really has none.
 *
 * `alt` marks a retry under another of the manga's names: an empty answer there is a definite
 * "not listed under that name", so it is kept much longer than a passing failure.
 */
async function list(
  name: string,
  id: number | string,
  load: () => Promise<Chapter[]>,
  budget = FAST_MS,
  alt = false,
): Promise<Chapter[] | null> {
  const job = cached(
    `manga:chapters:${name}:${id}`,
    {
      fresh: 600,
      keep: 3 * 86400,
      // An empty answer is often a passing block or timeout: only keep it briefly, and never share it.
      freshFor: (c) => (c.length ? 600 : alt ? 6 * 3600 : 120),
      // Atsumaru's are kept by its own file already (lib/manga/atsumaru).
      persist: (c) => c.length > 0 && !name.startsWith("atsumaru") && JSON.stringify(c).length < 150_000,
    },
    load,
  );
  return raceTimeout(job, budget, name);
}

type Loader = (title: MediaTitle) => Promise<Chapter[]>;

/** The sources that can be asked under a different one of the manga's names. (Atsumaru tries them itself, and only when it has to: each question costs money.) */
const NAME_SOURCES: Partial<Record<MangaSourceId, Loader>> = {
  asura: getAsuraChapters,
  mangakatana: getMangaKatanaChapters,
  mangapill: getMangaPillChapters,
  mangabuddy1: getMangaBuddyUkChapters,
  weebcentral: getWeebCentralChapters,
};

/** The novels service's key for an AniList novel, looked up once a day (and a miss again after 10 minutes). */
export function novelKey(id: number, title: MediaTitle): Promise<string | null> {
  return cached(`manga:lnkey:${id}`, { fresh: 86400, keep: 7 * 86400, freshFor: (k) => (k ? 86400 : 600), persist: (k) => !!k }, () => lncrawl.keyForTitle(title));
}

const NAMES_KEEP = 60 * 86400;
/** One-Punch Man: the sites number the online chapters, Wikipedia the ones in the books. The other 40 popular manga compared agree. */
const OTHER_NUMBERS = 74347;

/**
 * The chapter names the free databases know for a manga: Wikipedia's official English ones first, then MangaDex's. Looked
 * up twice a day, weekly once it has ended. Names found before are kept, since MangaDex drops old chapters it only links to.
 */
async function knownNames(m: MediaDetail, mangaDexId: Promise<string | null>): Promise<ChapterNames> {
  const key = `manga:names:${m.id}`;
  const fresh = m.status === "FINISHED" ? 7 * 86400 : 43200;
  const found = await cached<{ names: ChapterNames; whole: boolean }>(
    key,
    // An answer one of the two is missing from is asked for again in ten minutes.
    { fresh, keep: NAMES_KEEP, freshFor: (d) => (d.whole ? fresh : 600) },
    async () => {
      const failed = (e: unknown) => (console.warn("[manga/names]", m.id, String(e).slice(0, 120)), null);
      const [before, wikipedia, mangadex] = await Promise.all([
        peekCache<{ names: ChapterNames }>(key, NAMES_KEEP),
        // A one-shot often has the name of the series made from it.
        m.format === "ONE_SHOT" || m.id === OTHER_NUMBERS ? {} : chapterNames(m.title).catch(failed),
        mangaDexId.then((id) => (id ? getChapterTitles(id) : {})).catch(failed),
      ]);
      return { names: { ...before?.names, ...mangadex, ...wikipedia }, whole: !!wikipedia && !!mangadex };
    },
  );
  return found.names;
}

/** A title that isn't on AniList: its one source's chapters (see lib/manga/external). */
export async function externalChapters(raw: string): Promise<SourceChapters> {
  return cached(
    `manga:chapters:external:${raw}`,
    { fresh: 600, keep: 3 * 86400, freshFor: (s) => (Object.keys(s).length ? 600 : 120) },
    () => getExternalChapters(raw).then((s): SourceChapters => fillNames(s)).catch((e) => (console.error("[manga/chapters]", raw, e), {} as SourceChapters)),
  );
}

/**
 * Every readable English chapter of a manga, by source (oldest first; sources with none are left
 * out). `null` when the manga itself isn't known. With `full`, slower sources are given longer and
 * sources that came back short are asked again under the manga's other names. `newest` is for the lists that
 * look up dozens of titles for their newest chapter: Atsumaru is then only asked when nobody else has the manga.
 */
export async function discoverChapters(id: number, full = false, newest = false): Promise<ChaptersPage | null> {
  const m = await getManga(id).catch(() => null);
  if (!m) return null;
  const budget = full ? FULL_MS : FAST_MS;

  // Novels: Atsumaru's text chapters and the novels service's (the comic sites carry the manga
  // adaptation, which a title match would otherwise put on the novel's page).
  if (m.format === "NOVEL") {
    const [atsumaru, ln] = await Promise.all([
      list("atsumaru-novel", id, () => getAtsumaruNovelChapters(m.title, m.startDate?.year ?? null), budget),
      lncrawl.configured()
        ? list("lncrawl", id, async () => {
            const key = await novelKey(id, m.title);
            return key ? lncrawl.chapterList(key) : [];
          }, budget)
        : Promise.resolve([] as Chapter[]),
    ]);
    const sources: SourceChapters = {};
    if (atsumaru?.length) sources.atsumaru = atsumaru;
    if (ln?.length) sources.lncrawl = ln;
    return { sources, partial: atsumaru === null || ln === null };
  }

  // MangaDex's id lookup runs alongside the other sources instead of in front of them.
  const mdId = findMangaDexId(m.id, m.title);
  const mdIdJob = raceTimeout(mdId, budget, "mangadex id");
  const alts = [...new Set((m.synonyms ?? []).map((n) => n.trim()).filter((n) => n.length >= 4))].slice(0, 3);
  const atsumaru: Loader = (t) => getAtsumaruChapters(t, m.startDate?.year ?? null, newest ? [] : alts);

  const jobs: [MangaSourceId, Promise<Chapter[] | null>][] = [
    ["mangadex", mdIdJob.then((mdId) => (mdId ? list("mangadex", id, () => getChapters(mdId), budget) : null))],
    ["asura", list("asura", id, () => getAsuraChapters(m.title), budget)],
    ["mangakatana", list("mangakatana", id, () => getMangaKatanaChapters(m.title), budget)],
    ["mangapill", list("mangapill", id, () => getMangaPillChapters(m.title), budget)],
    ["mangabuddy1", list("mangabuddy1", id, () => getMangaBuddyUkChapters(m.title), budget)],
    ["weebcentral", list("weebcentral", id, () => getWeebCentralChapters(m.title), budget)],
    ...(newest ? [] : [["atsumaru", list("atsumaru", id, () => atsumaru(m.title), budget)] as [MangaSourceId, Promise<Chapter[] | null>]]),
  ];
  const namesJob = newest ? null : raceTimeout(knownNames(m, mdId), FULL_MS, "chapter names");

  const answers = new Map<MangaSourceId, Chapter[] | null>();
  // The first answer doesn't wait for the slowest source: once one has chapters, the quick ones
  // get a moment more to join and the rest keep loading for the follow-up (`partial`).
  let firstFound: (() => void) | undefined;
  const somethingToShow = new Promise<void>((resolve) => (firstFound = resolve));
  const all = Promise.all(
    jobs.map(async ([key, job]) => {
      const chapters = await job.catch(() => null);
      answers.set(key, chapters);
      if (chapters?.length) firstFound?.();
    }),
  );
  const early = full ? new Promise<void>(() => {}) : somethingToShow.then(() => sleep(EARLY_GRACE_MS));
  await Promise.race([all, early, sleep(budget + 100)]);
  const partial = jobs.some(([key]) => !answers.has(key) || answers.get(key) === null);

  const found: SourceChapters = {};
  for (const [key, chapters] of answers) if (chapters?.length) found[key] = chapters;
  if (newest && !partial && !Object.keys(found).length) {
    const chapters = await list("atsumaru", id, () => atsumaru(m.title), budget);
    if (chapters?.length) found.atsumaru = chapters;
  }

  // A source that came back empty, or with far fewer chapters than the best one, usually just
  // didn't recognise the title (sites list a manga under another of its names). Ask it again under
  // the manga's other names, so one site's short list doesn't leave a hundred-chapter hole. Only
  // the follow-up does this: it would otherwise hold the first answer back by seconds.
  const best = Math.max(0, ...Object.values(found).map((l) => l?.length ?? 0));
  if (full && alts.length && best >= 20) {
    await Promise.all(
      (Object.keys(NAME_SOURCES) as MangaSourceId[])
        .filter((key) => (found[key]?.length ?? 0) < best * 0.6)
        .map(async (key) => {
          // All the other names at once (4 s in all, not 4 s each), then the longest list wins.
          const tries = await Promise.all(
            alts.map((name, i) => {
              const title: MediaTitle = { english: name, romaji: name, native: null, userPreferred: name };
              return list(`${key}:alt${i}`, id, () => NAME_SOURCES[key]!(title), ALT_MS, true);
            }),
          );
          const better = tries.reduce<Chapter[] | null>((m, l) => (l && l.length > (m?.length ?? 0) ? l : m), null);
          // A handful of chapters under another name is another manga ("Romantic Egoist" for Ouran), not a short list of this one.
          if (better && better.length > (found[key]?.length ?? 0) && better.length >= best * 0.3) found[key] = better;
        }),
    );
  }

  // The first answer hardly waits for the names; the follow-up brings them.
  const names = await Promise.race([namesJob, sleep(full ? 3000 : 150)]);
  const sources: SourceChapters = fillNames(found, names ?? undefined);

  return partial ? { sources, partial: true } : { sources };
}

export { isExternalKey };
