import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isoDate } from "../public/hours.js";

const SERVER = join(import.meta.dirname, "../src/server.ts");
const WEEK = "2027-03-01";

let dir: string;
let origin: string;
let server: ChildProcess;
let nanny: string;
let admin: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "nanny-server-"));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [SERVER], {
    env: {
      HOST: "127.0.0.1",
      PORT: String(port),
      NANNY_DATA: dir,
      NANNY_PIN: "1111",
      NANNY_ADMIN_PIN: "2222",
      NANNY_PTO_RENEWS: isoDate(new Date()),
      NANNY_PTO_YEARLY_HOURS: "40",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(server.stdout!, "data");
  nanny = await cookieFor("1111");
  admin = await cookieFor("2222");
});

after(async () => {
  const stopped = once(server, "exit");
  server.kill();
  await stopped;
  await rm(dir, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

async function cookieFor(pin: string) {
  const response = await request("POST", "/api/login", "", { pin });
  return response.headers.get("set-cookie")!.split(";")[0];
}

function request(method: string, path: string, cookie: string, body?: unknown) {
  return fetch(origin + path, {
    method,
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("the server tells each login its role", async () => {
  assert.deepEqual(await (await request("GET", "/api/me", nanny)).json(), { role: "nanny" });
  assert.deepEqual(await (await request("GET", "/api/me", admin)).json(), { role: "admin" });
});

test("PTO is closed to anyone who hasn't logged in", async () => {
  for (const path of [`/api/pto?week=${WEEK}`, "/api/pto/history"]) {
    assert.equal((await request("GET", path, "")).status, 401);
  }
  assert.equal((await request("PUT", `/api/pto/weeks/${WEEK}`, "", { hours: 8 })).status, 401);
});

test("the nanny can't change the balance", async () => {
  const response = await request("PUT", "/api/pto/balance", nanny, { balance: 500 });
  assert.equal(response.status, 403);
  const status = await (await request("GET", "/api/pto?week=2027-01-04", nanny)).json();
  assert.notEqual(status.balance, 500);
});

test("the nanny's PTO comes off the balance an admin set", async () => {
  await request("PUT", "/api/pto/balance", admin, { balance: 40 });
  const response = await request("PUT", `/api/pto/weeks/${WEEK}`, nanny, { hours: 16 });
  assert.deepEqual(await response.json(), { balance: 24, hours: 16 });
});

test("the nanny can read the history", async () => {
  await request("PUT", "/api/pto/weeks/2027-04-05", nanny, { hours: 8 });
  const events = await (await request("GET", "/api/pto/history", nanny)).json();
  assert.deepEqual(events[0], { kind: "used", week: "2027-04-05", hours: 8 });
});

test("PTO for a date that isn't a Monday is refused", async () => {
  const response = await request("PUT", "/api/pto/weeks/2027-03-02", nanny, { hours: 8 });
  assert.equal(response.status, 400);
});

test("PTO that isn't a number from 0 to 168 is refused", async () => {
  for (const hours of [-1, 169, "8", null]) {
    const response = await request("PUT", `/api/pto/weeks/${WEEK}`, nanny, { hours });
    assert.equal(response.status, 400);
  }
});

test("the change log says who logged PTO", async () => {
  await request("PUT", "/api/pto/weeks/2027-05-03", nanny, { hours: 4 });
  const lines = (await readFile(join(dir, "changes.jsonl"), "utf8")).trim().split("\n");
  const logged = lines
    .map((line) => JSON.parse(line))
    .find((line) => line.ptoWeek === "2027-05-03");
  assert.equal(logged.by, "nanny");
  assert.equal(logged.after, 4);
});

async function payoutShownTo(cookie: string) {
  return (await (await request("GET", `/api/pto?week=${WEEK}`, cookie)).json()).payout;
}

test("only an admin sees the payout reminder", async () => {
  assert.equal((await payoutShownTo(admin)).hours, 40);
  assert.equal(await payoutShownTo(nanny), null);
});

test("only an admin can mark the payout done", async () => {
  assert.equal((await request("POST", "/api/pto/payout/done", nanny)).status, 403);
  assert.notEqual(await payoutShownTo(admin), null);
  assert.equal((await request("POST", "/api/pto/payout/done", admin)).status, 200);
  assert.equal(await payoutShownTo(admin), null);
});

test("logging out clears the cookie", async () => {
  const response = await request("POST", "/api/logout", nanny);
  assert.match(response.headers.get("set-cookie")!, /^nanny=; .*Max-Age=0/);
});
