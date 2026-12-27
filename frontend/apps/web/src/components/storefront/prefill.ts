import type { PublicCatalogItem } from '@pantopus/api';
import { optionsOk, type BagPickup, type NewLine } from './bag';

// A bag handed over in a link (`?prefill=`): Pantopus's MCP server gives an outside AI assistant a checkout link for
// the things a person asked it for (backend/mcp/handoff.js). The value says which things and how many, nothing else:
//
//   base64url, no padding, of the JSON array [{ "id": "<item id>", "qty": 2, "mods": ["<option id>", …] }, …]
//
// It carries no price and nothing about a person, and it is not trusted: every entry is checked against what the
// business sells now, and the bag is priced by the server like any other. A value that can't be read fills nothing
// and says nothing.

const MAX_CHARS = 1200;
const MAX_ENTRIES = 20;
const MAX_QUANTITY = 20;
const MAX_OPTIONS = 16;

function decode(value: string): unknown {
  if (value.length > MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

/** The ids of the things a `prefill` value asks for; none when it can't be read. */
export function idsInPrefill(value: string | null | undefined): string[] {
  const entries = value ? decode(value) : null;
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return [];
  return entries.flatMap((entry: { id?: unknown } | null) => (typeof entry?.id === 'string' ? [entry.id.toLowerCase()] : []));
}

/** The lines a `prefill` value asks for that can be ordered as they are; none when it can't be read. */
export function linesFromPrefill(value: string | null | undefined, catalog: PublicCatalogItem[]): NewLine[] {
  const entries = value ? decode(value) : null;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > MAX_ENTRIES) return [];
  const lines: NewLine[] = [];
  for (const entry of entries as Array<{ id?: unknown; qty?: unknown; mods?: unknown } | null>) {
    if (!entry || typeof entry.id !== 'string') continue;
    const id = entry.id.toLowerCase();
    const item = catalog.find((candidate) => String(candidate.id).toLowerCase() === id);
    if (!item || item.is_orderable !== true || item.in_stock === false) continue;
    const quantity = entry.qty;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) continue;
    const options = entry.mods === undefined ? [] : entry.mods;
    if (!Array.isArray(options) || options.length > MAX_OPTIONS || options.some((option) => typeof option !== 'string' || !option || option.length > 40)) continue;
    const optionIds = options as string[];
    if (new Set(optionIds).size !== optionIds.length || !optionsOk(item.modifiers, optionIds)) continue;
    lines.push({ itemId: item.id, name: item.name, quantity, optionIds, note: '' });
  }
  return lines;
}

/** The pickup time that came with a handed-over bag (`?pickup_at=`, a slot's start), or null for none that can be read. */
export function pickupFromLink(value: string | null | undefined): BagPickup | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?Z$/.test(value)) return null;
  const at = Date.parse(value);
  // Keep a readable time even once passed, so the bag stays on Schedule and says so instead of quietly becoming ASAP.
  return Number.isFinite(at) ? { start: new Date(at).toISOString(), end: null } : null;
}
