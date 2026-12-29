import assert from "node:assert/strict";
import { test } from "node:test";
import { pulledShut } from "../components/useSheet.ts";

test("a sheet closes on a flick or a long pull, and stays for anything less", () => {
  assert.equal(pulledShut(40, 600, 0.9), true, "a quick flick down");
  assert.equal(pulledShut(200, 600, 0), true, "a third of the way, then let go");
  assert.equal(pulledShut(60, 600, 0.1), false, "a small slow pull");
  assert.equal(pulledShut(300, 600, -0.6), false, "far down, but on its way back up");
  assert.equal(pulledShut(0, 600, 0), false, "a tap");
  assert.equal(pulledShut(-20, 600, 0.9), false, "pulled up");
});
