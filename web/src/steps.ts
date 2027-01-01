export interface Step {
  name: string
  question: string
  detail: string
  path: '/' | '/habits' | '/next' | '/replay' | '/plan'
}

export const STEPS: Step[] = [
  { name: 'Opponent', question: 'Who do we play next?', detail: 'Choose the team and the map.', path: '/' },
  { name: 'Habits', question: 'What do they usually do?', detail: 'See where they set up, and what happens next.', path: '/habits' },
  { name: "What's next", question: 'What will they do next?', detail: "See which site they'll probably attack.", path: '/next' },
  { name: 'Replay', question: 'Can we trust that?', detail: 'Watch it happen in a past round.', path: '/replay' },
  { name: 'Game plan', question: 'How do we beat them?', detail: 'Print it for practice.', path: '/plan' },
]
