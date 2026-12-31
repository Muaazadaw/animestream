import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { ADMIN_ACCOUNT, deleteAccount, listAccounts, resetPassword, startSession } from "@/lib/auth";
import { createInvite, listInvites, revokeInvite } from "@/lib/invites";
import { lockedOut, overLimit, tooMany } from "@/lib/rate-limit";
import { alertsFor, proxyNow, setAlertsFor, setProxyLeft, tell } from "@/lib/status";

// Invites and accounts, for the site owner. Every request needs the
// x-admin-password header to match ADMIN_PASSWORD (a Cloudflare Worker secret).
//
// GET                                         → { invites, accounts, alerts, proxyLeft }
// POST   { note?, maxUses? }                  → { invite, password }
// POST   { action: "login" }                  → signs this browser in as the admin account
// POST   { action: "reset-password", name }   → { password }   (shown once)
// POST   { action: "delete-account", name }   → deletes the account and its library
// POST   { action: "alerts", name }            → that account's devices are told when something stops working ("" for none) → { sent }
// POST   { action: "proxy-left", mb }          → what the proxy company says is left, in MB
// DELETE { user }                             → revokes that invite

function authorized(req: Request): boolean {
  const expected = process.env.ADMIN_PASSWORD ?? "";
  const given = req.headers.get("x-admin-password") ?? "";
  if (expected.length < 12) return false; // refuse to run with a missing or weak admin password
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Null when the admin password is right; otherwise the refusal. Ten wrong passwords in 15 minutes lock that address out for the rest of the window. */
async function guard(req: Request): Promise<Response | null> {
  if (await lockedOut(req, "admin-fail", 10)) return tooMany(900);
  if (authorized(req)) return null;
  if (await overLimit(req, "admin-fail", 10, 900)) return tooMany(900);
  return denied();
}

function denied() {
  return NextResponse.json(
    { error: process.env.ADMIN_PASSWORD ? "Wrong admin password." : "ADMIN_PASSWORD isn't set on the server." },
    { status: 401 },
  );
}

export async function GET(req: Request) {
  const refused = await guard(req);
  if (refused) return refused;
  const [invites, accounts, alerts, proxy] = await Promise.all([listInvites(), listAccounts(), alertsFor(), proxyNow()]);
  return NextResponse.json({ invites, accounts, alerts, proxyLeft: proxy && proxy !== "unknown" ? proxy.total : null });
}

export async function POST(req: Request) {
  const refused = await guard(req);
  if (refused) return refused;
  const body = (await req.json().catch(() => ({}))) as { action?: string; name?: string; note?: string; maxUses?: number; mb?: number };

  if (body.action === "login") {
    if (!process.env.AUTH_SECRET) return NextResponse.json({ error: "AUTH_SECRET isn't set on the server." }, { status: 500 });
    await startSession(ADMIN_ACCOUNT);
    return NextResponse.json({ user: ADMIN_ACCOUNT });
  }
  if (body.action === "reset-password") {
    const password = body.name ? await resetPassword(body.name) : null;
    if (!password) return NextResponse.json({ error: "Only username accounts have a password to reset." }, { status: 400 });
    return NextResponse.json({ password });
  }
  if (body.action === "delete-account") {
    if (!body.name || !(await deleteAccount(body.name))) return NextResponse.json({ error: "No such account." }, { status: 404 });
    return NextResponse.json({ ok: true });
  }
  if (body.action === "alerts") {
    const name = body.name ?? "";
    if (name && name !== ADMIN_ACCOUNT && !(await listAccounts()).some((a) => a.name === name)) return NextResponse.json({ error: "No such account." }, { status: 404 });
    await setAlertsFor(name);
    // A first one, to see that they arrive.
    const sent = name ? await tell(name, [{ title: "Status alerts are on", body: "You'll be told here when something stops working, and why.", tag: "status-on" }]) : 0;
    return NextResponse.json({ ok: true, sent });
  }
  if (body.action === "proxy-left") {
    if (typeof body.mb !== "number" || !(body.mb >= 0 && body.mb <= 1e6)) return NextResponse.json({ error: "Enter how many MB are left." }, { status: 400 });
    await setProxyLeft(body.mb);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json(await createInvite(body.note ?? "", Number(body.maxUses) || 1));
}

export async function DELETE(req: Request) {
  const refused = await guard(req);
  if (refused) return refused;
  const body = (await req.json().catch(() => ({}))) as { user?: string };
  if (!body.user) return NextResponse.json({ error: "Which invite?" }, { status: 400 });
  await revokeInvite(body.user);
  return NextResponse.json({ ok: true });
}
