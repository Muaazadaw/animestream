"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { getMode, MODE_EVENT, setMode, type Mode } from "@/lib/mode";
import { recordPath } from "@/lib/nav";
import { logout, useAccount } from "@/lib/sync";
import { openSettings } from "@/lib/settings-modal";
import AccountMenu from "./AccountMenu";
import { LogoMark } from "./Logo";
import { Icon } from "./Menu";
import { useGlide } from "./Motion";

// Both appear only on interaction (focusing the search box / opening the manga header), so they
// stay out of the script the header needs to paint.
const PickForMe = dynamic(() => import("./PickForMe"), { ssr: false });
const SearchSuggestions = dynamic(() => import("./SearchSuggestions"), { ssr: false });

const NAV = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/trending", label: "Trending", icon: "flame" },
  { href: "/search", label: "Browse", icon: "compass" },
  { href: "/library", label: "My List", icon: "library" },
  { href: "/downloads", label: "Downloads", icon: "download" },
];
const MANGA_NAV = [
  { href: "/manga", label: "Home", icon: "home" },
  { href: "/search?type=manga", label: "Browse", icon: "compass" },
  { href: "/library", label: "My List", icon: "library" },
  { href: "/downloads", label: "Downloads", icon: "download" },
];

/** Switches the remembered mode when you open an anime-only or manga-only page. */
function ModeWatcher({ onTrending }: { onTrending: (on: boolean) => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const type = params.get("type");
  const trending = pathname === "/search" && params.get("sort") === "TRENDING_DESC";
  useEffect(() => onTrending(trending), [trending, onTrending]);
  useEffect(() => {
    if (pathname.startsWith("/manga") || (pathname === "/search" && type === "manga")) setMode("manga");
    else if (pathname === "/" || /^\/(anime|watch|schedule|trending|discover|search)(\/|$)/.test(pathname)) setMode("anime");
  }, [pathname, type]);
  return null;
}

/** Left icon rail (bottom bar on phones) plus a top bar with search and the account menu. */
export default function Header() {
  const router = useRouter();
  const pathname = usePathname();
  // Remember the previous page, for the readers' "back to manga" (see lib/nav).
  useEffect(() => recordPath(pathname), [pathname]);
  const { user } = useAccount();
  const [q, setQ] = useState("");
  const [scrolled, setScrolled] = useState(false);
  // Phones: the search field opens over the top bar when you tap the icon.
  const [searchOpen, setSearchOpen] = useState(false);
  // Suggestions (and their script) are asked for on the first focus, not with the page.
  const [suggest, setSuggest] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" jumps to the search bar (unless you're already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Manga mode: on the manga pages, and on shared pages (My List, settings) after you picked it.
  const [mode, setModeState] = useState<Mode>("anime");
  const [trendingSearch, setTrendingSearch] = useState(false);
  useEffect(() => {
    const sync = () => setModeState(getMode());
    sync();
    window.addEventListener(MODE_EVENT, sync);
    return () => window.removeEventListener(MODE_EVENT, sync);
  }, []);
  const manga = pathname.startsWith("/manga") || mode === "manga";
  const modeSwitch = useGlide<HTMLElement>(manga);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = searchRef.current;
    if (input && getComputedStyle(input).display === "none") {
      // Open and focus within this same tap: phones (iOS especially) only bring up the
      // keyboard for a focus that happens during the tap itself, not a moment later.
      // The bar grows out of the icon: how far the icon sits from either end of the open bar (10px insets).
      const form = e.currentTarget as HTMLElement;
      const icon = form.getBoundingClientRect();
      form.style.setProperty("--sl", `${Math.max(0, icon.left - 10)}px`);
      form.style.setProperty("--sr", `${Math.max(0, innerWidth - 10 - icon.right)}px`);
      flushSync(() => setSearchOpen(true));
      searchRef.current?.focus();
      return;
    }
    setSearchOpen(false);
    const term = q.trim();
    const params = new URLSearchParams();
    if (manga) params.set("type", "manga");
    if (term) params.set("q", term);
    router.push(`/search${params.size ? `?${params}` : ""}`);
  }

  const nav = manga ? MANGA_NAV : NAV;
  const active = (href: string) => {
    const [path, query] = href.split("?");
    if (path === "/" || path === "/manga") return pathname === path;
    // Search sorted by trending is Trending (manga mode); any other search is Browse.
    if (path === "/search") return pathname === "/search" && (query?.includes("TRENDING") ?? false) === trendingSearch;
    return pathname.startsWith(path);
  };

  // The sign-in, invite and admin screens are full-page cards without the site chrome.
  if (/^\/(gate|admin|settings\/anilist)(\/|$)/.test(pathname)) return null;
  // The manga reader is full screen with its own controls.
  // (Titles that aren't on AniList have keys like "mu-deadpool-2016", not numbers.)
  if (/^\/manga\/[^/]+\/read\//.test(pathname)) return null;

  return (
    <>
      <Suspense fallback={null}>
        <ModeWatcher onTrending={setTrendingSearch} />
      </Suspense>
      <aside className="rail">
        <Link href="/" className="rail__logo" aria-label="Mayoi home">
          <LogoMark size={40} tile={false} />
        </Link>
        <nav className="rail__nav">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className={`rail__item ${active(n.href) ? "is-active" : ""}`} title={n.label}>
              <Icon name={n.icon} size={20} />
              <span className="rail__label">{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="rail__bottom">
          <Link
            href="/settings"
            className={`rail__item ${active("/settings") ? "is-active" : ""}`}
            title="Settings"
            prefetch={false}
            onClick={(e) => (e.preventDefault(), openSettings("profile"))}
          >
            <Icon name="gear" size={20} />
            <span className="rail__label">Settings</span>
          </Link>
          {user ? (
            <button className="rail__item" title="Sign out" onClick={() => void logout()}>
              <Icon name="power" size={20} />
              <span className="rail__label">Sign out</span>
            </button>
          ) : null}
        </div>
      </aside>

      <header className={`topbar ${scrolled ? "topbar--solid" : ""}`}>
        <div className="topbar__left">
          {pathname !== "/" && pathname !== "/manga" ? (
            <button
              className="topbar__back"
              aria-label="Back"
              title="Back"
              onClick={() => (window.history.length > 1 ? router.back() : router.push(manga ? "/manga" : "/"))}
            >
              <Icon name="prev" size={18} />
            </button>
          ) : null}
          <nav className="mode glide" aria-label="Anime or manga" ref={modeSwitch}>
            {/* On search, the other mode opens its own search; tapping the current mode goes home. */}
            <Link href={pathname === "/search" && manga ? "/search" : "/"} className={!manga ? "is-active" : ""} onClick={() => setMode("anime")}>
              Anime
            </Link>
            <Link href={pathname === "/search" && !manga ? "/search?type=manga" : "/manga"} className={manga ? "is-active" : ""} onClick={() => setMode("manga")}>
              Manga
            </Link>
          </nav>
        </div>
        <form className={`search ${searchOpen ? "is-open" : ""}`} onSubmit={submit} role="search">
          {/* The field itself; phones put Cancel beside it, outside the box. */}
          <div className="search__box">
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={manga ? "Search manga…" : "Search anime…"}
              aria-label={manga ? "Search manga" : "Search anime"}
              enterKeyHint="search"
              onFocus={() => setSuggest(true)}
              onBlur={(e) => !e.currentTarget.value && setSearchOpen(false)}
              onKeyDown={(e) => e.key === "Escape" && (setSearchOpen(false), e.currentTarget.blur())}
            />
            {q ? (
              <button type="button" className="search__clear" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()} onClick={() => (setQ(""), searchRef.current?.focus())}>
                <Icon name="close" size={14} />
              </button>
            ) : null}
            {/* Anime has the Discover page instead. */}
            {manga ? <PickForMe manga /> : null}
            {/* Phones: the filters page, from the open search. */}
            <Link href={manga ? "/search?type=manga" : "/search"} className="search__browse" onMouseDown={(e) => e.preventDefault()} onClick={() => (setQ(""), setSearchOpen(false))}>
              Browse
            </Link>
            <button type="submit" className="search__go" aria-label="Search">
              <Icon name="search" size={17} />
            </button>
          </div>
          {/* Phones: close the full-width search. */}
          <button type="button" className="search__close" onClick={() => (setQ(""), setSearchOpen(false))}>
            Cancel
          </button>
          {suggest ? (
            <SearchSuggestions q={q} manga={manga} onPick={() => (setQ(""), setSearchOpen(false), searchRef.current?.blur())} />
          ) : null}
        </form>
        <AccountMenu />
      </header>
    </>
  );
}
