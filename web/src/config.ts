/** What the home page always shows. If the team never played the map, it shows the one they play most. */
export const EXAMPLE_TEAM = 'Cloud9'
export const EXAMPLE_MAP = 'haven'

/** Working name. To rename the app, change both of these and the <title> in index.html. */
export const APP_NAME = 'S.U.S.'
/** What the letters stand for. */
export const APP_FULL_NAME = 'Site Under Siege'

/** Distances and sizes are in game units. */
/** The heatmap is calculated on squares this small, then smoothed. */
export const HEAT_STEP = 60
/** How far one use or position spreads on the heatmap, and how far from the pointer still counts as "here". */
export const PLAYER_HEAT = { spread: 260, reach: 500 }
/** The home page's heatmap is drawn larger and softer. */
export const HOME_HEAT = { step: 120, spread: 360 }
/** The part of a round that the home page plays while the players show, and the line behind each attacker. In seconds of the game. */
export const HOME_ROUND = { seconds: 6.5, trail: 1 }
/** Length of the line that shows which way a player faced. */
export const FACING_LENGTH = 700
/** Every map lies within this distance of the origin. A few recorded positions are far outside it, which is an error. */
export const MAP_REACH = 25_000
export const MAP_PADDING = 500

export const SPOT_RADIUS = 1000
export const SPOT_COUNT = 3

/** The top spot needs at least this share before it is called a favorite. */
export const FAVORITE_SHARE = 0.15

/** A suggestion in the game plan needs this many rounds behind it, and a difference of this share. */
export const PLAN_ROUNDS = 5
export const PLAN_GAP = 0.1
/** How far apart wins and losses must be before an ability is named, in standard errors. Many abilities are compared, so chance alone passes a low bar. */
export const PLAN_CERTAINTY = 2.6

/** A habit is only called unusual when it differs from other teams by this much, and is this many standard errors away. */
export const UNUSUAL = { gap: 0.15, certainty: 4 }
/** Other teams need this many rounds with an ability before it is compared. */
export const LEAGUE_ROUNDS = 50

/** On Sites: an early ability is a sign of a site with this many rounds, this share above usual, and this many standard errors from the other rounds. */
export const SIGNS = { rounds: 5, gap: 0.15, certainty: 2 }
/** Sites warns about numbers from fewer rounds than this. */
export const FEW_ROUNDS = 15

export const RECENT_LIMIT = 4

export const JUMP = { size: 0.2, steps: 2, steady: 0.25 }
/** Smokes that are round clouds: how long they last, and how wide they are in game units. Close, but not exact for every game version. */
export const SMOKES: Readonly<Record<string, { seconds: number; size: number }>> = {
  'dark-cover': { seconds: 15, size: 820 },
  'nebula-dissipate': { seconds: 15, size: 820 },
  ruse: { seconds: 15, size: 820 },
  cove: { seconds: 15, size: 820 },
  cloudburst: { seconds: 3, size: 670 },
}
/** How long the icon of an ability stays above a player. */
export const CAST_SECONDS = 2.5
export const REASONS = { shown: 3, least: 0.02 }
/** How long a kill stays on the replay map, in seconds. */
export const KILL_SECONDS = 2.5
export const SPEEDS = [1, 2, 4] as const
