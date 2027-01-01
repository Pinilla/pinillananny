import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPto, type Pto } from "../src/pto.ts";

const WEEK = "2027-03-01";
const LATER_WEEK = "2027-03-15";
const BETWEEN = new Date("2027-03-10T12:00:00Z");

async function withPto(run: (pto: Pto, dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "nanny-pto-"));
  try {
    await run(await openPto(dir), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("with nothing saved, the balance and the week's hours are 0", async () => {
  await withPto(async (pto) => {
    assert.deepEqual(pto.status(WEEK), { balance: 0, hours: 0 });
  });
});

test("hours used in a week come off the balance", async () => {
  await withPto(async (pto) => {
    await pto.setBalance(40, BETWEEN);
    assert.deepEqual(await pto.useInWeek(WEEK, 8), { balance: 32, hours: 8 });
  });
});

test("changing a week's hours replaces them", async () => {
  await withPto(async (pto) => {
    await pto.setBalance(40, BETWEEN);
    await pto.useInWeek(WEEK, 8);
    assert.deepEqual(await pto.useInWeek(WEEK, 16), { balance: 24, hours: 16 });
  });
});

test("setting a week to 0 gives the hours back and removes it from the history", async () => {
  await withPto(async (pto) => {
    await pto.useInWeek(WEEK, 8);
    assert.deepEqual(await pto.useInWeek(WEEK, 0), { balance: 0, hours: 0 });
    assert.deepEqual(pto.history(), []);
  });
});

test("the balance can go below 0", async () => {
  await withPto(async (pto) => {
    await pto.setBalance(4, BETWEEN);
    assert.equal((await pto.useInWeek(WEEK, 8)).balance, -4);
  });
});

test("setting the balance makes it that number whatever was used before", async () => {
  await withPto(async (pto) => {
    await pto.useInWeek(WEEK, 8);
    assert.equal(await pto.setBalance(80, BETWEEN), 80);
  });
});

test("fractions of an hour add up without rounding errors", async () => {
  await withPto(async (pto) => {
    await pto.setBalance(0.3, BETWEEN);
    await pto.useInWeek(WEEK, 0.1);
    assert.equal((await pto.useInWeek(LATER_WEEK, 0.2)).balance, 0);
  });
});

test("the history lists weeks used and balance changes, newest first", async () => {
  await withPto(async (pto) => {
    await pto.useInWeek(WEEK, 8);
    await pto.setBalance(40, BETWEEN);
    await pto.useInWeek(LATER_WEEK, 16);
    assert.deepEqual(pto.history(), [
      { kind: "used", week: LATER_WEEK, hours: 16 },
      { kind: "balance", at: BETWEEN.toISOString(), from: -8, to: 40 },
      { kind: "used", week: WEEK, hours: 8 },
    ]);
  });
});

test("setting the balance to what it already is adds nothing to the history", async () => {
  await withPto(async (pto) => {
    await pto.setBalance(0, BETWEEN);
    assert.deepEqual(pto.history(), []);
  });
});

test("changes made at the same moment are all kept", async () => {
  await withPto(async (pto) => {
    await Promise.all([
      pto.setBalance(40, BETWEEN),
      pto.useInWeek(WEEK, 8),
      pto.useInWeek(LATER_WEEK, 8),
    ]);
    assert.equal(pto.status(WEEK).balance, 24);
  });
});

test("PTO survives a restart", async () => {
  await withPto(async (pto, dir) => {
    await pto.setBalance(40, BETWEEN);
    await pto.useInWeek(WEEK, 8);
    assert.deepEqual((await openPto(dir)).status(WEEK), { balance: 32, hours: 8 });
  });
});

test("a damaged file stops the start instead of wiping the balance", async () => {
  await withPto(async (_pto, dir) => {
    await writeFile(join(dir, "pto.json"), "{");
    await assert.rejects(openPto(dir));
  });
});
