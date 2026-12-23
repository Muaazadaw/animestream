// Accounts and a signed session cookie. An account is either local (username +
// password) or an AniList identity. Creating one needs an invite (see
// lib/invites.ts); after that, signing in is enough on any device. Server only.

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { promisify } from "util";
import { dbDel, dbGet, dbSet, withLock } from "./db";
import { anilistEndpoint } from "./anilist-endpoint";
import { forgetUser } from "./push";
import { inviteUsable, invitePasswordOk, listInvites, useInvite } from "./invites";
import { GATE_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions, signValue, verifyValue } from "./signed";

const scrypt = promisify(scryptCb) as (pw: string, salt: string, len: number) => Promise<Buffer>;

type UserRecord = {
  name: string;
  createdAt: number;
  anilistId?: number;
  /** AniList display name and avatar, refreshed at each sign-in. */
  display?: string;
  avatar?: string | null;
  /** The invite this account was created with. */
  invite?: string;
  /** Bumped to sign the account out on every device (a password reset does this); a login cookie carries the number it was made under. */
  sv?: number;
  /** Local accounts only. */
  salt?: string;
  hash?: string;
};

export type AniListViewer = { id: number; name: string; avatar: string | null };

/** The session secret. It must come from the environment, because the middleware checks sessions too. */
function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}

/** The owner's own account, signed in from /admin with ADMIN_PASSWORD (for testing the site). */
export const ADMIN_ACCOUNT = "admin";
const USERS_INDEX = "users:index";

async function indexUser(name: string) {
  await withLock(USERS_INDEX, async () => {
    const all = (await dbGet<string[]>(USERS_INDEX)) ?? [];
    if (!all.includes(name)) await dbSet(USERS_INDEX, [name, ...all]);
  });
}

export function normalizeName(name: string) {
  return name.trim().toLowerCase();
}

/** 3–24 letters, numbers, _ or -; "al" + digits is reserved for AniList accounts. */
export function validName(name: string) {
  return /^[a-z0-9_-]{3,24}$/.test(name) && !/^al\d+$/.test(name) && name !== ADMIN_ACCOUNT;
}

/** The invite entered on this browser in the last hour, if it still has uses left. */
async function enteredInvite(): Promise<string | null> {
  const invite = await verifyValue(secret(), (await cookies()).get(GATE_COOKIE)?.value);
  return invite && (await inviteUsable(invite)) ? invite : null;
}

/** True for the owner's sign-in (ADMIN_USER + ADMIN_PASSWORD from the environment). */
export async function isAdminLogin(name: string, password: string): Promise<boolean> {
  const user = (process.env.ADMIN_USER ?? "").trim().toLowerCase();
  const expected = process.env.ADMIN_PASSWORD ?? "";
  if (!user || expected.length < 12 || name !== user) return false;
  // Compare hashes so the check takes the same time whatever was typed.
  const [a, b] = await Promise.all([scrypt(password, "admin-login", 32), scrypt(expected, "admin-login", 32)]);
  return timingSafeEqual(a, b);
}

/** Create a local account with the invite just entered, and sign in. Returns an error message or null. */
export async function createLocalAccount(name: string, password: string): Promise<string | null> {
  const invite = await enteredInvite();
  if (!invite) return "Enter your invite first.";
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)).toString("hex");
  // One at a time per username, and the invite's place is taken before the account exists, so two signups can't share the last use.
  const failed = await withLock(`signup:${name}`, async () => {
    if (await dbGet(`user:${name}`)) return "That username is taken.";
    if (!(await useInvite(invite, name))) return "That invite has just been used up.";
    await dbSet(`user:${name}`, { name, createdAt: Date.now(), invite, salt, hash } satisfies UserRecord);
    return null;
  });
  if (failed) return failed;
  await indexUser(name);
  (await cookies()).delete(GATE_COOKIE);
  await startSession(name);
  return null;
}

/** Sign in to a local account. */
export async function signInLocal(name: string, password: string): Promise<boolean> {
  const user = await dbGet<UserRecord>(`user:${name}`);
  // Hash anyway when the user doesn't exist, so timing doesn't reveal it.
  const hash = await scrypt(password, user?.salt ?? "0".repeat(32), 64);
  const ok = !!user?.hash && timingSafeEqual(hash, Buffer.from(user.hash, "hex"));
  if (ok) await startSession(name);
  return ok;
}

/**
 * Forgot password: the account's name plus the password of the invite it was made with (the one the owner
 * generated on /admin) proves who it is, and sets a new password and signs in. Other devices are signed out.
 * Returns false for any mismatch, so nothing says which part was wrong. AniList-only accounts have no password to reset.
 */
