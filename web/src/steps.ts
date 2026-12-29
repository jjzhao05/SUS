export interface Step {
  name: string
  question: string
  detail: string
  /** Steps without a path are not built yet. */
  path?: '/' | '/habits' | '/replay' | '/plan'
}

/** Thumbnails are drawn by position in this list, so keep the order. */
export const STEPS: Step[] = [
  { name: 'Opponent', question: 'Who do we play next?', detail: 'Choose the team and the map.', path: '/' },
  { name: 'Habits', question: 'What do they usually do?', detail: 'See where they set up, and what happens next.', path: '/habits' },
  { name: "What's next", question: 'What will they do next?', detail: "See which site they'll probably attack." },
  { name: 'Replay', question: 'Can we trust that?', detail: 'Watch it happen in a past round.', path: '/replay' },
  { name: 'Game plan', question: 'How do we beat them?', detail: 'Print it for practice.', path: '/plan' },
]

/** What people can use today. */
export const READY = STEPS.flatMap((step, art) => (step.path ? [{ ...step, path: step.path, art }] : []))
