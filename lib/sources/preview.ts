import type { SourceProvider } from "./types";

// When a show has only just started and no server has its first episode yet, the trailer plays
// in its place (a YouTube embed). Listed last, so it is only reached once every real server
// has failed; it offers nothing for a show that is further along.
// shortcut: only shows with at most 2 aired episodes, raise it if newer episodes of longer shows should fall back too.
const NEW_SHOW_EPISODES = 2;

export const previewProvider: SourceProvider = {
  id: "preview",
  name: "Preview",
  tags: ["preview"],

  isEnabled: () => true,

  async getEpisodes(anime) {
    if (!anime.trailer || anime.airedEpisodes > NEW_SHOW_EPISODES) return [];
    return Array.from({ length: Math.max(1, anime.airedEpisodes) }, (_, i) => ({ number: i + 1, title: "Trailer" }));
  },

  async getStream(anime) {
    if (!anime.trailer) return null;
    return { sources: [{ type: "embed", preview: true, url: `https://www.youtube-nocookie.com/embed/${anime.trailer}?autoplay=1&rel=0` }] };
  },
};
