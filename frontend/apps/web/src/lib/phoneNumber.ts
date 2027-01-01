/** A number typed any common way, in E.164 ("(360) 555-0142" → "+13605550142"); as it was typed when it can't be read. */
export function normalizePhoneToE164(input: string): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  if (/^\+[1-9]\d{1,14}$/.test(raw)) return raw;
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return raw;
}

/** "(360) 555-0142" for a US number; any other as it is. */
export function prettyPhone(phone: string | null | undefined): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec((phone || '').trim());
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : (phone || '').trim();
}
