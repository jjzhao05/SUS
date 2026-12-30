/** What an ability is for, in the order coaches asked to see them. */
export const KINDS = ['traps', 'recon', 'smokes', 'stall', 'flashes', 'other'] as const
export type Kind = (typeof KINDS)[number]

export const KIND_LABEL: Record<Kind, string> = {
  traps: 'Traps',
  recon: 'Recon',
  smokes: 'Smokes',
  stall: 'Stall',
  flashes: 'Flashes',
  other: 'Other',
}

const BY_KIND: Record<Exclude<Kind, 'other'>, string> = {
  traps:
    'trapwire spycam alarmbot turret nanoswarm trademark rendezvous shear razorvine arc-rose sonic-sensor interceptor chokehold',
  recon: "recon-bolt owl-drone haunt prowler stealth-drone zero-point boom-bot neural-theft",
  smokes:
    "dark-cover sky-smoke nebula-dissipate ruse poison-cloud toxic-screen viper's-pit cove high-tide cascade cloudburst cyber-cage waveform blaze fast-lane",
  stall:
    'slow-orb barrier-orb barrier-mesh gravnet incendiary snake-bite hot-hands mosh-pit paint-shells frag-ment shock-bolt seize gravity-well nova-pulse fault-line aftershock relay-bolt trailblazer special-delivery guided-salvo storm-surge saturate m-pulse meddle lockdown steel-garden reckoning',
  flashes: 'flashpoint blindside curveball paranoia leer guiding-light dizzy flash-drive',
}

const KIND_OF = new Map(
  Object.entries(BY_KIND).flatMap(([kind, ids]) => ids.split(' ').map((id): [string, Kind] => [id, kind as Kind])),
)

/** New abilities the list doesn't know yet are "other", so they still show up. */
export const kindOf = (ability: string): Kind => KIND_OF.get(ability) ?? 'other'

/**
 * Things that stay where they are put before a round, and how many a player can have.
 * Players move them around while they wait, so only the last ones placed count.
 */
export const SETUP_LIMIT: Readonly<Record<string, number>> = {
  trapwire: 2,
  spycam: 1,
  alarmbot: 1,
  turret: 1,
  nanoswarm: 2,
  trademark: 1,
  rendezvous: 1,
  shear: 1,
  razorvine: 2,
  'sonic-sensor': 2,
  interceptor: 1,
  chokehold: 1,
  'barrier-mesh': 1,
  'poison-cloud': 1,
  'toxic-screen': 1,
}

/**
 * Abilities that go the way the player looks, so the direction says something.
 * Left out: anything placed on a map view (Astra, Brimstone, Omen, Clove, Tejo) or used on the player.
 */
const AIMED = new Set(
  (
    'trapwire spycam alarmbot turret trademark shear sonic-sensor chokehold ' +
    "recon-bolt owl-drone haunt prowler stealth-drone zero-point boom-bot toxic-screen high-tide cascade blaze fast-lane " +
    'slow-orb barrier-orb barrier-mesh gravnet snake-bite hot-hands incendiary mosh-pit paint-shells frag-ment shock-bolt seize ' +
    'fault-line aftershock relay-bolt trailblazer special-delivery saturate ' +
    'flashpoint blindside curveball paranoia guiding-light dizzy flash-drive ' +
    "hunter's-fury rolling-thunder nightfall showstopper annihilation wingman thrash undercut contingency convergent-paths"
  ).split(' '),
)

export const isAimed = (ability: string) => AIMED.has(ability)
