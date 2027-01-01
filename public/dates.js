import { parseIsoDate } from "./hours.js";

export function shortDate(iso) {
  return parseIsoDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function fullDate(iso) {
  return fullDateOf(parseIsoDate(iso));
}

export function fullDateOf(date) {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
