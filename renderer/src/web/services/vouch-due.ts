export const REMIND_AFTER_MS = 60 * 60 * 1000;

// Purchases old enough to ask about and still open for a rating, the newest first.
export function dueReminders<T extends { askedAt: number; until: number }>(list: readonly T[], now: number): T[] {
  return list.filter((r) => now - r.askedAt >= REMIND_AFTER_MS && now < r.until).sort((a, b) => b.askedAt - a.askedAt);
}

// The card on the screen: one at a time, and a newer purchase does not take the place of the one being rated.
export const cardFor = <T extends { id: number }>(waiting: readonly T[], showing: number): T | undefined => waiting.find((r) => r.id === showing) ?? waiting[0];
