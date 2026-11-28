import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isoDate } from "../public/hours.js";
import { askRateService, openMileageRate } from "./mileage-rate.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.NANNY_DATA ?? join(ROOT, "data");
const [cents, from, through] = process.argv.slice(2);

const result = await openMileageRate(DATA, askRateService).setByHand(
  { cents: Number(cents), from, through },
  isoDate(new Date()),
);

if ("error" in result) {
  console.error(
    `${result.error}\nUsage: set-mileage-rate.ts <cents> <from YYYY-MM-DD> <through YYYY-MM-DD>`,
  );
  process.exit(1);
}
console.log(
  `Saved ${result.rate!.cents} cents a mile from ${from} through ${through}. Status: ${result.state}.`,
);