export async function resetWithInvite(name: string, invitePassword: string, newPassword: string): Promise<boolean> {
  const user = await dbGet<UserRecord>(`user:${name}`);
  // Work the same whether or not the account exists, so timing doesn't reveal it.
  const ok = await invitePasswordOk(user?.invite ?? "-", invitePassword);
  if (!user?.hash || !user.invite || !ok) return false;
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(newPassword, salt, 64)).toString("hex");
  await dbSet(`user:${name}`, { ...user, salt, hash, sv: (user.sv ?? 0) + 1 } satisfies UserRecord);
  await forgetUser(name);
  await startSession(name);
  return true;
}

/** AniList is rate-limiting or briefly down: worth trying again shortly. */
export class AniListBusy extends Error {
  constructor(message: string, readonly upstream: number) {
    super(message);
  }
}

/** Who an AniList access token belongs to (asked of AniList itself, so it can't be faked). */
export async function viewerFromToken(token: string): Promise<AniListViewer | null> {
  const { url, headers } = anilistEndpoint();
  const t0 = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "Mayoi/1.0 (+https://mayoi.co)",
      ...headers,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query: "query { Viewer { id name avatar { large } } }" }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch((e) => {
    console.error("[anilist] fetch failed:", String(e));
    return null;
  });
  if (!res) throw new AniListBusy("AniList couldn't be reached. Try again in a minute.", 0);

  const text = await res.text();
  if (!res.ok) console.error("[anilist] status", res.status, text.slice(0, 300));
  // A 429/5xx means AniList never even looked at the token, so don't blame it.
  if (res.status === 429 || res.status >= 500 || res.status === 503) {
    throw new AniListBusy("AniList is busy right now. Try again in a minute.", res.status);
  }

  let json: { data?: { Viewer?: { id: number; name: string; avatar: { large: string | null } } } } | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    console.error("[anilist] not JSON:", text.slice(0, 200));
  }
  const v = json?.data?.Viewer;
  if (!v) console.error("[anilist] no viewer", res.status, Date.now() - t0, "ms");
  return v ? { id: v.id, name: v.name, avatar: v.avatar.large } : null;
}

export async function userInfo(name: string): Promise<{ createdAt: number | null; display: string | null; avatar: string | null }> {
  if (name === ADMIN_ACCOUNT) return { createdAt: null, display: "Admin", avatar: null };
  const u = await dbGet<UserRecord>(`user:${name}`);
  return { createdAt: u?.createdAt ?? null, display: u?.display ?? null, avatar: u?.avatar ?? null };
}

/**
 * Sign in with AniList. Uses the account already linked to this AniList user;
 * otherwise links the account that's signed in now (older username accounts);
 * otherwise creates one, which needs an invite entered in the last hour.
 */
export async function signInWithAniList(viewer: AniListViewer): Promise<{ account: string } | { error: string }> {
  const t0 = Date.now();
  const step = (label: string) => console.log(`[auth] ${label} +${Date.now() - t0}ms`);
  const jar = await cookies();
  const linkKey = `anilist:${viewer.id}`;
  let account = await dbGet<string>(linkKey);
  step("link lookup");

  if (!account) {
    const current = await currentUser();
    step(`currentUser ${current}`);
    if (current && current !== ADMIN_ACCOUNT) {
      account = current;
    } else {
      const invite = await enteredInvite();
      step(`enteredInvite ${invite}`);
      if (!invite) {
        return { error: "This AniList account isn't on Mayoi yet. Enter an invite first." };
      }
      account = `al${viewer.id}`;
      if (!(await useInvite(invite, account))) return { error: "That invite has just been used up." };
      step("use invite");
      await dbSet(`user:${account}`, { name: account, createdAt: Date.now(), invite } satisfies UserRecord);
      step("save user");
      await indexUser(account);
      step("index user");
      jar.delete(GATE_COOKIE);
    }
    await dbSet(linkKey, account);
    step("save link");
  }

  const user = (await dbGet<UserRecord>(`user:${account}`)) ?? { name: account, createdAt: Date.now() };
  step("read user");
  await dbSet(`user:${account}`, { ...user, anilistId: viewer.id, display: viewer.name, avatar: viewer.avatar } satisfies UserRecord);
  step("update user");
  await startSession(account);
  step("session");
  return { account };
}

