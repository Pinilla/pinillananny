import { parseIsoDate, parsePtoBalance, parseWeekPto, weekDates } from "./hours.js";
import { fullDate, fullDateOf, shortDate } from "./dates.js";

const $ = (id) => document.getElementById(id);

export function openPtoPanel({ call, copyText, toast, toastError }) {
  let week = null;
  let status = { balance: 0, hours: 0, payout: null };

  async function load(monday) {
    week = monday;
    const [loaded] = await Promise.all([
      call("GET", `/api/pto?week=${monday}`),
      refreshOpenHistory(),
    ]);
    if (week === monday) {
      status = loaded;
      render();
    }
  }

  function allowBalanceChanges(allowed) {
    $("pto-change").hidden = !allowed;
  }

  function render() {
    renderBalance(status.balance);
    renderPayout(status);
    if (document.activeElement !== $("pto-hours")) {
      renderHours();
    }
  }

  function renderHours() {
    $("pto-hours").value = status.hours === 0 ? "" : status.hours;
  }

  async function saveHours() {
    const hours = typedHours($("pto-hours"));
    if (hours === null) {
      toast("PTO must be a number from 0 to 168");
      renderHours();
      return;
    }
    if (hours === status.hours) {
      return;
    }
    const savedWeek = week;
    const saved = await call("PUT", `/api/pto/weeks/${savedWeek}`, { hours });
    toast("Saved");
    await showSaved(savedWeek, saved);
  }

  async function showSaved(savedWeek, saved) {
    if (week !== savedWeek) {
      await load(week);
      return;
    }
    status = { ...status, ...saved };
    render();
    await refreshOpenHistory();
  }

  async function copyHours() {
    const hours = typedHours($("pto-hours")) ?? status.hours;
    await copyText(String(hours));
    toast(`Copied ${hours}`);
  }

  function openBalanceForm() {
    $("pto-new-balance").value = status.balance;
    $("pto-balance-form").hidden = false;
    $("pto-new-balance").select();
  }

  async function saveBalance() {
    const balance = parsePtoBalance($("pto-new-balance").value);
    if (balance === null) {
      toast("The balance must be a number from -2000 to 2000");
      return;
    }
    status.balance = (await call("PUT", "/api/pto/balance", { balance })).balance;
    closeBalanceForm();
    render();
    toast("Balance saved");
    await refreshOpenHistory();
  }

  async function finishPayout() {
    if (!confirm("Is the PTO paid out? This hides the reminder until next year.")) {
      return;
    }
    status.payout = (await call("POST", "/api/pto/payout/done")).payout;
    render();
    toast("Reminder done until next year");
  }

  $("payout-done").addEventListener("click", () =>
    finishPayout().catch((err) => toastError("Couldn't save", err)),
  );
  $("pto-hours").addEventListener("change", () =>
    saveHours().catch((err) => toastError("Couldn't save", err)),
  );
  $("pto-copy").addEventListener("click", () => copyHours());
  $("pto-change").addEventListener("click", openBalanceForm);
  $("pto-cancel").addEventListener("click", closeBalanceForm);
  $("pto-balance-form").addEventListener("submit", (event) => {
    event.preventDefault();
    saveBalance().catch((err) => toastError("Couldn't save", err));
  });
  $("pto-history-toggle").addEventListener("click", () =>
    toggleHistory().catch((err) => toastError("Couldn't load the history", err)),
  );

  async function toggleHistory() {
    if ($("pto-history").hidden) {
      await loadHistory();
      showHistory();
    } else {
      hideHistory();
    }
  }

  async function refreshOpenHistory() {
    if (!$("pto-history").hidden) {
      await loadHistory();
    }
  }

  async function loadHistory() {
    renderHistory(await call("GET", "/api/pto/history"));
  }

  return { load, allowBalanceChanges };
}

function typedHours(input) {
  if (input.validity.badInput) {
    return null;
  }
  return input.value.trim() === "" ? 0 : parseWeekPto(input.value);
}

function renderBalance(balance) {
  $("pto-balance").textContent = hoursText(balance);
  $("pto-balance").classList.toggle("negative", balance < 0);
}

function renderPayout({ payout, balance }) {
  $("payout-banner").hidden = payout === null;
  if (payout) {
    $("payout-banner-text").textContent =
      `PTO payout is due by ${fullDate(payout.date)}. The balance is ${hoursText(balance)}. ` +
      `${hoursText(payout.hours)} of new PTO are due the same day.`;
  }
}

function closeBalanceForm() {
  $("pto-balance-form").hidden = true;
}

function showHistory() {
  $("pto-history").hidden = false;
  $("pto-history-toggle").textContent = "Hide PTO history";
  $("pto-history-toggle").setAttribute("aria-expanded", "true");
}

function hideHistory() {
  $("pto-history").hidden = true;
  $("pto-history-toggle").textContent = "PTO history";
  $("pto-history-toggle").setAttribute("aria-expanded", "false");
}

function renderHistory(events) {
  const rows = events.length === 0 ? [emptyRow()] : events.map(eventRow);
  $("pto-history").replaceChildren(...rows);
}

function emptyRow() {
  const row = document.createElement("li");
  row.textContent = "No PTO used yet.";
  return row;
}

function eventRow(event) {
  return event.kind === "used"
    ? historyRow(weekText(event.week), `${hoursText(event.hours)} used`)
    : historyRow(
        fullDateOf(new Date(event.at)),
        `Balance changed from ${event.from} to ${hoursText(event.to)}`,
      );
}

function historyRow(when, what) {
  const row = document.createElement("li");
  row.append(spanWith(when), spanWith(what));
  return row;
}

function spanWith(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function weekText(monday) {
  const sunday = weekDates(parseIsoDate(monday))[6];
  return `${shortDate(monday)} – ${fullDate(sunday)}`;
}

function hoursText(hours) {
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
