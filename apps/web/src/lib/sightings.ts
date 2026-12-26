import type { Sighting } from '@dronez/contract'

/** Adds or updates one sighting: what still needs a decision first, then the most recent. */
export function mergeSighting(list: readonly Sighting[], next: Sighting): readonly Sighting[] {
  return sortSightings([next, ...list.filter((s) => s.id !== next.id)])
}

export const sortSightings = (list: readonly Sighting[]): readonly Sighting[] =>
  [...list].sort(
    (a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.lastSeenAt - a.lastSeenAt,
  )

export const REVIEW_LABEL: Record<Sighting['status'], string> = {
  pending: 'Needs review',
  confirmed: 'Confirmed',
  rejected: 'Not this person',
}

/** What the vision model said, in one line, or null when there is nothing to add. */
export function assessmentText({ assessment: a }: Sighting): string | null {
  if (!a) return null
  const warnings = [
    ...(a.realPerson ? [] : ['may not be a real person']),
    ...(a.usable ? [] : ['too poor to compare']),
    ...a.issues,
  ]
  return [warnings.length > 0 ? `Picture: ${warnings.join(', ')}.` : 'Picture is clear.', a.scene].filter(Boolean).join(' ')
}
