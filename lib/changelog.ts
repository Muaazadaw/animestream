// "What's new": what the latest update added, newest first. Only the first entry is shown, so
// when something people will notice ships, add a new entry at the top (don't append to the old one).

export const CHANGELOG: { date: string; items: string[] }[] = [
  {
    date: "2026-12-07",
    items: [
      "Comments are a card under the show with ANIME and EP buttons to pick the thread; on phones it's a slim \"Comment…\" bar that opens the comments in a sheet from the bottom.",
      "The controls under the player use a cleaner font and stay slim: the toggles are one thin row (it scrolls sideways on phones), long server names are cut off with …, and the Shortcuts and Lights buttons are gone.",
      "The Provider list only shows servers that have the audio you picked (Sub or Dub), working ones first. A server that has no such episode, or just failed, is greyed out, and the extra \"dub\" tag is gone.",
      "Search and Trending work even when AniList is busy: the search box and their results pages now ask AniList from your own browser, so the site's shared 30-requests-a-minute limit no longer turns a search into an error page.",
      "Search-as-you-type is quicker and no longer waits on the server for every word.",
      "Episode pages open faster: episode details and source lists are kept from the anime page instead of being fetched again when you press an episode.",
      "Comments: each episode has The Anime Community's comment section under the show card. With hide-spoilers on, it asks before loading.",
      "New hard-sub server AnimeGG, and cleaner subtitles: stacked signs and effect leftovers are removed so only dialogue shows.",
    ],
  },
  {
    date: "2026-12-07",
    items: [
      "KickAssAnime and AniPM play again: their playlists now come through Mayoi's own relay (those sites turn Cloudflare away), while the video itself still streams straight from them.",
      "AnimeHeaven is back after being off for a while: its episodes now play over the site's own secure connection.",
      "Every server now streams through Mayoi itself instead of the old proxy service, so servers start in one step and their links work only on the site.",
      "If a server's playlist is refused, Mayoi quietly fetches it another way instead of leaving the player blank.",
    ],
  },
  {
    date: "2026-12-04",
    items: [
      "If a server can't find an episode, takes too long, plays a placeholder or keeps buffering, the player moves to the next server down the list by itself until one works.",
      "Pages open much faster, the manga home most of all: pages and episode lists are kept ready instead of being fetched again on every visit.",
      "Manga chapter lists no longer wait on slow sources: they show within a few seconds, and the rest join on your next visit.",
      "MangaFire and MangaDot are gone (their page images only load on their own sites), and AnimeHeaven is off for now for the same reason.",
      "Latest Updates → New now combines MangaPill, MangaKatana, MangaBuddy UK and Atsumaru's newly added titles too, including manga that aren't on AniList, each with its own page.",
      "MangaBuddy UK and WeebCentral added as manga sources (chapters, Latest Updates and search), and manga search finds MangaPill, MangaKatana, MangaBuddy UK and WeebCentral titles that aren't on AniList.",
      "Fixed missing covers on Atsumaru titles, and the dark shading along the sidebar is now one smooth fade.",
      "Moving between chapters is much faster: no page reload, and the next chapter is fetched ahead.",
      "Comments: each episode now has The Anime Community's comment section under the show card. With hide-spoilers on, it asks before loading.",
      "New hard-sub server: AnimeGG (720p). Subtitles are cleaned of stacked signs, effect layers and one-letter fragments, so they show dialogue only.",
      "New hard-sub server: Sun H-Sub (strm.cx's hard-subbed episodes). Converted subtitles no longer show drawing code as text.",
      "Later seasons (\"Season 2\", \"2nd Season\", \"…Arc\") now get their show's sharp backdrop and English logo on the home banner and the player.",
      "Home: Latest Episodes with Top Airing and Upcoming beside it, Continue Watching shows each show's wide banner, and episode cards show your list status (a clock for Planning).",
      "New servers: AniWaves (hard sub and dub) and Sun. AniWaves' video now streams through Mayoi itself, so it starts much faster.",
      "strm.cx is a new player choice (next to Plyr and ArtPlayer) that plays any server, with the show's logo loading screen and Mayoi's own play button.",
      "If a server doesn't have the episode you open, the next server that does is tried instead of the page waiting forever.",
      "Reanime and Reanime H-Sub no longer get skipped for a slow start: they're given time to load, and a lookup that fails once is retried.",
      "The Watching / Reading button on anime and manga pages now opens the list editor, which has a colour-coded status menu and a proper calendar for start and end dates.",
      "Switching apps on your phone no longer sends you back to the top of a chapter: the reader picks up where you were.",
      "Fixed the player staying blank on some servers and on iPhone.",
      "The home page shows its layout straight away and fills in as each part loads, instead of a spinner then everything at once.",
      "Sharper home banners (full-size artwork) with English title logos; the banner dims behind the page as you scroll.",
      "See-through sidebar and top bar, and a slim scrollbar.",
      "New anime page layout: big title, synopsis, an episode strip, and About next to the characters.",
      "Spoiler-safe: unwatched episodes' stills and titles are hidden, and the player shows the show's art and waits for you to press play.",
      "The player's loading screen shows the show's logo over its artwork.",
    ],
  },
  {
    date: "2026-11-29",
    items: [
      "Manga, manhwa and novels that aren't on AniList now show up in search, with their own page, and can be read and added to My List.",
      "Manga pages link to MangaUpdates, MangaBaka and MangaDex too.",
      "Manga home: Trending by Day, Week or Month, and Latest Updates with Hot / New, a type filter and a list view.",
      "MangaBuddy added as a manga source.",
      "Reader on phones: controls along the bottom, and tapping the middle of a page shows or hides them instead of turning it.",
    ],
  },
];
