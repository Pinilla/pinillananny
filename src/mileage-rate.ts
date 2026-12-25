import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

export type Rate = { cents: number; from: string; through: string };

export type MileageStatus = {
  rate: Rate | null;
  state: "current" | "expired" | "broken";
};

export type MileageRate = {
  status(today: string): Promise<MileageStatus>;
  refresh(today: string): Promise<MileageStatus>;
  setByHand(value: unknown, today: string): Promise<MileageStatus | { error: string }>;
};

export type AskRate = (date: string) => Promise<Rate>;

type Saved = { rate: Rate | null; broken: boolean };

const SERVICE = "https://irs-mileage-rate-per-diem-mcp.lipmichal.workers.dev/mcp";
const TIMEOUT_MS = 10_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function openMileageRate(dir: string, askRate: AskRate): MileageRate {
  const path = join(dir, "mileage-rate.json");

  async function status(today: string) {
    return statusOf(await readSaved(path), today);
  }

  async function refresh(today: string) {
    const saved = await readSaved(path);
    const asked = await askRate(today).catch(() => null);
    const next = asked && covers(asked, today) ? { rate: asked, broken: false } : brokenFrom(saved);
    await writeSaved(path, next);
    return statusOf(next, today);
  }

  async function setByHand(value: unknown, today: string) {
    const rate = readRate(value);
    if (!rate) {
      return { error: "A rate needs cents, from and through, with from on or before through." };
    }
    const next = { rate, broken: false };
    await writeSaved(path, next);
    return statusOf(next, today);
  }

  return { status, refresh, setByHand };
}

export async function askRateService(date: string, fetchJson = postJson): Promise<Rate> {
  const answer = await fetchJson(SERVICE, rateQuestion(date));
  const rate = rateFromAnswer(answer);
  if (!rate) {
    throw new Error("The rate service gave an answer without a business rate.");
  }
  return rate;
}

function statusOf(saved: Saved, today: string): MileageStatus {
  if (saved.broken) {
    return { rate: saved.rate, state: "broken" };
  }
  const current = saved.rate !== null && covers(saved.rate, today);
  return { rate: saved.rate, state: current ? "current" : "expired" };
}

function covers(rate: Rate, today: string) {
  return rate.from <= today && today <= rate.through;
}

function brokenFrom(saved: Saved): Saved {
  return { rate: saved.rate, broken: true };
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

async function readSaved(path: string): Promise<Saved> {
  try {
    const value = JSON.parse(await readFile(path, "utf8")) as { broken?: unknown };
    return { rate: readRate(value), broken: value.broken === true };
  } catch {
    return { rate: null, broken: false };
  }
}

async function writeSaved(path: string, saved: Saved) {
  const value = saved.broken ? { ...saved.rate, broken: true } : saved.rate;
  await writeFile(path + ".tmp", JSON.stringify(value, null, 1));
  await rename(path + ".tmp", path);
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
