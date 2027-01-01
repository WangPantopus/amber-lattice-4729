/** "7:30 AM" from "07:30" or "07:30:00"; what isn't a time of day comes back as it is. */
export function clockTime(time: string | null | undefined): string {
  const parts = /^(\d{1,2}):(\d{2})/.exec(time || '');
  if (!parts || Number(parts[1]) > 23) return time || '';
  const hour = Number(parts[1]);
  return `${hour % 12 || 12}:${parts[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}
