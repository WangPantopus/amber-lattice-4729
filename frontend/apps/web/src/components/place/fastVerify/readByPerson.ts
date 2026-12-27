// "Keeping your address private" (VERIFY2) promises that only a person at Pantopus reads a lease or bill added from it.
// The choice stays in this tab, never in an address or a visit log, and goes with the upload (`read_by`).

const KEY = 'pantopus.verify.readByPerson';

export function chooseReadByPerson(homeId: string) {
  try { sessionStorage.setItem(KEY, homeId.toLowerCase()); } catch { /* no storage: the caller passes the choice itself */ }
}
export function readByPerson(homeId: string): boolean {
  try { return !!homeId && sessionStorage.getItem(KEY) === homeId.toLowerCase(); } catch { return false; }
}
export function clearReadByPerson() {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ }
}
