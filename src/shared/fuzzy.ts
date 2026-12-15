export function scoreText(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((word) => word.startsWith(q))) return 600 - t.length;
  const index = t.indexOf(q);
  if (index >= 0) return 400 - index;
  let cursor = 0;
  let score = 200;
  for (const char of q) {
    const next = t.indexOf(char, cursor);
    if (next < 0) return 0;
    score -= next - cursor;
    cursor = next + 1;
  }
  return Math.max(1, score);
}
