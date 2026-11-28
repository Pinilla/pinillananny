# pinillananny

A weekly time sheet for our nanny. She taps "I'm here!" when she arrives and "I'm leaving!" when she goes, and enters any miles she drove. The page totals the week's hours to the hundredth and the week's miles. Tap the hours total to copy it, and the miles total to copy the week's mileage pay, then paste them into Poppins Payroll.

## Using it

- The week runs Monday to Sunday. The arrows move between weeks.
- "I'm here!" and "I'm leaving!" fill in today's times from the phone's clock. If today already has a time, the page asks before replacing it.
- Any time on any day can be typed or changed by hand. Changes save as soon as a field loses focus.
- A day counts toward the total only when it has both times and "Left" is after "Arrived". The page lists any day that's missing a time.
- The total adds up whole minutes first and rounds once at the end. A day's own hours are rounded on their own, so the day figures can add up to 0.01 more or less than the total. The total is the accurate one.
- Miles per day can have decimals and are rounded to the hundredth. Days with no miles count as 0.
- Tap the miles total to turn the week's miles into dollars at the IRS business mileage rate, rounded to the cent. The amount shows under the miles and is copied. The rate comes from a free, open-source service ([irs-mileage-rate-per-diem-mcp](https://github.com/theluckystrike/irs-mileage-rate-per-diem-mcp)) with the dates it applies to. The app saves it and asks the service again only after those dates end. If the service then has the same rate, the app saves its new dates. If the rate changed, the page asks before using it. If the service can't be reached, the saved rate is used and the page says so.
- On iPhone, Share > Add to Home Screen gives it an app icon.

## Login

One PIN, set with `NANNY_PIN` (4 to 8 digits). A phone that enters it stays logged in for a year. Changing the PIN logs every phone out. After 5 wrong PINs from one address, or 30 in total in an hour, the login waits before accepting more.

## Data

`$NANNY_DATA/days.json` holds the times and miles, keyed by date. Older days may have no `miles` key:

```json
{ "2026-11-24": { "in": "07:58", "out": "17:13", "miles": 12 } }
```

`$NANNY_DATA/changes.jsonl` gets a line for every change, with the time of the change and the day's times before and after. `$NANNY_DATA/secret` signs the login cookie. `$NANNY_DATA/mileage-rate.json` holds the saved mileage rate in cents and the dates it applies to.

## Running it

Node 24 or later runs the TypeScript directly, with no build step and no dependencies.

```sh
npm test
NANNY_PIN=1234 npm start          # http://127.0.0.1:3300
```

The app needs no `npm install`, but the formatter does. `npm install` turns on a pre-commit hook, `.githooks/pre-commit`. It runs `npm run format`, stages the fixes in files you staged in full, and stops the commit if `npm run check-format` still fails.

| Variable | Default | Meaning |
|---|---|---|
| `NANNY_PIN` | none, required | The login PIN |
| `HOST` | `127.0.0.1` | Address to listen on |
| `PORT` | `3300` | Port to listen on |
| `NANNY_DATA` | `./data` | Folder for the data files |

`deploy/` has the systemd unit, the nginx block and the deploy script used on the home server.
