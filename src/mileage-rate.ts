import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

export type Rate = { cents: number; from: string; through: string };

export type RateCheck =
  { rate: Rate } | { rate: Rate; newer: Rate } | { rate: Rate; note: string } | { error: string };

export type MileageRate = {
  check(today: string): Promise<RateCheck>;
  accept(body: unknown): Promise<{ rate: Rate } | { error: string }>;
};

export type AskRate = (date: string) => Promise<Rate>;

const SERVICE = "https://irs-mileage-rate-per-diem-mcp.lipmichal.workers.dev/mcp";
const TIMEOUT_MS = 10_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COULD_NOT_CHECK = "Couldn't check the IRS rate just now";

export async function openMileageRate(dir: string, askRate: AskRate): Promise<MileageRate> {
  const path = join(dir, "mileage-rate.json");
  let stored = await readStored(path);

  async function store(rate: Rate) {
    stored = rate;
    await writeFile(path + ".tmp", JSON.stringify(rate, null, 1));
    await rename(path + ".tmp", path);
  }

  async function check(today: string): Promise<RateCheck> {
    if (stored && today <= stored.through) {
      return { rate: stored };
    }
    const asked = await askRate(today).catch(() => null);
    if (!asked) {
      return stored
        ? { rate: stored, note: `${COULD_NOT_CHECK}, so this uses the saved rate.` }
        : { error: `${COULD_NOT_CHECK}. Try again later.` };
    }
    if (!stored || asked.cents === stored.cents) {
      await store(asked);
      return { rate: asked };
    }
    return { rate: stored, newer: asked };
  }

  async function accept(body: unknown) {
    const rate = readRate(body);
    if (!rate) {
      return { error: "That isn't a mileage rate." };
    }
    await store(rate);
    return { rate };
  }

  return { check, accept };
}

export async function askRateService(date: string, fetchJson = postJson): Promise<Rate> {
  const answer = await fetchJson(SERVICE, rateQuestion(date));
  const rate = rateFromAnswer(answer);
  if (!rate) {
    throw new Error("The rate service gave an answer without a business rate.");
  }
  return rate;
}

function rateQuestion(date: string) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "get_mileage_rate", arguments: { date } },
  };
}

function rateFromAnswer(answer: unknown): Rate | null {
  const periods = (answer as { result?: { structuredContent?: { periods?: unknown } } })?.result
    ?.structuredContent?.periods;
  if (!Array.isArray(periods) || periods.length !== 1) {
    return null;
  }
  const period = periods[0] as { business?: unknown; start?: unknown; end?: unknown };
  return readRate({ cents: period.business, from: period.start, through: period.end });
}

function readRate(value: unknown): Rate | null {
  const { cents, from, through } = (value ?? {}) as Record<string, unknown>;
  if (!isCents(cents) || !isDate(from) || !isDate(through) || from > through) {
    return null;
  }
  return { cents, from, through };
}

function isCents(value: unknown): value is number {
  return typeof value === "number" && value > 0 && value < 500 && Number.isInteger(value * 10);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && DATE.test(value);
}

async function readStored(path: string): Promise<Rate | null> {
  try {
    return readRate(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The rate service answered HTTP ${response.status}.`);
  }
  return response.json();
}
