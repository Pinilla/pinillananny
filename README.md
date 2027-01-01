# pinillananny

A weekly time sheet for a nanny. The nanny taps "I'm here!" on arriving and "I'm leaving!" on going, and enters any miles driven. The page totals the week's hours to the hundredth, and the week's miles with their pay in dollars. Tap the hours total to copy the hours, and the miles total to copy the mileage pay, then paste them into your payroll service. The bottom of the page keeps the PTO balance and the PTO used each week.

## Set it up with Claude

Install [Claude Code](https://claude.com/claude-code), open it in an empty folder, and paste this prompt. On Windows, run Claude Code inside WSL.

```text
Set up pinillananny from https://github.com/Pinilla/pinillananny on this computer for me.
Read its README first. Ask me when a step needs a choice, and ask before you
install system software, change the firewall or use sudo.

1. Check that git and Node 24 or later are installed. If not, help me install them. Clone the repo.
2. Run `npm install`, then `npm test`. Stop and tell me if a test fails.
3. Have me put two lines, `NANNY_PIN=` for the nanny and `NANNY_ADMIN_PIN=` for the parents, in a file named `.env` myself, so the PINs stay out of this chat. Each is 4 to 8 digits, and they must be different. Check that git ignores the file, and add it to `.git/info/exclude` if it doesn't. Then start the app with `node --env-file=.env src/server.ts`.
4. Check that http://127.0.0.1:3300 answers, and have me open it. Set PORT if something else uses 3300.
5. Ask how I want to open it, and set up only that:
   - Only on this computer. This already works.
   - From other devices on my home network. Set HOST=0.0.0.0, allow the port in the firewall for the local network only, and give me the address to open.
   - From anywhere. Keep HOST=127.0.0.1 and put a reverse proxy with HTTPS in front, on a domain I own. deploy/ has an example systemd unit and nginx block. Replace the example.com names, the certificate paths and the path to Node.
6. Ask if it should start when the computer starts, and set that up if I say yes.
7. Finish by telling me the address, how to stop, start and update it, and what to back up.

Things to know:
- Copying a total with a tap needs HTTPS, except on the computer that runs the app. Tell me this before I pick how to open it.
- Mileage pay uses the US rate from the IRS. The first time, the page offers a "Get the new rate" button.
- Anyone with either PIN can change any day and the PTO used in any week. Only the admin PIN can change the PTO balance.
- What to back up: the `data` folder, or wherever NANNY_DATA points.
```

## Using it

- The week runs Monday to Sunday. The arrows move between weeks.
- "I'm here!" and "I'm leaving!" fill in today's times from the phone's clock. If today already has a time, the page asks before replacing it.
- Any time on any day can be typed or changed by hand. Changes save as soon as a field loses focus.
- "Clear" under a day's date deletes that day's times and miles, after asking first. It shows only on days that have something entered.
- A day counts toward the total only when it has both times and "Left" is after "Arrived". The page lists any day that's missing a time.
- The total adds up whole minutes first and rounds once at the end. A day's own hours are rounded on their own, so the day figures can add up to 0.01 more or less than the total. The total is the accurate one.
- Miles per day can have decimals and are rounded to the hundredth. Days with no miles count as 0.
- Mileage pay is the week's miles times the saved IRS business mileage rate, rounded to the cent. It shows under the miles and changes as soon as miles change.
- The saved rate has the dates it applies to. After its last day, a banner says the rate ran out, with a "Get the new rate" button. The button asks a free, open-source service ([irs-mileage-rate-per-diem-mcp](https://github.com/theluckystrike/irs-mileage-rate-per-diem-mcp)) for today's rate and saves it with its dates, and the pay updates. The service is asked only when someone taps that button.
- If that check fails, or the service has no rate for today, a red banner says the mileage integration is broken, and pay keeps using the last saved rate. The banner stays until the rate is set by hand: `node src/set-mileage-rate.ts <cents> <from> <through>`, for example `node src/set-mileage-rate.ts 78 2027-01-01 2027-12-31`, with `NANNY_DATA` set as for the server. The page picks it up without a restart.
- "PTO hours this week" holds the PTO for the whole week, as one number. Change it from 8 to 16 for a second day off. The hours come off the PTO balance below it, which can go under 0. PTO stays out of the hours total and has its own "Copy" button.
- PTO entered for a later week comes off the balance right away.
- "PTO history" lists every week with PTO and every change to the balance, newest first.
- Someone logged in with the admin PIN also gets "Change balance", which sets the balance to a new number. The balance starts at 0 and changes only by hand and by PTO used.
- With the two PTO settings below, admins get a reminder to pay out unused PTO. It appears three weeks before the yearly renewal date, with the balance and the hours of new PTO due that day. It stays until an admin taps "Done", and comes back the next year. The app doesn't change the balance itself.
- On iPhone, Share > Add to Home Screen gives it an app icon.

## Login

There are two PINs, each 4 to 8 digits. `NANNY_PIN` is the nanny's. `NANNY_ADMIN_PIN` is for the parents, and it can also change the PTO balance. Without an admin PIN the app still runs, but nobody can change the balance. A phone that enters a PIN stays logged in for a year. "Log out" at the bottom of the page lets a phone switch to the other PIN. Changing a PIN logs out every phone that used it. After 5 wrong PINs from one address, or 30 in total in an hour, the login waits before accepting more.

## Data

`$NANNY_DATA/days.json` holds the times and miles, keyed by date. Older days may have no `miles` key:

```json
{ "2026-11-24": { "in": "07:58", "out": "17:13", "miles": 12 } }
```

`$NANNY_DATA/pto.json` holds the PTO hours used, keyed by the week's Monday, and every change to the balance. The app adds up the balance from those:

```json
{
  "weeks": { "2026-11-23": 16 },
  "balanceChanges": [{ "at": "2026-11-20T15:00:00.000Z", "from": 0, "to": 80 }]
}
```

`$NANNY_DATA/pto-payout.json` holds the last renewal date whose payout is done.

`$NANNY_DATA/changes.jsonl` gets a line for every change to a day or to a week's PTO, with the time of the change, the values before and after, and whether the nanny or an admin made it. `$NANNY_DATA/secret` signs the login cookie. `$NANNY_DATA/mileage-rate.json` holds the saved mileage rate in cents, the dates it applies to, and `"broken": true` after a failed check.

## Running it

Node 24 or later runs the TypeScript directly, with no build step and no dependencies.

```sh
npm test
NANNY_PIN=1234 NANNY_ADMIN_PIN=5678 npm start          # http://127.0.0.1:3300
```

The app needs no `npm install`, but the formatter does. `npm install` turns on a pre-commit hook, `.githooks/pre-commit`. It runs `npm run format`, stages the fixes in files you staged in full, and stops the commit if `npm run check-format` still fails.

| Variable | Default | Meaning |
|---|---|---|
| `NANNY_PIN` | none, required | The nanny's PIN |
| `NANNY_ADMIN_PIN` | none | The parents' PIN |
| `NANNY_PTO_RENEWS` | none | The next date new PTO is granted, like `2027-03-15`. It repeats every year. Turns on the payout reminder |
| `NANNY_PTO_YEARLY_HOURS` | none | The hours granted on that date. Required with `NANNY_PTO_RENEWS` |
| `HOST` | `127.0.0.1` | Address to listen on |
| `PORT` | `3300` | Port to listen on |
| `NANNY_DATA` | `./data` | Folder for the data files |

`deploy/` has an example systemd unit, nginx block and deploy script for a Linux server. They expect Node in `/opt/node`, the app in `/opt/pinillananny` and a system user named `pinillananny`. The unit reads the PINs from `/etc/pinillananny.env`.
