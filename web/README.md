# SUS web app

Scouting reports for VALORANT coaches, for Category 1 of the hackathon. It combines both blueprints: utility placement and the Operator profiler.

1. **Opponent:** pick a team, a map and how many matches to use. The map behind the form shows that team's real matches: scrolling moves from their habits to the site odds, a past round and the game plan. Before you pick a team it shows Cloud9 on Haven as an example.
2. **Habits:** a map you can zoom, with the exact spots they repeat for abilities and the Operator, and a timeline of when. Click a spot to see every use, the score at the time and the rounds. The Odin and other filters are under "More", and the other cards and the round list under "More details".
3. **What's next:** which site they usually attack, early abilities that hint at it, how often they switch sites, and how often the model is right.
4. **Replay:** plays one of their past attack rounds, with the model's odds for each site, the reasons when the odds jump, and where they really went.
5. **Game plan:** one page for both sides, with suggestions and the numbers behind each. It shows what sets the team apart from all others, and whether their habits held in their latest match. It prints on two pages.

What each view answers:

| Question | Where |
| --- | --- |
| Where do they put their traps before the round? | Habits, Traps, Setup |
| When do they use it, and at what score? | Habits, click a spot |
| Where does their Operator hold, and when? | Habits, Operator, More details, "When they're there" |
| Does the Operator move between players? | Habits, Operator, More details, "Operator by match" |
| Is this normal, or just them? | "Other teams" next to every top spot |
| Does their Operator play forward? | Habits, Operator, Defense, More details, "Plays forward" |
| Do these habits last? | Game plan, "Did it hold in their last match?" |
| Which rounds is this based on? | Habits, More details, "Rounds" |
| Where are they weakest? | Game plan |
| Which site will they attack? | What's next |
| What gives it away early? | What's next, "Early signs" |
| Do they show up at one site and attack another? | What's next, "Switches" |
| Can we trust the model? | What's next, then Replay |
| Why did the odds change? | Replay, big moments |

## Run it

You need Node 24 or newer, and the match data (next section).

```
cd web
npm install
npm run maps
npm run events
npm run league
npm run dev
```

Open http://127.0.0.1:5173.

## Get the data

The app reads `data/export/` in the root of this repo. Git ignores that folder, so a fresh clone doesn't have it.

1. Download the GRID data as described in the [main README](../README.md).
2. From the root of the repo, in a Python environment with `requirements.txt` installed:

```
python build_dataset.py
python habits.py --all
python replays.py --per-team 10
```

This writes `teams.json`, `maps.json` and `habits/<team id>.json`, then `rounds.json` and `rounds/<round id>.json` for the Replay page. The replays need the trained model and take a few hours. What's next also reads `odds/<team id>.json`. Those files come with the full export; the script that makes them (`odds.py`) isn't in this branch.

3. From `web/`, run `npm run maps`. It traces the walls and plant zones from where players walked and planted in `data/processed/`, and writes `data/export/map-shapes.json`. Run it again whenever the export changes. Without that file the app still works, but shows a plain grid.

4. From `web/`, run `npm run events`. It takes about a minute and reads what the Python export leaves out from the match events: traps placed before the round, abilities and Operator hits after the plant, the Odin, patches, agents, and where players stood when an Operator hit them, and how everyone moved in the rounds with a replay. It writes `data/export/extras/`, `data/export/tracks/` and `data/export/operator-targets.json`. Without them the app still works, with fewer filters and choppier replays. Run it again when `rounds.json` changes.

5. From `web/`, run `npm run league`. It joins all teams into one file per map in `data/export/league/`, so a team can be compared with the others. Run it after step 4.

## Make the online demo

`npm run demo` puts the app and its data in `data/demo/`, ready for a static host. It uploads nothing. To try it: `npx vite preview --outDir ../data/demo`.

The folder only has files made by our own scripts. The organizers allow showing those in a demo, but not GRID's original files. Links like `/habits` need to open `index.html`; the folder has the setting for Vercel.

## The data is licensed

