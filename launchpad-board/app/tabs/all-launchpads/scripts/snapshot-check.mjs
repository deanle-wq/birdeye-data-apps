// What makes a new build unfit to replace the saved snapshot. An empty list means it may be saved.
const MIN_SHARE = 0.5; // launches, graduations and volume per day must reach half of the saved snapshot's

const perDay = (snapshot, key) =>
  snapshot.rows.reduce((total, row) => total + (row.daily[key] || []).reduce((a, b) => a + b, 0), 0) / (snapshot.meta.days.length || 1);

export function snapshotProblems(next, old) {
  const problems = [];
  const down = Object.entries(next.meta.providers || {}).filter(([, state]) => state !== "ok").map(([id]) => id);
  if (down.length) problems.push(`coin list not reached: ${down.join(", ")}`);
  if (!next.rows.length) problems.push("no launchpad rows");
  if (!next.chain.days.length) problems.push("no daily chain totals");
  if (!old) return problems;
  const have = new Set(next.rows.map((row) => row.id));
  const lost = old.rows.map((row) => row.id).filter((id) => !have.has(id));
  if (lost.length) problems.push(`launchpads missing: ${lost.join(", ")}`);
  for (const [key, name] of [["launches", "launches"], ["grads", "graduations"], ["volume", "volume"]]) {
    const before = perDay(old, key);
    const now = perDay(next, key);
    if (before > 0 && now < before * MIN_SHARE) problems.push(`${name} per day fell from ${Math.round(before)} to ${Math.round(now)}`);
  }
  return problems;
}
