'use strict';
// Synthetic contract only. Never imported by the application.
const DAY = 86_400_000;
const dayMs = (day) => {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const ms = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
};
const shift = (day, offset) => new Date(dayMs(day) + offset * DAY).toISOString().slice(0, 10);

function syntheticReport({ start, today, covered, daily, logins, eligibleFirstSeen, days = 30 }) {
  if (!Number.isFinite(dayMs(start)) || !Number.isFinite(dayMs(today)) || start > today ||
      !Number.isInteger(days) || days < 1 || days > 30) throw new RangeError('Invalid report window');
  const originals = new Map(), attendance = new Map(), cohorts = new Map();
  const earliest = shift(today, -(days - 1));
  const usable = (day) => Number.isFinite(dayMs(day)) && day >= start && day <= today && covered.has(day);
  const append = (map, day, id) => {
    if (!map.has(day)) map.set(day, new Set());
    map.get(day).add(id);
  };
  for (const { day, id } of logins) if (usable(day) && id) append(attendance, day, id);
  for (const [id, day] of eligibleFirstSeen) {
    if (usable(day) && attendance.get(day)?.has(id)) append(cohorts, day, id);
  }
  for (const { day, id, type, serverCommitted, replay } of daily) {
    if (!usable(day) || !id || serverCommitted !== true || replay !== false || !['start', 'completion'].includes(type)) continue;
    if (!originals.has(day)) originals.set(day, [new Set(), new Set()]);
    originals.get(day)[type === 'start' ? 0 : 1].add(id);
  }
  const rows = [];
  for (let day = earliest; day <= today; day = shift(day, 1)) {
    const coverage = !usable(day) ? 'unmeasured' : day === start || day === today ? 'partial' : 'covered';
    const [starts = new Set(), completed = new Set()] = originals.get(day) ?? [];
    const size = cohorts.get(day)?.size ?? 0;
    const returns = (offset) => {
      const target = shift(day, offset);
      if (coverage !== 'covered' || target >= today || !usable(target)) return null;
      const seen = attendance.get(target) ?? new Set();
      return { eligible: size, returned: [...(cohorts.get(day) ?? [])].filter((id) => seen.has(id)).length };
    };
    rows.push({ day, coverage, starts: coverage === 'unmeasured' ? null : starts.size,
      completions: coverage === 'unmeasured' ? null : [...completed].filter((id) => starts.has(id)).length,
      d1: returns(1), d7: returns(7) });
  }
  return rows;
}
module.exports = { syntheticReport };
