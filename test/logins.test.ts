import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { openLogins, type Logins } from "../src/logins.ts";

const SECRET = Buffer.from("test secret");

function open(nanny: string, admin: string): Logins {
  const logins = openLogins({ nanny, admin }, SECRET);
  assert.ok(!("error" in logins));
  return logins;
}

function errorFor(nanny: string, admin: string) {
  const logins = openLogins({ nanny, admin }, SECRET);
  return "error" in logins ? logins.error : null;
}

test("each PIN gives its own role", () => {
  const logins = open("1111", "2222");
  assert.equal(logins.roleOfPin("1111"), "nanny");
  assert.equal(logins.roleOfPin("2222"), "admin");
});

test("a wrong PIN gives no role", () => {
  const logins = open("1111", "2222");
  for (const wrong of ["3333", "", "11111", 1111, null, undefined]) {
    assert.equal(logins.roleOfPin(wrong), null);
  }
});

test("each role's token gives that role back", () => {
  const logins = open("1111", "2222");
  assert.equal(logins.roleOfToken(logins.tokenOf("nanny")), "nanny");
  assert.equal(logins.roleOfToken(logins.tokenOf("admin")), "admin");
});

test("an unknown token gives no role", () => {
  assert.equal(open("1111", "2222").roleOfToken("made up"), null);
  assert.equal(open("1111", "2222").roleOfToken(""), null);
});

test("a phone that logged in before there was an admin PIN stays logged in as the nanny", () => {
  const oldToken = createHmac("sha256", SECRET).update("1111").digest("base64url");
  assert.equal(open("1111", "2222").roleOfToken(oldToken), "nanny");
});

test("without an admin PIN, an empty PIN gives no role", () => {
  assert.equal(open("1111", "").roleOfPin(""), null);
});

test("a PIN that isn't 4 to 8 digits is refused", () => {
  assert.match(errorFor("", "2222")!, /NANNY_PIN/);
  assert.match(errorFor("1111", "22")!, /NANNY_ADMIN_PIN/);
});

test("the same PIN for both roles is refused", () => {
  assert.match(errorFor("1111", "1111")!, /different/);
});
