# BetLab: football stats betting research

Covers the Premier League, Championship, LaLiga, Bundesliga and Ligue 1.

**Live site:** https://joepbc08-creator.github.io/betlab/

**Data source:** ESPN's public football data by default (shots on target, fouls committed and won, corners, cards, saves, player stats, live scores and DraftKings odds). It works straight from any browser, so the hosted site needs no server. SofaScore is still available under Settings → Data source, but only through `node server.js` on your own computer, because SofaScore refuses requests from other websites.

## Run it (on your own computer)

1. Install Node.js 18+ (https://nodejs.org).
2. Put `index.html` and `server.js` in one folder.
3. Run:

```bash
node server.js
```

4. Open http://localhost:8787 and click **Scan fixtures**.

`server.js` serves the page and forwards requests to SofaScore with browser-like headers. You can also open `index.html` straight from disk, which calls SofaScore directly from your browser. If SofaScore refuses that, use the server.

SofaScore blocks most cloud and datacenter IPs, so run this from a home or mobile connection.

## Use it on any device (phone, tablet, laptop)

**Option A: host it online (works anywhere).** Upload `index.html`, `manifest.json` and the three `icon-*.png` files to any static web host (HostingVibe, Hostinger, GitHub Pages, Netlify). Each device's browser fetches SofaScore directly over its own home or mobile connection, so no server is needed. Then on your phone:
- iPhone: open the link in Safari → Share → **Add to Home Screen**.
- Android: open it in Chrome → ⋮ → **Install app** / **Add to Home screen**.

**Option B: phones on your home Wi-Fi.** Run `node server.js` on your computer. It prints a line such as `on your Wi-Fi: http://192.168.1.20:8787`. Open that address on any phone or tablet on the same Wi-Fi.

Bets and settings are saved in each device's browser. To move them to another device, use **Settings → Export bets / Import bets**.

## Tipsters, racing and bookmaker prices

- **Daily picks** tab: today's recommended bets. It combines model value bets, tipster picks from **freesupertips** and **Andy's Bet Club**, the best model bet builders, and rated horses. Every pick gets a difficulty: **Easy** (about 55%+ chance), **Medium** (30–55%), **Hard** (12–30%) or **Almost impossible** (under 12%). Almost-impossible longshots are hidden unless the model sees value in them or more than one tipster backs them. Each tipster pick is checked by the model where it covers the league and market, and shows a short excerpt of the tipster's reasoning with a link to the full write-up.
- **Racing** tab: every UK and Irish race from Sporting Life, with form, jockey and trainer, odds moves (backed / drifting), the Sporting Life verdict and tipster picks. Horses get an **A / B / C** rating, a predicted top 3 and each-way picks for horses at 5/1 or bigger. Horse bets (win or each way) settle themselves when results come in.
- **bet365 prices**: the site compares against **bet365 only** by default. bet365 has no public price feed, so BetLab collects the bet365 prices that freesupertips (about 2–3 per match in its match previews) and Andy's Bet Club quote. They are matched to the model's markets, so you see bet365 price, model chance, edge and last-5 record side by side. For any market without a quoted price, the "bet at X+" figure is the lowest bet365 price worth taking. Settings → "Prices to compare against" switches to the best price from any bookmaker.
- **Other bookmakers (optional)**: a free key from https://the-odds-api.com in Settings adds Sky Bet, Paddy Power, Betfair and others for match result and goals, shown as reference only. The key stays in your browser only.
- **Last 5 games**: every market shows how often it would have won in each team's last 5 matches (H 4/5 · A 3/5) or the player's last 5 appearances. Top picks has a "Landed in 4+ of the last 5" list.
- **Player props**: shots, shots on target, anytime goalscorer, to be carded, fouls committed and fouls won, with a player table (last 5 appearances) on every match.
- **Day and kick-off filters**: pick All days, Today, Tomorrow or a weekday, and sort by kick-off (earliest first, default) or best value. Works on Top picks, Daily picks, Fixtures and Racing.
- Tips and racecards come from a free scheduled GitHub Actions job (`.github/workflows/fetch-data.yml`) that runs every 30 minutes and publishes JSON to the `data` branch. Run it by hand from the repo's **Actions** tab.

## What it does

| Tab | What you get |
|---|---|
| **Top picks** | Value singles (model vs bookmaker odds, edge %, Kelly stake), bet builders (Safe / Medium / Long shot) and the strongest stat legs |
| **Fixtures & research** | Each match's projected goals, shots on target, shots, corners, fouls committed and won, cards and GK saves; every market's probability and fair odds; each team's last matches (for–against) |
| **Live** | Live scores and stat bars for your leagues; your bets on each match marked WINNING / LOSING leg by leg |
| **My bets** | Auto-settled WON / LOST / VOID, live progress such as "5 / 8.5 SoT", P/L, ROI, strike rate, money at risk, model-expected profit, cumulative profit chart, export/import |

Markets: 1X2, double chance, BTTS, goals O/U, match and team totals for SoT / corners / fouls / fouls won / cards / saves, "team with most" (SoT, corners, fouls, cards), and player props (1+/2+ shots on target, fouls committed, fouls won).

## The model

1. **Data.** Each team's last 8 league matches (weighted toward recent games) from ESPN (or SofaScore): match statistics plus per-player stats. Finished matches are cached in the browser.
2. **Projection.** Expected stat = league average × (team's rate ÷ league avg) × (opponent's concession rate ÷ league avg) × home advantage. Small samples are pulled toward the league average.
3. **Simulation.** 10,000 simulated matches each. Goals come from shots on target × conversion, so SoT, goals and saves stay consistent. A shared tempo factor drives fouls and cards, and a shared openness factor drives shots and corners. Player props come from each player's share of the team's shots and fouls.
4. **Bet builders.** Legs are priced jointly over the same simulations, so correlation is counted. Builders use one leg per theme (goals / shots / discipline / corners) to avoid stacking duplicates, for example "A fouls won" = "B fouls committed".
5. **Value.** Where the feed lists odds (ESPN: 1X2 and match goals; SofaScore: also BTTS and corners), the model is blended with the bookmaker's margin-free price (adjustable "model trust"). A bet is flagged only when the edge is ≥ 5%.

## Read this before staking real money

- Nothing guarantees profit. The edge in betting is small, and a +5% edge still has long losing streaks.
- A bet is only profitable at odds **above** the fair odds. Use the "Bet at X+" price as your minimum and shop between bookmakers.
- The model doesn't know about injuries, suspensions, rotation or new managers. Rescan about 1 hour before kick-off, when lineups are confirmed (XI CONFIRMED tag).
- Paper-trade first: click **Track all as 1u paper bets** for a few weeks and check the Model paper bets ROI.
- Bookmaker card markets often count reds as 2 cards. BetLab counts yellow cards.
- 18+. Gamble responsibly: BeGambleAware.org.

## Tipster record
`scripts/tipster-record.mjs` runs with every data update. It saves each football tip from freesupertips and Andy's Bet Club the first time it appears (always before kick-off), settles it from ESPN results, and keeps the record in `tipsters.json` on the `data` branch. The **Tipster record** tab shows win %, profit at £5 a tip, ROI, and splits by tip type and price.
