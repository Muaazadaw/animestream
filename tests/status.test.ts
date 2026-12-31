import assert from "node:assert/strict";
import { test } from "node:test";
import { freshState, judge, lasted, proxyDone, whyDown, type Check } from "../lib/status-rules.ts";

const MIN = 60_000;
const T = Date.UTC(2026, 11, 31, 17, 0);
const say = (why: string | null, name = "MangaPill"): Check => ({ name, why });

test("a refusal counts as down, except where the site is always refused", () => {
  assert.equal(whyDown(200), null);
  assert.equal(whyDown(404), null);
  assert.equal(whyDown(null), "No answer");
  assert.match(whyDown(401)!, /human check/);
  assert.match(whyDown(403)!, /403/);
  assert.equal(whyDown(403, true), null);
  assert.match(whyDown(502, true)!, /502/);
});

test("a blip is kept but not sent; a second miss is sent once, and so is its return", () => {
  const first = judge(freshState(), [say("No answer")], null, T);
  assert.deepEqual(first.alerts, []);
  const blip = judge(first.state, [say(null)], null, T + 15 * MIN);
  assert.deepEqual(blip.alerts, []);
  assert.deepEqual(blip.state.recent, [{ name: "MangaPill", why: "No answer", from: T, to: T + 15 * MIN }]);

  const second = judge(first.state, [say("No answer")], null, T + 15 * MIN);
  assert.deepEqual(second.alerts.map((a) => [a.title, a.body]), [["MangaPill is down", "No answer"]]);
  const third = judge(second.state, [say("No answer")], null, T + 30 * MIN);
  assert.deepEqual(third.alerts, []);
  assert.equal(third.state.down.MangaPill.since, T);
  const back = judge(third.state, [say(null)], null, T + 45 * MIN);
  assert.deepEqual(back.alerts.map((a) => [a.title, a.body]), [["MangaPill is back", "Down for 45 min"]]);
  assert.deepEqual(back.state.down, {});
});

test("several at once are one alert that names each with its reason", () => {
  const checks = [say("No answer", "A"), say("Blocks this site (error 403)", "B")];
  const { alerts } = judge(judge(freshState(), checks, null, T).state, checks, null, T + 15 * MIN);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, "2 services are down");
  assert.equal(alerts[0].body, "A: No answer\nB: Blocks this site (error 403)");
});

test("the paid proxy: done once a day, running out once, empty", () => {
  assert.equal(proxyDone({ used: 24.9, limit: 30, total: null }), false);
  assert.equal(proxyDone({ used: 25, limit: 30, total: null }), true);
  const done = judge(freshState(), [], { used: 26.81, limit: 30, total: 612.5 }, T);
  assert.deepEqual(done.alerts.map((a) => a.title), ["The paid proxy is done for today"]);
  assert.match(done.alerts[0].body, /612\.5 MB left in total/);
  assert.deepEqual(judge(done.state, [], { used: 29, limit: 30, total: 610 }, T + 15 * MIN).alerts, []);
  // The next day starts again, and unknown totals don't make "running out" come twice.
  const low = judge(done.state, [], { used: 1, limit: 30, total: 99 }, T + 24 * 60 * MIN);
  assert.deepEqual(low.alerts.map((a) => a.title), ["Proxy data is running out"]);
  const gap = judge(low.state, [], { used: 1, limit: 30, total: null }, T + 25 * 60 * MIN);
  assert.deepEqual(judge(gap.state, [], { used: 1, limit: 30, total: 98 }, T + 26 * 60 * MIN).alerts, []);
  assert.deepEqual(judge(low.state, [], { used: 1, limit: 30, total: 0 }, T + 27 * 60 * MIN).alerts.map((a) => a.title), ["The paid proxy is empty"]);
});

test("while nobody is chosen to be told, nothing is used up", () => {
  const proxy = { used: 27, limit: 30, total: 50 };
  const one = judge(freshState(), [say("No answer")], proxy, T, false);
  const two = judge(one.state, [say("No answer")], proxy, T + 15 * MIN, false);
  assert.deepEqual([one.alerts, two.alerts], [[], []]);
  const chosen = judge(two.state, [say("No answer")], proxy, T + 30 * MIN);
  assert.deepEqual(chosen.alerts.map((a) => a.title), ["MangaPill is down", "The paid proxy is done for today", "Proxy data is running out"]);
  // Something nobody heard was down doesn't announce that it's back.
  assert.deepEqual(judge(two.state, [say(null)], null, T + 30 * MIN).alerts, []);
});

test("how long it was down reads like a person would say it", () => {
  assert.deepEqual([20_000, 45 * MIN, 180 * MIN, 72 * 60 * MIN].map(lasted), ["1 min", "45 min", "3 h", "3 days"]);
});
