import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, writeFile, rename, mkdir, appendFile } from "node:fs/promises";
import { join, extname, dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { checkDay, type Day, type Days } from "./days.ts";
import { openLogins, type Role } from "./logins.ts";
import { askRateService, openMileageRate } from "./mileage-rate.ts";
import { openPayoutReminder } from "./payout-reminder.ts";
import { openPto } from "./pto.ts";
import { isoDate, isEmptyDay, isMonday, parsePtoBalance, parseWeekPto } from "../public/hours.js";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3300);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.NANNY_DATA ?? join(ROOT, "data");
const PINS = {
  nanny: process.env.NANNY_PIN ?? "",
  admin: process.env.NANNY_ADMIN_PIN ?? "",
};
const PTO_RENEWAL = {
  firstRenewal: process.env.NANNY_PTO_RENEWS ?? "",
  yearlyHours: process.env.NANNY_PTO_YEARLY_HOURS ?? "",
};
const PUBLIC = join(ROOT, "public");
const DAYS_FILE = join(DATA, "days.json");
const LOG_FILE = join(DATA, "changes.jsonl");
const COOKIE = "nanny";
const YEAR = 365 * 24 * 3600;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
};

const CSP =
  "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'";

await mkdir(DATA, { recursive: true });

let days: Days = {};
try {
  days = JSON.parse(await readFile(DAYS_FILE, "utf8")) as Days;
} catch {}

const mileageRate = openMileageRate(DATA, askRateService);
const pto = await openPto(DATA);

let secret: Buffer;
try {
  secret = await readFile(join(DATA, "secret"));
} catch {
  secret = randomBytes(32);
  await writeFile(join(DATA, "secret"), secret, { mode: 0o600 });
}

const logins = openLogins(PINS, secret);
if ("error" in logins) {
  console.error(logins.error);
  process.exit(1);
}

const payoutReminder = openPayoutReminder(DATA, PTO_RENEWAL);
if ("error" in payoutReminder) {
  console.error(payoutReminder.error);
  process.exit(1);
}

let saving = Promise.resolve();
function save() {
  const text = JSON.stringify(days, null, 1);
  saving = saving.then(async () => {
    await writeFile(DAYS_FILE + ".tmp", text);
    await rename(DAYS_FILE + ".tmp", DAYS_FILE);
  });
  return saving;
}

async function logChange(change: Record<string, unknown>) {
  await appendFile(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), ...change }) + "\n");
}

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) {
      out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
  }
  return out;
}

function loginCookie(req: IncomingMessage, value: string, maxAge: number) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

const failsByIp = new Map<string, number[]>();
let failsAll: number[] = [];
function tooManyFails(ip: string) {
  const now = Date.now();
  const mine = (failsByIp.get(ip) ?? []).filter((t) => now - t < 15 * 60_000);
  failsByIp.set(ip, mine);
  failsAll = failsAll.filter((t) => now - t < 60 * 60_000);
  return mine.length >= 5 || failsAll.length >= 30;
}
function recordFail(ip: string) {
  const now = Date.now();
  failsByIp.get(ip)!.push(now);
  failsAll.push(now);
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new Error("expected JSON");
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 10_000) {
      throw new Error("too large");
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NOT_A_MONDAY = { error: "week must be the date of a Monday, as YYYY-MM-DD" };

async function logIn(req: IncomingMessage, res: ServerResponse) {
  const ip = (req.headers["x-real-ip"] as string) ?? req.socket.remoteAddress ?? "";
  if (tooManyFails(ip)) {
    return send(res, 429, { error: "Too many wrong PINs. Try again in 15 minutes." });
  }
  const body = (await readJson(req)) as { pin?: unknown };
  const role = logins.roleOfPin(body.pin);
  if (!role) {
    recordFail(ip);
    return send(res, 401, { error: "That PIN isn't right." });
  }
  const cookie = loginCookie(req, logins.tokenOf(role), YEAR);
  return send(res, 200, { ok: true }, { "set-cookie": cookie });
}

function logOut(req: IncomingMessage, res: ServerResponse) {
  return send(res, 200, { ok: true }, { "set-cookie": loginCookie(req, "", 0) });
}

async function ptoApi(req: IncomingMessage, res: ServerResponse, url: URL, role: Role) {
  if (url.pathname === "/api/pto" && req.method === "GET") {
    return showPto(res, url.searchParams.get("week") ?? "", role);
  }
  if (url.pathname === "/api/pto/payout/done" && req.method === "POST") {
    return finishPayout(res, role);
  }
  if (url.pathname === "/api/pto/history" && req.method === "GET") {
    return send(res, 200, pto.history());
  }
  if (url.pathname === "/api/pto/balance" && req.method === "PUT") {
    return setPtoBalance(req, res, role);
  }
  const week = /^\/api\/pto\/weeks\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname)?.[1];
  if (week && req.method === "PUT") {
    return usePtoInWeek(req, res, week, role);
  }
  return send(res, 404, { error: "not found" });
}

