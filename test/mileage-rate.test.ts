import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  askRateService,
  openMileageRate,
  type MileageRate,
  type Rate,
} from "../src/mileage-rate.ts";

const JULY: Rate = { cents: 76, from: "2026-07-01", through: "2026-12-31" };
const NEXT_YEAR: Rate = { cents: 78, from: "2027-01-01", through: "2027-12-31" };

type Asked = { dates: string[] };

async function withRate(
  answers: (Rate | Error)[],
  run: (rate: MileageRate, asked: Asked, dir: string) => Promise<void>,
) {
  const dir = await mkdtemp(join(tmpdir(), "nanny-rate-"));
  const asked: Asked = { dates: [] };
  const askRate = async (date: string) => {
    asked.dates.push(date);
    const answer = answers.shift();
    if (!answer || answer instanceof Error) {
      throw answer ?? new Error("no answer");
    }
    return answer;
  };
  try {
    await run(openMileageRate(dir, askRate), asked, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("with nothing saved, the rate is expired and has no value", async () => {
  await withRate([], async (rate) => {
    assert.deepEqual(await rate.status("2026-11-28"), { rate: null, state: "expired" });
  });
});

test("a saved rate is current through its last day, and expired the day after", async () => {
  await withRate([], async (rate) => {
    await rate.setByHand(JULY, "2026-11-28");
    assert.deepEqual(await rate.status("2026-12-31"), { rate: JULY, state: "current" });
    assert.deepEqual(await rate.status("2027-01-01"), { rate: JULY, state: "expired" });
  });
});

test("checking the status never asks the service", async () => {
  await withRate([], async (rate, asked) => {
    await rate.status("2027-01-04");
    assert.deepEqual(asked.dates, []);
  });
});

test("refreshing saves the service's rate for today", async () => {
  await withRate([NEXT_YEAR], async (rate, asked) => {
    await rate.setByHand(JULY, "2026-11-28");
    assert.deepEqual(await rate.refresh("2027-01-04"), { rate: NEXT_YEAR, state: "current" });
    assert.deepEqual(await rate.status("2027-01-05"), { rate: NEXT_YEAR, state: "current" });
    assert.deepEqual(asked.dates, ["2027-01-04"]);
  });
});

test("a failed refresh marks the integration broken and keeps the last rate", async () => {
  await withRate([new Error("down")], async (rate) => {
    await rate.setByHand(JULY, "2026-11-28");
    assert.deepEqual(await rate.refresh("2027-01-04"), { rate: JULY, state: "broken" });
  });
});

test("a refresh that returns a rate not covering today also marks it broken", async () => {
  await withRate([JULY], async (rate) => {
    assert.deepEqual(await rate.refresh("2027-01-04"), { rate: null, state: "broken" });
  });
});

test("broken stays broken across reopening, even inside a rate's dates", async () => {
  await withRate([new Error("down")], async (rate, _asked, dir) => {
    await rate.setByHand(JULY, "2026-11-28");
    await rate.refresh("2026-11-28");
    const reopened = openMileageRate(dir, async () => JULY);
    assert.deepEqual(await reopened.status("2026-11-28"), { rate: JULY, state: "broken" });
  });
});

test("setting a rate by hand clears broken", async () => {
  await withRate([new Error("down")], async (rate) => {
    await rate.refresh("2027-01-04");
    assert.deepEqual(await rate.setByHand(NEXT_YEAR, "2027-01-04"), {
      rate: NEXT_YEAR,
      state: "current",
    });
  });
});

test("setting something that isn't a rate by hand is refused", async () => {
  await withRate([], async (rate) => {
    const bad = [null, { cents: "76" }, { cents: 76, from: "2027-01-01" }, { ...JULY, cents: -1 }];
    for (const value of bad) {
      assert.ok("error" in (await rate.setByHand(value, "2026-11-28")), JSON.stringify(value));
    }
  });
});

test("a rate file saved before the broken flag existed still reads", async () => {
  await withRate([], async (rate, _asked, dir) => {
    await writeFile(join(dir, "mileage-rate.json"), JSON.stringify(JULY));
    assert.deepEqual(await rate.status("2026-11-28"), { rate: JULY, state: "current" });
  });
});

test("the service's answer is read into a business rate with its dates", async () => {
  const answer = {
    result: {
      structuredContent: {
        periods: [{ start: "2026-07-01", end: "2026-12-31", business: 76, medical: 23.5 }],
      },
    },
  };
  let question: unknown;
  const rate = await askRateService("2026-11-28", async (_url, body) => {
    question = body;
    return answer;
  });
  assert.deepEqual(rate, JULY);
  assert.deepEqual((question as { params: unknown }).params, {
    name: "get_mileage_rate",
    arguments: { date: "2026-11-28" },
  });
});

test("an answer without exactly one business rate is an error", async () => {
  const twoPeriods = { result: { structuredContent: { periods: [{}, {}] } } };
  await assert.rejects(askRateService("2026-11-28", async () => twoPeriods));
  await assert.rejects(askRateService("2026-11-28", async () => ({ error: "nope" })));
});
