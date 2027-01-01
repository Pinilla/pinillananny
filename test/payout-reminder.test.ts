import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPayoutReminder, type PayoutReminder } from "../src/payout-reminder.ts";

const SETTINGS = { firstRenewal: "2027-03-22", yearlyHours: "40" };
const FIRST = { date: "2027-03-22", hours: 40 };
const SECOND = { date: "2028-03-22", hours: 40 };

async function withReminder(
  run: (reminder: PayoutReminder, dir: string) => Promise<void>,
  settings = SETTINGS,
) {
  const dir = await mkdtemp(join(tmpdir(), "nanny-payout-"));
  try {
    await run(open(dir, settings), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function open(dir: string, settings = SETTINGS): PayoutReminder {
  const reminder = openPayoutReminder(dir, settings);
  assert.ok(!("error" in reminder));
  return reminder;
}

test("the payout reminder starts three weeks before the renewal", async () => {
  await withReminder(async (reminder) => {
    assert.equal(await reminder.due("2027-02-28"), null);
    assert.deepEqual(await reminder.due("2027-03-01"), FIRST);
  });
});

test("the payout reminder stays after the renewal until it's done", async () => {
  await withReminder(async (reminder) => {
    assert.deepEqual(await reminder.due("2027-03-23"), FIRST);
    assert.deepEqual(await reminder.due("2028-01-15"), FIRST);
  });
});

test("nothing is due for the year before the first renewal", async () => {
  await withReminder(async (reminder) => {
    assert.equal(await reminder.due("2026-03-22"), null);
    assert.equal(await reminder.due("2027-01-01"), null);
  });
});

test("marking the payout done hides the reminder until the next year's notice", async () => {
  await withReminder(async (reminder) => {
    assert.deepEqual(await reminder.markDone("2027-03-10"), FIRST);
    assert.equal(await reminder.due("2027-03-10"), null);
    assert.equal(await reminder.due("2028-02-29"), null);
    assert.deepEqual(await reminder.due("2028-03-01"), SECOND);
  });
});

test("marking the payout done when nothing is due doesn't skip the next one", async () => {
  await withReminder(async (reminder) => {
    assert.equal(await reminder.markDone("2027-01-10"), null);
    assert.deepEqual(await reminder.due("2027-03-01"), FIRST);
  });
});

test("a payout marked done stays done after a restart", async () => {
  await withReminder(async (reminder, dir) => {
    await reminder.markDone("2027-03-10");
    assert.equal(await open(dir).due("2027-03-11"), null);
  });
});

test("a renewal early in January is announced in December", async () => {
  await withReminder(
    async (reminder) => {
      assert.deepEqual(await reminder.due("2027-12-20"), { date: "2028-01-05", hours: 40 });
    },
    { firstRenewal: "2028-01-05", yearlyHours: "40" },
  );
});

test("without the PTO settings, nothing is ever due", async () => {
  await withReminder(
    async (reminder) => {
      assert.equal(await reminder.due("2027-03-22"), null);
    },
    { firstRenewal: "", yearlyHours: "" },
  );
});

test("a renewal date that doesn't exist is refused", () => {
  const reminder = openPayoutReminder("unused", { firstRenewal: "2027-02-30", yearlyHours: "40" });
  assert.match("error" in reminder ? reminder.error : "", /NANNY_PTO_RENEWS/);
});

test("a renewal date without yearly hours is refused", () => {
  const reminder = openPayoutReminder("unused", { firstRenewal: "2027-03-22", yearlyHours: "" });
  assert.match("error" in reminder ? reminder.error : "", /NANNY_PTO_YEARLY_HOURS/);
});