export async function startSession(name: string) {
  const sv = name === ADMIN_ACCOUNT ? 0 : ((await dbGet<UserRecord>(`user:${name}`))?.sv ?? 0);
  (await cookies()).set(
    SESSION_COOKIE,
    await signValue(secret(), sv ? `${name}|${sv}` : name, SESSION_MAX_AGE),
    sessionCookieOptions(process.env.NODE_ENV === "production"),
  );
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** The login cookie's account name and the sign-out number it was made under (cookies from before there was one count as 0). */
async function sessionParts(): Promise<{ name: string; sv: number } | null> {
  if (!process.env.AUTH_SECRET) return null;
  const v = await verifyValue(secret(), (await cookies()).get(SESSION_COOKIE)?.value);
  if (!v) return null;
  const [name, sv] = v.split("|");
  return { name, sv: Number(sv) || 0 };
}

// The accounts were lost with the old Upstash database (December 2026). Until this date a login cookie that
// is still validly signed gets its account back as an empty record instead of being signed out, so the
// people who were signed in stay signed in and their browsers push their libraries up again.
// shortcut: these accounts have no password (signing in elsewhere needs a new invite); remove after the date.
const RESTORE_UNTIL = Date.parse("2027-01-31");

/** The account behind a login cookie, or null when it is signed out (deleted, or signed out everywhere). */
async function liveUser(s: { name: string; sv: number }): Promise<UserRecord | null> {
  const user = await dbGet<UserRecord>(`user:${s.name}`);
  if (user) return (user.sv ?? 0) === s.sv ? user : null;
  if (Date.now() > RESTORE_UNTIL || !validName(s.name) && !/^al\d+$/.test(s.name)) return null;
  if (await dbGet(`deleted:${s.name}`)) return null;
  const restored: UserRecord = { name: s.name, createdAt: Date.now(), ...(s.sv ? { sv: s.sv } : {}) };
  await dbSet(`user:${s.name}`, restored);
  await indexUser(s.name);
  return restored;
}

/** The signed-in account name, or null. An account the owner deleted counts as signed out. */
export async function currentUser(): Promise<string | null> {
  const s = await sessionParts();
  if (!s) return null;
  if (s.name === ADMIN_ACCOUNT) return s.name;
  return (await liveUser(s)) ? s.name : null;
}

/** True if this browser is signed in to an account that has since been deleted. */
export async function sessionRemoved(): Promise<boolean> {
  const s = await sessionParts();
  if (!s || s.name === ADMIN_ACCOUNT) return false;
  return !(await liveUser(s));
}

export type AccountSummary = {
  name: string;
  kind: "local" | "anilist";
  /** AniList name for AniList accounts. */
  display: string | null;
  invite: string | null;
  createdAt: number | null;
};

/** Every account: the ones recorded at sign-up plus any listed on an invite. */
export async function listAccounts(): Promise<AccountSummary[]> {
  const names = new Set((await dbGet<string[]>(USERS_INDEX)) ?? []);
  for (const i of await listInvites()) for (const u of i.usedBy) names.add(u);
  const users = await Promise.all([...names].map((n) => dbGet<UserRecord>(`user:${n}`)));
  return users
    .filter((u): u is UserRecord => !!u)
    .map((u) => ({
      name: u.name,
      kind: u.hash ? ("local" as const) : ("anilist" as const),
      display: u.display ?? null,
      invite: u.invite ?? null,
      createdAt: u.createdAt ?? null,
    }))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

/** Delete an account and its synced library. Its logins stop working on their next request. */
export async function deleteAccount(name: string): Promise<boolean> {
  const user = await dbGet<UserRecord>(`user:${name}`);
  if (!user) return false;
  await dbDel(`user:${name}`);
  await dbSet(`deleted:${name}`, 1);
  await dbDel(`library:${name}`);
  await forgetUser(name);
  if (user.anilistId) await dbDel(`anilist:${user.anilistId}`);
  await withLock(USERS_INDEX, async () => dbSet(USERS_INDEX, ((await dbGet<string[]>(USERS_INDEX)) ?? []).filter((n) => n !== name)));
  return true;
}

/** Give a local account a new random password. Returns it (shown to the owner once), or null. */
export async function resetPassword(name: string): Promise<string | null> {
  const user = await dbGet<UserRecord>(`user:${name}`);
  if (!user?.hash) return null;
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const part = () => Array.from(randomBytes(4), (b) => chars[b % chars.length]).join("");
  const password = `${part()}-${part()}-${part()}`;
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)).toString("hex");
  await dbSet(`user:${name}`, { ...user, salt, hash, sv: (user.sv ?? 0) + 1 } satisfies UserRecord);
  await forgetUser(name);
  return password;
}