- Never commit anything from `data/`, and never put GRID's original files online.
- The dev server reads the files from `data/export/` and only accepts connections from this computer.
- `npm run build` never includes match data, so a build on its own shows "Data not found".
- Tests use made-up data only.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with the data |
| `npm run maps` | Builds the map shapes |
| `npm run events` | Adds setups, after-plant data, the Odin, patches, agents and movement in replays |
| `npm run league` | Joins all teams, to compare one with the rest |
| `npm run backtest` | Checks for every team whether earlier habits came back in the next match |
| `node scripts/get-agents.ts` | Downloads the agent pictures again, for new agents (macOS) |
| `node scripts/get-abilities.ts` | Downloads the ability and Operator icons again, for new agents (macOS) |
| `npm run demo` | Builds the online demo into `data/demo/` |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks types |
| `npm run build` | Checks types and builds to `web/dist` |

## Where things are

- `src/config.ts`: the app name, and every threshold and distance rule
- `src/data/source.ts`: the only place that loads data
- `src/lib/`: all calculations, without React
- `src/lib/abilities.ts`: which abilities are traps, recon, smokes, stall or flashes
- `src/lib/extras.ts`: joins the two data files of a team
- `src/lib/outcomes.ts`: win rates, sites, time windows and who carries a weapon
- `src/lib/league.ts`: compares a team with all others
- `src/lib/backtest.ts`: checks habits against the latest match
- `src/lib/replay.ts`: playback, big moments and the reasons behind them
- `src/lib/motion.ts`: where each player is at any moment of a replay
- `src/lib/route.ts`: finds the way around walls
- `src/lib/next.ts`: the site signs, switches and model check on What's next
- `src/lib/plan.ts`: the suggestions in the game plan
- `src/lib/coords.ts`: the one function that turns game positions into screen positions
- `src/lib/callouts.ts`: location names, from the public list at valorant-api.com
- `src/lib/labels.ts`: places the names on the floor without overlaps
- `src/lib/traceMap.ts`: turns recorded positions into walls, boxes and plant zones
- `src/components/Picker.tsx`: every dropdown. Pins are kept in the browser by `src/lib/pins.ts`
- `server/matchData.ts`: serves `data/export` at `/data`, read-only
- `scripts/build-map-shapes.ts`: builds the map shapes
- `scripts/build-events.ts`: reads the match events

SUS (Site Under Siege) is a working name. To change it, edit `APP_NAME` and `APP_FULL_NAME` in `src/config.ts` and the `<title>` in `index.html`.

## How the numbers work

