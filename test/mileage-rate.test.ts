import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askRateService, openMileageRate, type Rate } from "../src/mileage-rate.ts";

const JULY: Rate = { cents: 76, from: "2026-07-01", through: "2026-12-31" };
const NEXT_YEAR_SAME: Rate = { cents: 76, from: "2027-01-01", through: "2027-12-31" };
const NEXT_YEAR_UP: Rate = { cents: 78, from: "2027-01-01", through: "2027-12-31" };

type Asked = { dates: string[] };

async function withRate(
  answers: (Rate | Error)[],
  run: (
    rate: Awaited<ReturnType<typeof openMileageRate>>,
    asked: Asked,
    dir: string,
  ) => Promise<void>,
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
    await run(await openMileageRate(dir, askRate), asked, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("the first check asks the service and saves the rate", async () => {
  await withRate([JULY], async (rate, asked) => {
    assert.deepEqual(await rate.check("2026-11-28"), { rate: JULY });
    assert.deepEqual(asked.dates, ["2026-11-28"]);
  });
});

test("a saved rate is used without asking until the day after it ends", async () => {
  await withRate([JULY], async (rate, asked) => {
    await rate.check("2026-11-28");
    assert.deepEqual(await rate.check("2026-12-31"), { rate: JULY });
    assert.deepEqual(asked.dates, ["2026-11-28"]);
  });
});

test("after the saved rate ends, the same rate from the service is saved for its new dates", async () => {
  await withRate([JULY, NEXT_YEAR_SAME], async (rate, asked) => {
    await rate.check("2026-11-28");
    assert.deepEqual(await rate.check("2027-01-04"), { rate: NEXT_YEAR_SAME });
    assert.deepEqual(await rate.check("2027-02-01"), { rate: NEXT_YEAR_SAME });
    assert.deepEqual(asked.dates, ["2026-11-28", "2027-01-04"]);
  });
});

test("a different rate from the service is offered, and the saved one stays until it's accepted", async () => {
  await withRate([JULY, NEXT_YEAR_UP, NEXT_YEAR_UP], async (rate) => {
    await rate.check("2026-11-28");
    assert.deepEqual(await rate.check("2027-01-04"), { rate: JULY, newer: NEXT_YEAR_UP });
    assert.deepEqual(await rate.check("2027-01-05"), { rate: JULY, newer: NEXT_YEAR_UP });
    assert.deepEqual(await rate.accept(NEXT_YEAR_UP), { rate: NEXT_YEAR_UP });
    assert.deepEqual(await rate.check("2027-01-06"), { rate: NEXT_YEAR_UP });
  });
});

test("when the service can't be reached, the saved rate is used with a note", async () => {
  await withRate([JULY, new Error("down")], async (rate) => {
    await rate.check("2026-11-28");
    const checked = await rate.check("2027-01-04");
    assert.ok("note" in checked);
    assert.deepEqual(checked.rate, JULY);
  });
});

test("when the service can't be reached and nothing is saved, the check fails", async () => {
  await withRate([new Error("down")], async (rate) => {
    assert.ok("error" in (await rate.check("2026-11-28")));
  });
});

test("a saved rate is still there after reopening", async () => {
  await withRate([JULY], async (rate, asked, dir) => {
    await rate.check("2026-11-28");
    const reopened = await openMileageRate(dir, async () => {
      throw new Error("should not ask");
    });
    assert.deepEqual(await reopened.check("2026-12-01"), { rate: JULY });
    assert.equal(asked.dates.length, 1);
  });
});

test("accepting something that isn't a rate is refused", async () => {
  await withRate([], async (rate) => {
    for (const body of [
      null,
      { cents: "76" },
      { cents: 76, from: "2027-01-01" },
      { ...JULY, cents: -1 },
    ]) {
      assert.ok("error" in (await rate.accept(body)), JSON.stringify(body));
    }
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
