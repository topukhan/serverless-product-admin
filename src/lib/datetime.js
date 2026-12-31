// Local-time conversion helpers for HTML <input type="datetime-local">.
// Fixes timezone shifts (e.g. -6h in Bangladesh UTC+06:00) caused by using
// Date.prototype.toISOString().slice(0, 16).

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Convert an ISO / timestamptz string into local "YYYY-MM-DDTHH:mm" for datetime-local inputs.
 */
export function toLocalDatetimeInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Convert a local "YYYY-MM-DDTHH:mm" input value into an ISO UTC timestamp string for Postgres.
 */
export function fromLocalDatetimeInput(localStr) {
  if (!localStr || !String(localStr).trim()) return null;
  const d = new Date(localStr);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}
