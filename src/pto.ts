import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

export type PtoStatus = { balance: number; hours: number };

export type PtoEvent =
  | { kind: "used"; week: string; hours: number }
  | { kind: "balance"; at: string; from: number; to: number };

export type Pto = {
  status(week: string): PtoStatus;
  history(): PtoEvent[];
  useInWeek(week: string, hours: number): Promise<PtoStatus>;
  setBalance(balance: number, now: Date): Promise<number>;
};

type BalanceChange = { at: string; from: number; to: number };
type Saved = { weeks: Record<string, number>; balanceChanges: BalanceChange[] };

export async function openPto(dir: string): Promise<Pto> {
  const path = join(dir, "pto.json");
  let saved = await readSaved(path);
  let lastChange: Promise<void> = Promise.resolve();

  function change(next: (current: Saved) => Saved): Promise<void> {
    const done = lastChange.then(async () => {
      const changed = next(saved);
      await writeSaved(path, changed);
      saved = changed;
    });
    lastChange = done.catch(() => {});
    return done;
  }

  function status(week: string) {
    return { balance: balanceOf(saved), hours: saved.weeks[week] ?? 0 };
  }

  function history() {
    return eventsNewestFirst(saved);
  }

  async function useInWeek(week: string, hours: number) {
    await change((current) => withWeek(current, week, hours));
    return status(week);
  }

  async function setBalance(balance: number, now: Date) {
    await change((current) => withBalance(current, balance, now));
    return balanceOf(saved);
  }

  return { status, history, useInWeek, setBalance };
}

function balanceOf(saved: Saved) {
  const given = saved.balanceChanges.map(
    (change) => hundredths(change.to) - hundredths(change.from),
  );
  const used = Object.values(saved.weeks).map(hundredths);
  return (sum(given) - sum(used)) / 100;
}

function withWeek(saved: Saved, week: string, hours: number): Saved {
  const { [week]: _replaced, ...otherWeeks } = saved.weeks;
  return { ...saved, weeks: hours === 0 ? otherWeeks : { ...otherWeeks, [week]: hours } };
}

function withBalance(saved: Saved, balance: number, now: Date): Saved {
  const from = balanceOf(saved);
  if (from === balance) {
    return saved;
  }
  const change = { at: now.toISOString(), from, to: balance };
  return { ...saved, balanceChanges: [...saved.balanceChanges, change] };
}

function eventsNewestFirst(saved: Saved): PtoEvent[] {
  const used = Object.entries(saved.weeks).map(([week, hours]): PtoEvent => ({
    kind: "used",
    week,
    hours,
  }));
  const changed = saved.balanceChanges.map((change): PtoEvent => ({ kind: "balance", ...change }));
  return [...used, ...changed].sort((a, b) => (whenOf(a) < whenOf(b) ? 1 : -1));
}

function whenOf(event: PtoEvent) {
  return event.kind === "used" ? event.week : event.at;
}

function hundredths(hours: number) {
  return Math.round(hours * 100);
}

function sum(numbers: number[]) {
  return numbers.reduce((total, n) => total + n, 0);
}

async function readSaved(path: string): Promise<Saved> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Saved;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { weeks: {}, balanceChanges: [] };
    }
    throw err;
  }
}

async function writeSaved(path: string, saved: Saved) {
  await writeFile(path + ".tmp", JSON.stringify(saved, null, 1));
  await rename(path + ".tmp", path);
}
