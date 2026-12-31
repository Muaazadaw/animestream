"use client";

import { useCallback, useEffect, useState } from "react";
import { LogoMark } from "@/components/Logo";
import type { AccountSummary } from "@/lib/auth";
import type { InviteSummary } from "@/lib/invites";

const KEY = "as:admin-pass";

/** The owner's invite page. Protected by ADMIN_PASSWORD (a Cloudflare Worker secret). */
export default function AdminPage() {
  const [pass, setPass] = useState("");
  const [authed, setAuthed] = useState(false);
  const [invites, setInvites] = useState<(InviteSummary & { password?: string })[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [alerts, setAlerts] = useState("");
  const [proxyLeft, setProxyLeft] = useState("");
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [reset, setReset] = useState<{ name: string; password: string } | null>(null);
  const [note, setNote] = useState("");
  const [maxUses, setMaxUses] = useState(1);
  const [created, setCreated] = useState<{ user: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const call = useCallback(
    async (method: string, body?: unknown, password = pass) => {
      const r = await fetch("/api/admin", {
        method,
        headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error ?? "Request failed");
      return d;
    },
    [pass],
  );

  const load = useCallback(
    async (password = pass) => {
      const d = (await call("GET", undefined, password)) as { invites: InviteSummary[]; accounts: AccountSummary[]; alerts: string | null; proxyLeft: number | null };
      setInvites(d.invites);
      setAccounts(d.accounts ?? []);
      setAlerts(d.alerts ?? "");
      setProxyLeft(d.proxyLeft === null ? "" : String(Math.round(d.proxyLeft)));
      setAuthed(true);
      try {
        sessionStorage.setItem(KEY, password);
      } catch {}
    },
    [call, pass],
  );

  // Stay unlocked for this browser tab.
  useEffect(() => {
    let saved = "";
    try {
      saved = sessionStorage.getItem(KEY) ?? "";
    } catch {}
    if (saved) {
      setPass(saved);
      load(saved).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = (await call("POST", { note, maxUses })) as { invite: InviteSummary; password: string };
      setCreated({ user: d.invite.user, password: d.password });
      setNote("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  async function revoke(user: string) {
    if (!confirm(`Revoke ${user}? Accounts already made with it keep working.`)) return;
    await call("DELETE", { user }).catch((err: Error) => setError(err.message));
    await load().catch(() => {});
  }

  async function removeAccount(name: string) {
    if (!confirm(`Delete the account "${name}"? Their list and history on Mayoi are deleted and they're signed out everywhere. This can't be undone.`)) return;
    setError(null);
    await call("POST", { action: "delete-account", name }).catch((err: Error) => setError(err.message));
    await load().catch(() => {});
  }

  async function resetAccount(name: string) {
    if (!confirm(`Give "${name}" a new password? Their old one stops working.`)) return;
    setError(null);
    try {
      const d = (await call("POST", { action: "reset-password", name })) as { password: string };
      setReset({ name, password: d.password });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function sendAlertsTo(name: string) {
    setError(null);
    try {
      const { sent } = (await call("POST", { action: "alerts", name })) as { sent: number };
      setAlerts(name);
      setStatusNote(!name ? "Alerts are off." : sent ? `Alerts go to ${name}. A test went to ${sent} ${sent === 1 ? "device" : "devices"}.` : `${name} has no device with notifications on yet. Turn them on in Settings, signed in as ${name}.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveProxy(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await call("POST", { action: "proxy-left", mb: proxyLeft.trim() ? Number(proxyLeft) : null });
      setStatusNote("Saved. The status page counts down from here.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function openAsAdmin() {
    setError(null);
    try {
      await call("POST", { action: "login" });
      window.location.href = "/";
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!authed) {
    return (
      <div className="gate">
        <form className="gate__card" onSubmit={unlock}>
          <LogoMark size={56} tile={false} />
          <h1>Invites</h1>
          <p className="gate__sub">Owner only</p>
          <div className="gate__form">
            <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Admin password" aria-label="Admin password" autoComplete="current-password" autoFocus required />
            <button className="gate__submit">Unlock</button>
          </div>
          {error ? <p className="form__error gate__error" role="alert">{error}</p> : null}
        </form>
      </div>
    );
  }

  return (
    <div className="admin">
      <header className="admin__head">
        <LogoMark size={36} tile={false} />
        <h1>Mayoi admin</h1>
        <button className="sbtn sbtn--primary" onClick={openAsAdmin}>
          Open site as admin
        </button>
        <button
          className="sbtn"
          onClick={() => {
            try {
              sessionStorage.removeItem(KEY);
            } catch {}
            setAuthed(false);
            setPass("");
          }}
        >
          Lock
        </button>
      </header>

      <form className="admin__create" onSubmit={create}>
        <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Who is it for? (optional note)" maxLength={80} />
        <label>
          Uses
          <input type="number" min={1} max={100} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value) || 1)} />
        </label>
        <button className="sbtn sbtn--primary" disabled={busy}>
          {busy ? "Creating…" : "Create invite"}
        </button>
      </form>

      {created ? (
        <div className="admin__new">
          <strong>New invite, also listed below</strong>
          <div className="admin__creds">
            <span>
              Username <code>{created.user}</code>
            </span>
            <span>
              Password <code>{created.password}</code>
            </span>
            <button
              className="sbtn"
              onClick={() =>
                navigator.clipboard?.writeText(`Mayoi invite\nSite: ${location.origin}\nUsername: ${created.user}\nPassword: ${created.password}`)
              }
            >
              Copy
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="form__error" role="alert">{error}</p> : null}

      <table className="admin__table">
        <thead>
          <tr>
            <th>Invite</th>
            <th>Password</th>
            <th>Note</th>
            <th>Used</th>
            <th>Accounts</th>
            <th>Created</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {invites.length === 0 ? (
            <tr>
              <td colSpan={7} className="muted">
                No invites yet.
              </td>
            </tr>
          ) : null}
          {invites.map((i) => (
            <tr key={i.user} className={i.revoked ? "is-revoked" : ""}>
              <td data-label="Invite">
                <code>{i.user}</code>
              </td>
              <td data-label="Password">{i.password ? <code>{i.password}</code> : <span className="muted" title="Made before passwords were kept">—</span>}</td>
              <td data-label="Note">{i.note || "—"}</td>
              <td data-label="Used">
                <span className={`admin__pill ${i.revoked ? "is-revoked" : i.usedBy.length < i.maxUses ? "is-open" : ""}`}>
                  {i.revoked ? "Revoked" : `${i.usedBy.length} / ${i.maxUses}`}
                </span>
              </td>
              <td data-label="Accounts">{i.usedBy.join(", ") || "—"}</td>
              <td data-label="Created">{new Date(i.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
              <td>
                {!i.revoked && i.usedBy.length < i.maxUses ? (
                  <div className="admin__actions">
                    {i.password ? (
                      <button
                        className="sbtn"
                        onClick={() => navigator.clipboard?.writeText(`Mayoi invite
Site: ${location.origin}
Username: ${i.user}
Password: ${i.password}`)}
                      >
                        Copy
                      </button>
                    ) : null}
                    <button className="sbtn sbtn--danger" onClick={() => revoke(i.user)}>
                      Revoke
                    </button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="admin__h2">Status</h2>
      <form className="admin__create" onSubmit={saveProxy}>
        <label>
          Alerts go to
          <select value={alerts} onChange={(e) => sendAlertsTo(e.target.value)}>
            <option value="">Nobody</option>
            {/* What "Open site as admin" signs in as (ADMIN_ACCOUNT in lib/auth.ts). It isn't in the list of accounts. */}
            <option value="admin">Admin</option>
            {accounts.map((a) => (
              <option key={a.name} value={a.name}>
                {a.display ?? a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Proxy data left, in MB
          <input inputMode="decimal" value={proxyLeft} onChange={(e) => setProxyLeft(e.target.value)} placeholder="1024" />
        </label>
        <button className="sbtn">Save</button>
        {statusNote ? <p className="muted" role="status">{statusNote}</p> : null}
      </form>

      <h2 className="admin__h2">Accounts</h2>
      {reset ? (
        <div className="admin__new">
          <strong>New password for {reset.name}. Copy it now: it won&apos;t be shown again.</strong>
          <div className="admin__creds">
            <span>
              Password <code>{reset.password}</code>
            </span>
            <button className="sbtn" onClick={() => navigator.clipboard?.writeText(reset.password)}>
              Copy
            </button>
            <button className="sbtn" onClick={() => setReset(null)}>
              Done
            </button>
          </div>
        </div>
      ) : null}
      <table className="admin__table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Sign-in</th>
            <th>Invite</th>
            <th>Created</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {accounts.length === 0 ? (
            <tr>
              <td colSpan={5} className="muted">
                No accounts yet.
              </td>
            </tr>
          ) : null}
          {accounts.map((a) => (
            <tr key={a.name}>
              <td data-label="Account">
                <strong>{a.display ?? a.name}</strong>
                {a.display ? <span className="muted"> · {a.name}</span> : null}
              </td>
              <td data-label="Sign-in">{a.kind === "local" ? "Username + password" : "AniList"}</td>
              <td data-label="Invite">{a.invite ? <code>{a.invite}</code> : "—"}</td>
              <td data-label="Created">{a.createdAt ? new Date(a.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</td>
              <td>
                <div className="admin__actions">
                {a.kind === "local" ? (
                  <button className="sbtn" onClick={() => resetAccount(a.name)}>
                    Reset password
                  </button>
                ) : null}
                <button className="sbtn sbtn--danger" onClick={() => removeAccount(a.name)}>
                  Delete
                </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