async function showPto(res: ServerResponse, week: string, role: Role) {
  if (!isMonday(week)) {
    return send(res, 400, NOT_A_MONDAY);
  }
  const payout = role === "admin" ? await payoutReminder.due(isoDate(new Date())) : null;
  return send(res, 200, { ...pto.status(week), payout });
}

async function finishPayout(res: ServerResponse, role: Role) {
  if (role !== "admin") {
    return send(res, 403, { error: "Only an admin can finish the PTO payout." });
  }
  const finished = await payoutReminder.markDone(isoDate(new Date()));
  if (finished) {
    await logChange({ by: role, ptoPayoutDone: finished.date });
  }
  return send(res, 200, { payout: null });
}

async function usePtoInWeek(req: IncomingMessage, res: ServerResponse, week: string, role: Role) {
  if (!isMonday(week)) {
    return send(res, 400, NOT_A_MONDAY);
  }
  const { hours } = (await readJson(req)) as { hours?: unknown };
  const parsed = typeof hours === "number" ? parseWeekPto(hours) : null;
  if (parsed === null) {
    return send(res, 400, { error: "PTO must be a number from 0 to 168." });
  }
  const before = pto.status(week).hours;
  const after = await pto.useInWeek(week, parsed);
  await logChange({ by: role, ptoWeek: week, before, after: after.hours });
  return send(res, 200, after);
}

async function setPtoBalance(req: IncomingMessage, res: ServerResponse, role: Role) {
  if (role !== "admin") {
    return send(res, 403, { error: "Only an admin can change the PTO balance." });
  }
  const { balance } = (await readJson(req)) as { balance?: unknown };
  const parsed = typeof balance === "number" ? parsePtoBalance(balance) : null;
  if (parsed === null) {
    return send(res, 400, { error: "The balance must be a number from -2000 to 2000." });
  }
  return send(res, 200, { balance: await pto.setBalance(parsed, new Date()) });
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (url.pathname === "/api/login" && req.method === "POST") {
    return logIn(req, res);
  }
  if (url.pathname === "/api/logout" && req.method === "POST") {
    return logOut(req, res);
  }

  const role = logins.roleOfToken(cookies(req)[COOKIE] ?? "");
  if (!role) {
    return send(res, 401, { error: "Log in first." });
  }

  if (url.pathname === "/api/me" && req.method === "GET") {
    return send(res, 200, { role });
  }

  if (url.pathname === "/api/pto" || url.pathname.startsWith("/api/pto/")) {
    return ptoApi(req, res, url, role);
  }

  if (url.pathname === "/api/days" && req.method === "GET") {
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!DATE.test(from) || !DATE.test(to)) {
      return send(res, 400, { error: "from and to must be YYYY-MM-DD" });
    }
    const out: Days = {};
    for (const [date, day] of Object.entries(days)) {
      if (date >= from && date <= to) {
        out[date] = day;
      }
    }
    return send(res, 200, out);
  }

  const m = /^\/api\/days\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname);
  if (m && req.method === "PUT") {
    const date = m[1];
    const checked = checkDay(date, await readJson(req));
    if ("error" in checked) {
      return send(res, 400, checked);
    }
    const before = days[date] ?? null;
    const after: Day | null = isEmptyDay(checked.day) ? null : checked.day;
    if (after) {
      days[date] = after;
    } else {
      delete days[date];
    }
    await save();
    await logChange({ by: role, date, before, after });
    return send(res, 200, after ?? {});
  }

  if (url.pathname === "/api/mileage-rate" && req.method === "GET") {
    return send(res, 200, await mileageRate.status(isoDate(new Date())));
  }

  if (url.pathname === "/api/mileage-rate/refresh" && req.method === "POST") {
    return send(res, 200, await mileageRate.refresh(isoDate(new Date())));
  }

  return send(res, 404, { error: "not found" });
}

async function serveFile(res: ServerResponse, pathname: string) {
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!/^[a-z0-9-]+\.[a-z]+$/.test(name)) {
    return send(res, 404, { error: "not found" });
  }
  try {
    const body = await readFile(join(PUBLIC, name));
    res.writeHead(200, {
      "content-type": TYPES[extname(name)] ?? "application/octet-stream",
      "cache-control": "no-cache",
      "content-security-policy": CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  } catch {
    send(res, 404, { error: "not found" });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname === "/healthz") {
      return send(res, 200, { ok: true });
    }
    if (url.pathname.startsWith("/api/")) {
      return await api(req, res, url);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(res, 405, { error: "method not allowed" });
    }
    return await serveFile(res, url.pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      send(res, 400, { error: "bad request" });
    }
  }
});

server.listen(PORT, HOST, () => console.log(`pinillananny on http://${HOST}:${PORT}`));
