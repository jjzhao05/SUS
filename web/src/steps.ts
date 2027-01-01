export interface Step {
  name: string
  path: '/habits' | '/sites' | '/replay' | '/plan'
}

export const STEPS: Step[] = [
  { name: 'Habits', path: '/habits' },
  { name: 'Sites', path: '/sites' },
  { name: 'Replay', path: '/replay' },
  { name: 'Game plan', path: '/plan' },
]