- **When:** Setup is before the round starts. Players move their traps around while they wait, so only the last ones each player placed count.
- **Positions:** where the player stood. They are worked out between two recorded moments, so they are less exact while a player moves. Only smokes and walls have an estimate of where they landed. The exact spots for smokes and the "Landed" view use it, and the page says it is an estimate.
- **Exact spots:** the same ability, cast from within 30 cm (1 meter for the Operator). Abilities with a direction must also face within 2 degrees and aim within 3 degrees as high. A badge needs 3 rounds. Smokes are grouped by where they landed instead. Zoomed out, uses of the same ability within 8 meters, or 16 at the same location name, are added up.
- **Usual time:** the middle half of the uses. Over more than 30 seconds, it says "No set time".
- **By score:** the score comes from the earlier rounds of the same match. If a round is missing from the data, the score is unknown.
- **Weapon positions:** from the start of the round to the plant, for players who started the round with the weapon. Hits and kills cover the whole round.
- **When they're there:** out of the rounds in which someone with the weapon was alive in that part of the round, how many had them at that spot.
- **Other teams:** the same spot, side and ability, for every other team in the data on that map. The share is out of rounds in which the ability was used at all, so teams with other agents don't lower it. It includes all their matches and patches.
- **What sets them apart:** at least 15 points and 4 standard errors above the other teams.
- **Plays forward:** each part of the map counts as attackers' ground if more attackers than defenders are there in the first 30 seconds, over all matches. A round counts when a defender takes the weapon there at any time before the plant.
- **Did it hold in their last match:** top spots are found without the latest match and then counted in it. Over all teams with their last five matches per map, the spots came back in 44% of rounds, and other teams were at the same spots in 35%.
- **Usual:** all rounds of the same team, map, side and matches.
- **Game plan:** a site is only suggested with at least 5 rounds and a 10 point difference. An ability is only named when losses and wins differ by 2.6 standard errors. It shows that the two go together, not that one causes the other. The limits are in `src/config.ts`.
- **Last 5:** the five most recent matches in which the team played that map.
- **Top spots in the game plan:** the busiest 10 meter circles on the map that don't overlap. Each round counts once per spot. Each is named after the closest location name in the game.
- **Heatmap:** each use spreads out as a soft dot, and colors compare every place with the busiest one. Point at the map to count what is within 500 units.
- **Operator heatmap:** each player counts once per round in the same place. The spot list counts each round once per spot.
- **Operator hits:** only shots that hit someone, with a line from the shooter to that player. A few hits with a recorded position far off the map are left out. The data has no misses. The Odin only shows kills.
- **Most likely site:** counts of the site attacked in each attack round. No model is involved. Rounds in which they never reached a site are left out.
- **Early signs:** abilities in the first 20 seconds, grouped by ability and closest site. Smokes and walls use the estimated landing spot, everything else the player's position. A sign needs 5 rounds, 15 points above usual and 2 standard errors from the other rounds. Many abilities are compared, so some signs are chance.
- **Switches:** they show up at one site (`next_site` in the odds files), then attack another.
- **Can we trust the model?** The model's top site, not counting "nowhere", against where they showed up next, at every mid-round moment before a show-up. Only matches the model never saw count, when there are any. Otherwise the page says that the model learned from them.
- **Replay odds:** the chance that the attackers show up next at each site, updated every 2 seconds. While it plays, the bars slide from one update to the next. Paused, they show the latest update.
- **Movement in replays:** the match events say where everyone is every 1 to 2 seconds, sometimes less often. Players pass through each of those real positions at the right time. The path in between is the shortest way around the walls, so it is a guess. Someone who covers more ground than anyone can run fades out and in again, as after a teleport. A few events arrive late with old positions and are skipped.
- **Player cards:** the bar and the percentage are the player's share of all uses shown. For the Operator and the Odin, they are the share of all rounds in which the player started with it.
- **End of a replay:** the round plays until it is won. The odds stop earlier, around the plant, and the last ones stay on screen.
- **Kills:** a white ring around the killer, a cross over the player who died, and a list with the weapon under the map. There is no line between them: the map only shows where players can walk, not what blocks a shot.
- **Big moments:** a site's odds moved at least 20 points within 4 seconds. The limits are in `src/config.ts`.
- **Reasons for a jump:** how much each sign added after the jump, minus before it. With every reason saved, they add up to the whole jump. "What's usual at this time" is the part that comes from the clock alone.
- **Reasons when paused:** compared with the usual odds on that map at that time. They show what the model used, not why the team went there. The small text under a reason comes from the match data, not from the model.
- **What defenders knew:** shows what the model had. "Everyone", with all ten players and the spike, is the view the replay starts in. Here, attackers only where they last traded damage, about where smokes and walls landed, and the names of other abilities without a place. Real defenders also hear and see players, which the data doesn't have. Gray faces are old sightings, not where someone is now. When the odds stop, everyone is shown.
- **Early call:** one site is at 80% or more while at least half of the living attackers are still over 40 m from it. In test matches the model was right in 64% of those moments, against 42% for the map's usual site. About 1 in 5 rounds has one.
- **Fair test or not:** each replay says whether the model learned from that round. Only rounds it never saw show how good it is.
- **Only recorded data:** the export also has landing estimates for some abilities. Habits, the replays and What's next use them, and label them as estimates. The app can show which way the player aimed, for abilities that go that way.

## Data sources

- Match data: GRID and Cloud9, from the hackathon's data repo
- Location names, agent pictures and ability icons: valorant-api.com. The pictures and icons belong to Riot Games. They are in `src/assets/agents/` and `src/assets/abilities/`, so the app doesn't load them from that site

## Fonts

Inter, under the SIL Open Font License, installed through Fontsource.
