export interface Step {
  name: string
  question: string
  /** What the home page says about it. */
  detail: string
  path: '/' | '/habits' | '/sites' | '/replay' | '/plan'
}

export const STEPS: Step[] = [
  { name: 'Opponent', question: 'Who do we play next?', detail: 'Pick your next opponent. S.U.S. studies their past matches and shows what they usually do, where they’ll attack and how to beat them.', path: '/' },
  { name: 'Habits', question: 'What do they usually do?', detail: 'Habits shows where they use their abilities and where they hold with the Operator. The brighter the spot, the more often they use it.', path: '/habits' },
  { name: 'Sites', question: 'Which site will they attack?', detail: 'Sites shows how often they attack each site, when they get there, and which early abilities give it away.', path: '/sites' },
  { name: 'Replay', question: 'Can we trust that?', detail: 'Replay plays a past round on the map, so you can check the odds against what really happened. Keep scrolling to move the players.', path: '/replay' },
  { name: 'Game plan', question: 'How do we beat them?', detail: 'Game plan puts the answers on one page you can print for practice.', path: '/plan' },
]
