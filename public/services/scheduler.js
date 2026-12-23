const intervals = [1, 3, 7, 14, 30];
export function nextReviewDate(level = 0, from = new Date()) {
  const date = new Date(from); date.setDate(date.getDate() + intervals[Math.min(Math.max(0, level), intervals.length - 1)]);
  return date.toISOString().slice(0, 10);
}
