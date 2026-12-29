export interface Step {
  name: string
  question: string
  detail: string
  /** Steps without a path are not built yet. */
  path?: '/' | '/habits'
}

export const STEPS: Step[] = [
  { name: 'Opponent', question: 'Who do we play next?', detail: 'Choose the team and the map.', path: '/' },
  { name: 'Habits', question: 'What do they usually do?', detail: 'See their favorite spots on a map.', path: '/habits' },
  { name: "What's next", question: 'What will they do next?', detail: "See which site they'll probably attack." },
  { name: 'Replay', question: 'Can we trust that?', detail: 'Watch it happen in a past round.' },
  { name: 'Game plan', question: 'How do we beat them?', detail: 'Print one page for practice.' },
]
