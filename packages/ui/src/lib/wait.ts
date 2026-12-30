/** A retry time as people read it: whole minutes, or whole hours from two hours, rounded up. */
export function minutes(seconds: number) {
  if (seconds >= 7200) return `${Math.ceil(seconds / 3600)} hours`;
  const count = Math.max(1, Math.ceil(seconds / 60));
  return count === 1 ? "1 minute" : `${count} minutes`;
}
