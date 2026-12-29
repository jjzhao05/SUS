# SUS web app

Scouting reports for VALORANT coaches. Pick an opponent and a map, then see where they use abilities and hold with the Operator.

Two of five steps are built: **Opponent** and **Habits**. What's next, Replay and Game plan are marked "Coming soon".

## Run it

You need Node 24 or newer, and the match data (next section).

```
cd web
npm install
npm run maps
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
```

This writes `teams.json`, `maps.json` and `habits/<team id>.json`.

3. From `web/`, run `npm run maps`. It traces the walls and plant zones from where players walked and planted in `data/processed/`, and writes `data/export/map-shapes.json`. Run it again whenever the export changes. Without that file the app still works, but shows a plain grid.

4. From `web/`, run `npm run targets`. It reads where players stood when an Operator shot hit them, and writes `data/export/operator-targets.json`. Without that file the map only shows the shooters.

## The data is licensed

- Never commit, upload or publish anything from `data/`, or anything made from it. That includes screenshots, map shapes and test fixtures.
- The dev server reads the files from `data/export/` and only accepts connections from this computer.
- `npm run build` never includes match data, so a build on its own shows "Data not found".
- Tests use made-up data only.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with the data |
| `npm run maps` | Builds the map shapes |
| `npm run targets` | Finds who was hit by each Operator shot |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks types |
| `npm run build` | Checks types and builds to `web/dist` |

## Where things are

- `src/config.ts`: the app name, and every threshold and distance rule
- `src/data/source.ts`: the only place that loads data
- `src/lib/`: all calculations, without React
- `src/lib/coords.ts`: the one function that turns game positions into screen positions
- `src/lib/callouts.ts`: location names, from the public list at valorant-api.com
- `src/lib/labels.ts`: places the names on the floor without overlaps
- `src/lib/traceMap.ts`: turns recorded positions into walls, boxes and plant zones
- `src/components/Picker.tsx`: every dropdown. Pins are kept in the browser by `src/lib/pins.ts`
- `server/matchData.ts`: serves `data/export` at `/data`, read-only
- `scripts/build-map-shapes.ts`: builds the map shapes

SUS (Site Under Siege) is a working name. To change it, edit `APP_NAME` and `APP_FULL_NAME` in `src/config.ts` and the `<title>` in `index.html`.

## How the numbers work

- **Coverage:** the export stops at the spike plant, so nothing after a plant is counted.
- **Last 5:** the five most recent matches in which the team played that map.
- **Top spots:** the busiest circles on the map that don't overlap. Each is named after the closest location name in the game.
- **Heatmap:** each use spreads out as a soft dot, and colors compare every place with the busiest one. Point at the map to count what is within 500 units.
- **Operator heatmap:** each player counts once per round in the same place. The spot list counts each round once per spot.
- **Operator hits:** only shots that hit someone, with a line from the shooter to that player. A few hits with a recorded position far off the map are left out. The data has no misses.
- **Only recorded data:** the export also has landing estimates for some abilities. The app doesn't show them, because the match data has no real landing positions. It can show which way the player faced instead.

## Fonts

Silkscreen and Inter, both under the SIL Open Font License, installed through Fontsource.
