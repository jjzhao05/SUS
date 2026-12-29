/** Text for a share, or a dash when there is nothing to divide by. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return '–'
  const value = (part / whole) * 100
  if (value > 0 && value < 1) return '<1%'
  if (value < 100 && value > 99) return '99%'
  return `${Math.round(value)}%`
}

/** "34 of 1,083" */
export const outOf = (part: number, whole: number) => `${part.toLocaleString('en-US')} of ${whole.toLocaleString('en-US')}`
