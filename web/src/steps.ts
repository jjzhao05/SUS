export interface Step {
  name: string
  path: '/habits' | '/sites' | '/replay' | '/plan'
}

export const STEPS: Step[] = [
  { name: 'Utility and Operator', path: '/habits' },
  { name: 'Sites they attack', path: '/sites' },
  { name: 'Watch rounds', path: '/replay' },
  { name: 'How to beat them', path: '/plan' },
]
