// Why a page was opened, for that page alone: in this open tab's memory, never in its address.

let opened: { path: string; why: string; at: number } | null = null;
const KEPT_MS = 30 * 60_000;

export const openFor = (href: string, why: string): void => { opened = { path: href.split(/[?#]/)[0], why, at: Date.now() }; };
export const openedFor = (path: string, why: string): boolean => !!opened && opened.path === path && opened.why === why && Date.now() - opened.at < KEPT_MS;
