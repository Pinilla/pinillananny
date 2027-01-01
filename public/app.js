import {
  dayMinutes,
  totalHours,
  totalMiles,
  mileagePay,
  parseMiles,
  roundHours,
  isEmptyDay,
  isoDate,
  mondayOf,
  weekDates,
} from "./hours.js";
import { fullDate, shortDate } from "./dates.js";
import { openPtoPanel } from "./pto.js";

const $ = (id) => document.getElementById(id);
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

let monday = mondayOf(new Date());
let followToday = true;
let days = {};
let mileage = { rate: null, state: "current" };
const pto = openPtoPanel({ call, copyText, toast, toastError });

async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") {
    showLogin();
    throw new Error("login");
  }
  if (!res.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

async function loadWeek() {
  const dates = weekDates(monday);
  [days, mileage] = await Promise.all([
    call("GET", `/api/days?from=${dates[0]}&to=${dates[6]}`),
    call("GET", "/api/mileage-rate"),
    pto.load(dates[0]),
  ]);
  render();
}

async function saveDay(date, day) {
  const saved = await call("PUT", `/api/days/${date}`, day);
  if (isEmptyDay(saved)) {
    delete days[date];
  } else {
    days[date] = saved;
  }
  render();
}

function to12h(time) {
  if (!time) {
    return "";
  }
  const [h, m] = time.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

let toastTimer;
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
}

function toastError(problem, err) {
  if (err.message !== "login") {
    toast(`${problem}: ${err.message}`);
  }
}

function render() {
  const dates = weekDates(monday);
  const today = isoDate(new Date());
  const isThisWeek = dates.includes(today);

  $("week-label").textContent = `${shortDate(dates[0])} – ${shortDate(dates[6])}`;
  $("this-week").hidden = isThisWeek;
  $("today").hidden = !isThisWeek;

  if (isThisWeek) {
    const t = days[today] ?? {};
    $("today-label").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    $("today-status").textContent =
      t.in && t.out
        ? `Arrived ${to12h(t.in)}, left ${to12h(t.out)}`
        : t.in
          ? `Arrived at ${to12h(t.in)}`
          : t.out
            ? `Left at ${to12h(t.out)}`
            : "Not here yet today";
  }

  const list = $("days");
  const focused = document.activeElement?.dataset?.key;
  list.replaceChildren(...dates.map((date, i) => dayRow(date, DAY_NAMES[i], date === today)));
  if (focused) {
    list.querySelector(`[data-key="${focused}"]`)?.focus();
  }

  const entries = dates.map((d) => days[d]).filter(Boolean);
  $("total-value").textContent = totalHours(entries);
  $("miles-value").textContent = totalMiles(entries);
  $("pay-amount").textContent = mileage.rate
    ? mileagePay(totalMiles(entries), mileage.rate.cents)
    : "–";
  renderRateBanner();

  const bad = dates.filter((d) => days[d]?.in && days[d]?.out && dayMinutes(days[d]) === null);
  const open = dates.filter((d) => d !== today && !days[d]?.in !== !days[d]?.out);
  $("warning").textContent = [
    bad.length
      ? `Left is before arrived on ${bad.map(shortDate).join(", ")}, so that day isn't counted.`
      : "",
    open.length
      ? `Missing a time on ${open.map(shortDate).join(", ")}, so that day isn't counted.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function dayRow(date, name, isToday) {
  const entry = days[date] ?? { in: null, out: null, miles: null };
  const li = document.createElement("li");
  li.className = "day" + (isToday ? " is-today" : "");

  const label = document.createElement("span");
  label.className = "name";
  label.append(name);
  const small = document.createElement("small");
  small.textContent = shortDate(date);
  label.append(small);
  if (!isEmptyDay(entry)) {
    label.append(clearButton(date, name));
  }

  const input = (key, aria) => {
    const el = document.createElement("input");
    el.type = "time";
    el.value = entry[key] ?? "";
    el.dataset.key = `${date}:${key}`;
    el.setAttribute("aria-label", `${aria} ${name} ${shortDate(date)}`);
    el.addEventListener("change", async () => {
      const value = el.value || null;
      if (value === (entry[key] ?? null)) {
        return;
      }
      try {
        await saveDay(date, { ...entry, [key]: value });
        toast("Saved");
      } catch (err) {
        toastError("Couldn't save", err);
      }
    });
    return el;
  };

  const miles = document.createElement("input");
  miles.type = "number";
  miles.inputMode = "decimal";
  miles.min = "0";
  miles.max = "2000";
  miles.step = "any";
  miles.className = "miles";
  miles.value = entry.miles ?? "";
  miles.dataset.key = `${date}:miles`;
  miles.setAttribute("aria-label", `Miles ${name} ${shortDate(date)}`);
  miles.addEventListener("change", async () => {
    const text = miles.value.trim();
    const value = text === "" ? null : parseMiles(text);
    if (text !== "" && value === null) {
      toast("Miles must be a number from 0 to 2000");
      miles.value = entry.miles ?? "";
      return;
    }
    if (value === (entry.miles ?? null)) {
      return;
    }
    try {
      await saveDay(date, { ...entry, miles: value });
      toast("Saved");
    } catch (err) {
      toastError("Couldn't save", err);
    }
  });

  const hours = document.createElement("span");
  hours.className = "hours";
  const mins = dayMinutes(entry);
  if (mins !== null) {
    hours.textContent = roundHours(mins);
  } else if (entry.in && entry.out) {
    li.classList.add("bad");
    hours.textContent = "?";
  } else {
    hours.textContent = "–";
  }

  li.append(label, input("in", "Arrived"), input("out", "Left"), miles, hours);
  return li;
}

function clearButton(date, name) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "clear";
  button.textContent = "Clear";
  button.setAttribute("aria-label", `Clear ${name} ${shortDate(date)}`);
  button.addEventListener("click", () => clearDay(date, name));
  return button;
}

async function clearDay(date, name) {
  if (!confirm(`Delete the times and miles for ${name} ${shortDate(date)}?`)) {
    return;
  }
  try {
    await saveDay(date, { in: null, out: null, miles: null });
    toast("Cleared");
  } catch (err) {
    toastError("Couldn't clear", err);
  }
}

async function punch(key) {
  const today = isoDate(new Date());
  const entry = days[today] ?? { in: null, out: null, miles: null };
  const now = nowHHMM();
  const word = key === "in" ? "arrival" : "leaving time";
  if (
    entry[key] &&
    entry[key] !== now &&
    !confirm(`Today's ${word} is already ${to12h(entry[key])}. Change it to ${to12h(now)}?`)
  ) {
    return;
  }
  try {
    await saveDay(today, { ...entry, [key]: now });
    toast(key === "in" ? `Welcome! Arrived at ${to12h(now)}` : `Bye! Left at ${to12h(now)}`);
  } catch (err) {
    toastError("Couldn't save", err);
  }
}

function rateText(rate) {
  return `${rate.cents}¢ a mile`;
}

function rateBannerText() {
  if (mileage.state === "broken") {
    const fallback = mileage.rate
      ? ` Mileage pay uses the last saved rate, ${rateText(mileage.rate)}.`
      : "";
    return `The mileage integration is broken.${fallback}`;
  }
  if (!mileage.rate) {
    return "There's no mileage rate saved yet.";
  }
  return `The mileage rate of ${rateText(mileage.rate)} ran out on ${fullDate(mileage.rate.through)}.`;
}

function renderRateBanner() {
  const banner = $("rate-banner");
  banner.hidden = mileage.state === "current";
  banner.classList.toggle("broken", mileage.state === "broken");
  $("rate-banner-text").textContent = rateBannerText();
  $("rate-refresh").hidden = mileage.state !== "expired";
}

async function getNewRate() {
  $("rate-refresh").disabled = true;
  try {
    mileage = await call("POST", "/api/mileage-rate/refresh");
    render();
    if (mileage.state === "current") {
      toast(`Mileage rate: ${rateText(mileage.rate)} through ${fullDate(mileage.rate.through)}`);
    }
  } finally {
    $("rate-refresh").disabled = false;
  }
}

async function copyTotal(button) {
  const text = $(button.dataset.copy).textContent;
  await copyText(text);
  const hint = button.querySelector(".total-hint");
  hint.dataset.idle ??= hint.textContent;
  hint.textContent = `Copied ${text}`;
  setTimeout(() => (hint.textContent = hint.dataset.idle), 2000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

function saveFocusedField() {
  document.activeElement?.blur();
}

function moveWeek(weeks) {
  saveFocusedField();
  monday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + weeks * 7);
  followToday = isoDate(monday) === isoDate(mondayOf(new Date()));
  loadWeek().catch(() => {});
}

function showLogin() {
  $("app").hidden = true;
  $("login").hidden = false;
  $("pin").focus();
}

async function logOut() {
  await call("POST", "/api/logout");
  location.reload();
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  try {
    await call("POST", "/api/login", { pin: $("pin").value });
    $("pin").value = "";
    start();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
});

$("arrive").addEventListener("click", () => punch("in"));
$("leave").addEventListener("click", () => punch("out"));
for (const id of ["total", "miles-total"]) {
  $(id).addEventListener("click", () => copyTotal($(id)));
}
$("rate-refresh").addEventListener("click", () =>
  getNewRate().catch((err) => toastError("Couldn't get the new rate", err)),
);
$("log-out").addEventListener("click", () =>
  logOut().catch((err) => toastError("Couldn't log out", err)),
);
$("prev").addEventListener("click", () => moveWeek(-1));
$("next").addEventListener("click", () => moveWeek(1));
$("this-week").addEventListener("click", () => {
  saveFocusedField();
  monday = mondayOf(new Date());
  followToday = true;
  loadWeek().catch(() => {});
});

function refresh() {
  if (document.hidden || $("app").hidden) {
    return;
  }
  if (document.activeElement?.tagName === "INPUT") {
    return;
  }
  if (followToday) {
    monday = mondayOf(new Date());
  }
  loadWeek().catch(() => {});
}
document.addEventListener("visibilitychange", refresh);
setInterval(refresh, 60_000);

async function start() {
  try {
    const [{ role }] = await Promise.all([call("GET", "/api/me"), loadWeek()]);
    pto.allowBalanceChanges(role === "admin");
    $("login").hidden = true;
    $("app").hidden = false;
  } catch (err) {
    toastError("Couldn't load", err);
  }
}

start();
