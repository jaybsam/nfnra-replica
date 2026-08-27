// MySQL datetime(6) strings ("2026-01-22 11:29:51.218000") -> Strapi's
// ISO8601 millisecond format ("2026-01-22T11:29:51.218Z").
function toIsoTimestamp(value) {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?/.exec(value);
  if (!match) return value;
  const [, date, time, fraction = '000'] = match;
  const millis = fraction.padEnd(3, '0').slice(0, 3);
  return `${date}T${time}.${millis}Z`;
}

module.exports = { toIsoTimestamp };
