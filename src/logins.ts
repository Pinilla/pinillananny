import { createHmac, timingSafeEqual } from "node:crypto";

export type Role = "nanny" | "admin";

export type Logins = {
  roleOfPin(pin: unknown): Role | null;
  roleOfToken(token: string): Role | null;
  tokenOf(role: Role): string;
};

type Pins = { nanny: string; admin: string };
type Login = { role: Role; pin: string; token: string };

const PIN = /^\d{4,8}$/;

export function openLogins(pins: Pins, secret: Buffer): Logins | { error: string } {
  const error = problemWith(pins);
  if (error) {
    return { error };
  }
  const logins = loginsFrom(pins, secret);

  function roleOfPin(pin: unknown) {
    return typeof pin === "string" ? roleWhere(logins, (login) => same(login.pin, pin)) : null;
  }

  function roleOfToken(token: string) {
    return roleWhere(logins, (login) => same(login.token, token));
  }

  function tokenOf(role: Role) {
    return logins.find((login) => login.role === role)!.token;
  }

  return { roleOfPin, roleOfToken, tokenOf };
}

function problemWith(pins: Pins): string | null {
  if (!PIN.test(pins.nanny)) {
    return "Set NANNY_PIN to 4 to 8 digits.";
  }
  if (pins.admin !== "" && !PIN.test(pins.admin)) {
    return "Set NANNY_ADMIN_PIN to 4 to 8 digits, or leave it out.";
  }
  if (pins.admin === pins.nanny) {
    return "NANNY_PIN and NANNY_ADMIN_PIN must be different.";
  }
  return null;
}

function loginsFrom(pins: Pins, secret: Buffer): Login[] {
  const nanny = loginFor("nanny", pins.nanny, secret);
  return pins.admin === "" ? [nanny] : [nanny, loginFor("admin", pins.admin, secret)];
}

function loginFor(role: Role, pin: string, secret: Buffer): Login {
  return { role, pin, token: createHmac("sha256", secret).update(pin).digest("base64url") };
}

function roleWhere(logins: Login[], matches: (login: Login) => boolean): Role | null {
  return logins.find(matches)?.role ?? null;
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
