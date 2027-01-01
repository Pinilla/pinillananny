import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { isoDate, isRealDate, parseIsoDate } from "../public/hours.js";

export type Renewal = { date: string; hours: number };

export type PayoutReminder = {
  due(today: string): Promise<Renewal | null>;
  markDone(today: string): Promise<Renewal | null>;
};

type Settings = { firstRenewal: string; yearlyHours: string };

const DAYS_OF_NOTICE = 21;

export function openPayoutReminder(
  dir: string,
  settings: Settings,
): PayoutReminder | { error: string } {
  const error = problemWith(settings);
  if (error) {
    return { error };
  }
  const path = join(dir, "pto-payout.json");

  async function due(today: string) {
    const date = latestAnnounced(settings.firstRenewal, today);
    if (date === null || date <= (await readDoneThrough(path))) {
      return null;
    }
    return { date, hours: Number(settings.yearlyHours) };
  }

  async function markDone(today: string) {
    const renewal = await due(today);
    if (renewal) {
      await writeDoneThrough(path, renewal.date);
    }
    return renewal;
  }

  return { due, markDone };
}

function problemWith({ firstRenewal, yearlyHours }: Settings): string | null {
  if (firstRenewal === "" && yearlyHours === "") {
    return null;
  }
  if (!isRealDate(firstRenewal)) {
    return "Set NANNY_PTO_RENEWS to a date like 2027-03-15, or leave out both PTO settings.";
  }
  if (!(Number(yearlyHours) > 0)) {
    return "Set NANNY_PTO_YEARLY_HOURS to the hours granted each year.";
  }
  return null;
}

function latestAnnounced(firstRenewal: string, today: string): string | null {
  if (firstRenewal === "") {
    return null;
  }
  const thisYear = parseIsoDate(today).getFullYear();
  const announced = [thisYear + 1, thisYear, thisYear - 1]
    .map((year) => inYear(firstRenewal, year))
    .filter((date) => date >= firstRenewal && noticeStart(date) <= today);
  return announced[0] ?? null;
}

function inYear(date: string, year: number) {
  const day = parseIsoDate(date);
  return isoDate(new Date(year, day.getMonth(), day.getDate()));
}

function noticeStart(date: string) {
  const day = parseIsoDate(date);
  return isoDate(new Date(day.getFullYear(), day.getMonth(), day.getDate() - DAYS_OF_NOTICE));
}

async function readDoneThrough(path: string): Promise<string> {
  try {
    return (JSON.parse(await readFile(path, "utf8")) as { doneThrough: string }).doneThrough;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return "";
    }
    throw err;
  }
}

async function writeDoneThrough(path: string, doneThrough: string) {
  await writeFile(path + ".tmp", JSON.stringify({ doneThrough }, null, 1));
  await rename(path + ".tmp", path);
}
