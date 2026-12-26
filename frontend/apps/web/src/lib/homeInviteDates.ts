/** A selected end day includes that whole local calendar day, including DST. */
export function homeInviteDates(startDay: string, endDay: string) {
  function localDay(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Choose a valid access date.');
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new Error('Choose a valid access date.');
    }
    return date;
  }
  const start = startDay ? localDay(startDay) : undefined;
  const lastDay = endDay ? localDay(endDay) : undefined;
  if (start && lastDay && lastDay < start) throw new Error('The end date must be on or after the start date.');
  const end = lastDay ? new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1) : undefined;
  return { start_at: start?.toISOString(), end_at: end?.toISOString() };
}

/** The last local day somebody still has access, for a date field: access that ends at midnight ends with the day before. */
export function lastAccessDay(endsAt?: string | null) {
  const last = endsAt ? new Date(Date.parse(endsAt) - 1) : null;
  if (!last || Number.isNaN(last.getTime())) return '';
  return [last.getFullYear(), last.getMonth() + 1, last.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

/** "through December 31, 2026", or with the time when it ends within a day. */
export function accessEndLabel(endsAt: string) {
  const end = new Date(endsAt);
  if (end.getHours() || end.getMinutes()) return `until ${end.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}`;
  return `through ${new Date(end.getTime() - 1).toLocaleDateString(undefined, { dateStyle: 'long' })}`;
}
