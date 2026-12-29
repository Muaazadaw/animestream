"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useNotifications } from "@/lib/notifications";
import { pushState } from "@/lib/push-client";
import { getProfile, setProfile, STORAGE_EVENT, type Profile } from "@/lib/storage";
import { logout, useAccount } from "@/lib/sync";
import { getMode, setMode, type Mode } from "@/lib/mode";
import { openSettings } from "@/lib/settings-modal";
import { Icon } from "./Menu";

export function useProfile() {
  const [profile, setProfile] = useState<Profile>({ updatedAt: 0 });
  useEffect(() => {
    const update = () => setProfile(getProfile());
    update();
    window.addEventListener(STORAGE_EVENT, update);
    return () => window.removeEventListener(STORAGE_EVENT, update);
  }, []);
  return profile;
}

export function Avatar({ src, name, size = 36 }: { src?: string | null; name: string; size?: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="avatar" src={src} alt="" width={size} height={size} style={{ width: size, height: size }} />
  ) : (
    <span className="avatar avatar--initial" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function relTime(ms: number) {
  const diff = ms - Date.now();
  const abs = Math.abs(diff) / 1000;
  const n =
    abs < 3600 ? [Math.max(1, Math.round(abs / 60)), "minute"] :
    abs < 86400 ? [Math.round(abs / 3600), "hour"] :
    abs < 86400 * 60 ? [Math.round(abs / 86400), "day"] : null;
  if (!n) return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const text = `${n[0]} ${n[1]}${n[0] === 1 ? "" : "s"}`;
  return diff > 0 ? `in ${text}` : `${text} ago`;
}

/** Closes a popover on outside click / Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const FIRST = 8;

const NO_COVER_ICON = { chapter: "book", wrapped: "flame", season: "play", episode: "play", soon: "clock", upcoming: "clock" } as const;

function Notifications() {
  const { aired, upcoming, unread, loading, isRead, setRead, markAllRead } = useNotifications();
  const { open, setOpen, ref } = usePopover();
  const [tab, setTab] = useState<"aired" | "upcoming">("aired");
  const [all, setAll] = useState(false);
  const [offerPush, setOfferPush] = useState(false);
  useEffect(() => {
    if (open) void pushState().then((s) => setOfferPush(s === "off" || s === "install"));
  }, [open]);
  const items = tab === "aired" ? aired : upcoming;
  const shown = all ? items : items.slice(0, FIRST);

  return (
    <div className="acct" ref={ref}>
      <button
        className={`acct__btn ${open ? "is-open" : ""}`}
        onClick={() => (setOpen(!open), setAll(false))}
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
      >
        <Icon name="inbox" size={18} />
        {unread ? <span className="acct__badge">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="acct__pop notif">
          <div className="notif__head">
            <h3>Notifications</h3>
            {unread ? (
              <button className="link-btn notif__all" onClick={markAllRead}>
                Mark all read
              </button>
            ) : null}
          </div>
          <div className="notif__tabs">
            <button className={tab === "aired" ? "is-active" : ""} onClick={() => (setTab("aired"), setAll(false))}>
              New{unread ? <em>{unread}</em> : null}
            </button>
            <button className={tab === "upcoming" ? "is-active" : ""} onClick={() => (setTab("upcoming"), setAll(false))}>
              Upcoming
            </button>
          </div>

          {items.length === 0 ? (
            <p className="notif__empty">
              {loading
                ? "Checking your shows…"
                : tab === "aired"
                  ? "You're all caught up. New episodes, chapters and seasons of what's in your lists show up here."
                  : "No upcoming episodes for shows in your lists."}
            </p>
          ) : (
            <div className="notif__list">
              {shown.map((n) => {
                const tracked = n.kind !== "upcoming";
                const read = !tracked || isRead(n.id);
                return (
                  <div key={n.id} className={`nrow ${read ? "" : "is-unread"}`}>
                    <Link
                      href={n.href}
                      className="nrow__main"
                      onClick={() => {
                        if (tracked) setRead(n.id, true);
                        setOpen(false);
                      }}
                    >
                      {n.cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={n.cover} alt="" loading="lazy" />
                      ) : (
                        <span className="nrow__icon">
                          <Icon name={NO_COVER_ICON[n.kind]} size={20} />
                        </span>
                      )}
                      <span className="nrow__body">
                        <span className="nrow__title">{n.title}</span>
                        <span className="nrow__meta">
                          <b>{n.label}</b>
                          <span>{relTime(n.at ?? n.time)}</span>
                        </span>
                      </span>
                      {!read ? <span className="nrow__dot" aria-hidden /> : null}
                    </Link>
                    {tracked ? (
                      <button className="nrow__read" onClick={() => setRead(n.id, !read)} title={read ? "Mark unread" : "Mark read"} aria-label={read ? "Mark unread" : "Mark read"}>
                        <Icon name="check" size={14} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
              {items.length > FIRST ? (
                <button className="notif__more" onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show ${items.length - FIRST} more`}
                </button>
              ) : null}
            </div>
          )}
          {offerPush ? (
            <button className="notif__push" onClick={() => (setOpen(false), openSettings("notifications"))}>
              <Icon name="inbox" size={15} /> Get these on this device
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Phones: the account menu as a bottom sheet with the site's pages, like an app menu. */
function AccountSheet({ name, avatar, close }: { name: string; avatar?: string | null; close: () => void }) {
  const [mode, setModeState] = useState<Mode>("anime");
  useEffect(() => setModeState(getMode()), []);
  const manga = mode === "manga";
  const sheet = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; y: number; at: number; speed: number } | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The page behind stays put while the sheet is open (it's mounted but hidden on computers).
  useEffect(() => {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      clearTimeout(closing.current);
    };
  }, []);

  /** Moves the sheet to y px below its resting place, over ms (0 = at once). Straight to the DOM: no render per frame. */
  function place(y: number, ms: number) {
    const el = sheet.current;
    const back = backdrop.current;
    if (!el || !back) return;
    const ease = `${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
    el.style.animation = back.style.animation = "none";
    el.style.transition = ms ? `transform ${ease}` : "none";
    back.style.transition = ms ? `opacity ${ease}` : "none";
    el.style.transform = `translate3d(0, ${y}px, 0)`;
    back.style.opacity = String(1 - Math.max(0, y) / el.offsetHeight);
  }

  /** Slides the sheet out, then closes it. A faster flick (px per ms) leaves faster. */
  function dismiss(speed = 0) {
    if (closing.current) return;
    const height = sheet.current?.offsetHeight ?? 0;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ms = still ? 0 : speed > 0 ? Math.min(260, Math.max(140, height / speed)) : 260;
    place(height, ms);
    closing.current = setTimeout(close, ms);
  }

  const grab = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (!e.isPrimary || e.button !== 0 || closing.current || !sheet.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      // Caught mid-slide, it carries on from where it is.
      const y = new DOMMatrix(getComputedStyle(sheet.current).transform).m42;
      drag.current = { from: e.clientY - y, y, at: e.timeStamp, speed: 0 };
      place(y, 0);
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (!d) return;
      const raw = e.clientY - d.from;
      const y = raw < 0 ? -28 * (1 - Math.exp(raw / 90)) : raw; // pulled up, it only stretches a little
      const dt = e.timeStamp - d.at;
      if (dt > 0) d.speed = 0.7 * ((y - d.y) / dt) + 0.3 * d.speed;
      d.y = y;
      d.at = e.timeStamp;
      place(y, 0);
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      const speed = e.timeStamp - d.at > 80 ? 0 : d.speed; // held still before letting go
      const far = d.y > (sheet.current?.offsetHeight ?? 0) * 0.3;
      if (d.y > 0 && (speed > 0.5 || (far && speed > -0.2))) dismiss(speed);
      else place(0, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320);
    },
    onPointerCancel() {
      if (!drag.current) return;
      drag.current = null;
      place(0, 320);
    },
  };
  const explore = manga
    ? [
        { href: "/manga", label: "Home", icon: "home" },
        { href: "/search?type=manga", label: "Discover", icon: "compass" },
        { href: "/", label: "Switch to anime", icon: "play", mode: "anime" as const },
      ]
    : [
        { href: "/", label: "Home", icon: "home" },
        { href: "/search", label: "Discover", icon: "compass" },
        { href: "/manga", label: "Switch to manga", icon: "book", mode: "manga" as const },
      ];

  return (
    <>
      <div ref={backdrop} className="asheet__backdrop" onClick={() => dismiss()} />
      <div ref={sheet} className="asheet" role="dialog" aria-label="Account menu">
        <div className="asheet__grab" {...grab}>
          <div className="sheet-handle">
            <span />
          </div>
          <div className="asheet__me">
            <Avatar src={avatar} name={name} size={64} />
            <strong>{name}</strong>
          </div>
        </div>
        <button className="asheet__x" onClick={() => dismiss()} aria-label="Close">
          <Icon name="close" size={20} />
        </button>
        <div className="asheet__card">
          <Link href="/library" onClick={close}>
            <Icon name="user" size={20} /> <span>Your profile</span> <Icon name="next" size={16} />
          </Link>
          <Link href="/history" onClick={close}>
            <Icon name="rewatch" size={20} /> <span>History</span> <Icon name="next" size={16} />
          </Link>
          <button onClick={() => (close(), openSettings("profile"))}>
            <Icon name="gear" size={20} /> <span>Settings</span> <Icon name="next" size={16} />
          </button>
        </div>
        <span className="asheet__label">Explore</span>
        <div className="asheet__card">
          {explore.map((x) => (
            <Link key={x.href} href={x.href} onClick={() => (x.mode ? setMode(x.mode) : null, close())}>
              <Icon name={x.icon} size={20} /> <span>{x.label}</span> <Icon name="next" size={16} />
            </Link>
          ))}
        </div>
        <div className="asheet__card">
          <button className="asheet__out" onClick={() => (close(), void logout())}>
            <Icon name="power" size={20} /> <span>Sign out</span>
          </button>
        </div>
      </div>
    </>
  );
}

/** Pulls the AniList profile picture and banner again now and then, so a change made on AniList shows up here. */
function useAniListProfile(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    try {
      if (Date.now() - Number(sessionStorage.getItem("as:al-profile") ?? 0) < 10 * 60_000) return;
      sessionStorage.setItem("as:al-profile", String(Date.now()));
    } catch {}
    fetch("/api/anilist-user")
      .then((r) => (r.ok ? (r.json() as Promise<{ avatar: string | null; banner: string | null }>) : null))
      .then((d) => {
        if (!d) return;
        const p = getProfile();
        const next: Partial<Profile> = {};
        if (d.banner !== (p.banner ?? null)) next.banner = d.banner;
        // A picture that came from AniList is replaced by its current one; a custom link is left alone.
        const fromAniList = !p.avatar || /(^|\.)anilist\.co\//.test(p.avatar);
        if (d.avatar && fromAniList && p.avatar !== d.avatar) next.avatar = d.avatar;
        if (Object.keys(next).length) setProfile(next);
      })
      .catch(() => {});
  }, [signedIn]);
}

export default function AccountMenu() {
  const { user, display } = useAccount();
  const profile = useProfile();
  useAniListProfile(!!user);
  const { open, setOpen, ref } = usePopover();
  const name = display ?? profile.anilist?.name ?? user ?? "…";

  return (
    <div className="acct-group">
      <Notifications />
      <div className="acct" ref={ref}>
        <button className={`acct__avatar ${open ? "is-open" : ""}`} onClick={() => setOpen(!open)} aria-label="Account menu">
          <Avatar src={profile.avatar} name={name} />
        </button>
        {open ? <AccountSheet name={name} avatar={profile.avatar} close={() => setOpen(false)} /> : null}
        {open ? (
          <div className="acct__pop acct__menu">
            <div className="acct__row">
              <Link href="/library" className="acct__name" onClick={() => setOpen(false)}>
                <Icon name="user" size={16} />
                <span>{name}</span>
              </Link>
              <Link href="/settings" className="acct__gear" onClick={(e) => (e.preventDefault(), setOpen(false), openSettings("profile"))} aria-label="Settings">
                <Icon name="gear" size={18} />
              </Link>
            </div>
            <button className="acct__logout" onClick={() => (setOpen(false), void logout())}>
              <Icon name="power" size={16} /> Sign out
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
