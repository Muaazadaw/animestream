import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { forgetDevices, readSubscription, saveDevice, sendPush, siteKeys } from "@/lib/push";

// Phone notifications for the signed-in account's devices (see lib/push.ts).
// GET    /api/push → { key }, the site's public key a browser needs to sign up.
// POST   /api/push { endpoint, keys, hello? } → send to this device from now on; `hello` sends a first notification
//        and only keeps the device if that worked.
// DELETE /api/push { endpoint } → stop.

export const dynamic = "force-dynamic";

const signedOut = () => NextResponse.json({ error: "Not signed in" }, { status: 401 });

export async function GET() {
  if (!(await currentUser())) return signedOut();
  return NextResponse.json({ key: (await siteKeys()).publicKey });
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return signedOut();
  const body = (await req.json().catch(() => null)) as { hello?: boolean } | null;
  const sub = readSubscription(body);
  if (!sub) return NextResponse.json({ error: "This browser's notifications aren't supported." }, { status: 400 });
  if (body?.hello) {
    const hello = { title: "Notifications are on", body: "New episodes and chapters will show up here.", url: "/", tag: "hello" };
    const status = await sendPush(sub, hello, await siteKeys());
    if (status < 200 || status > 299) return NextResponse.json({ error: "Your browser's notification service refused. Try again in a minute." }, { status: 502 });
  }
  await saveDevice(user, sub);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await currentUser();
  if (!user) return signedOut();
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof body?.endpoint !== "string") return NextResponse.json({ error: "Bad body" }, { status: 400 });
  await forgetDevices([body.endpoint], user);
  return NextResponse.json({ ok: true });
}
