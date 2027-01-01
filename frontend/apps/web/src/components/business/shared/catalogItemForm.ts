import type { CatalogItem } from '@pantopus/api';
import type { ModifierGroup } from '@pantopus/api/endpoints/storefrontOrders';
import { centsFromPriceInput, priceInputFromCents, PRICE_INPUT_ERROR } from './catalogPrice';

// One catalog item as its form holds it, for adding one (the Catalog tab) and changing one (the item's edit page).

export interface CatalogItemForm {
  name: string;
  kind: string;
  category_id: string;
  price: string;
  price_max: string;
  price_unit: string;
  duration: string;
  description: string;
  tags: string;
  is_featured: boolean;
  status: string;
  /** Its photo, uploaded when it is chosen and put on the item when the item is saved; "" for none. */
  image_url: string;
  image_file_id: string | null;
  /** `image_url` as the item came: the photo is sent only when it was changed. */
  image_was: string;
  // Ordering (Wave D).
  is_orderable: boolean;
  /** Ticked for them on a new item, not by them: without one price it is left off, not refused. */
  orderable_auto?: boolean;
  prep_minutes: string;
  /** "" when it isn't counted. */
  stock: string;
  /** `stock` as the item came: the count is sent only when it was changed, since orders move it meanwhile. */
  stock_was: string;
  modifiers: OptionGroupForm[];
  /** The locations it is sold at; null is all of them. */
  sold_at: string[] | null;
  /** `sold_at` as the item came: it is sent only when it was changed. */
  sold_was: string[] | null;
}

/** A group of choices ("Size") as it is typed. */
export interface OptionGroupForm {
  id: string;
  name: string;
  required: boolean;
  many: boolean;
  /** How many may be chosen, as the group came (2 of 6 toppings); a new group has none. */
  max_select?: number;
  options: { id: string; name: string; price: string }[];
}

/** What people put in a bag; everything else is booked, or asked about. */
export const ORDERED_KINDS = new Set(['product', 'menu_item']);

export const CATALOG_KINDS = ['service', 'product', 'menu_item', 'class', 'rental', 'event', 'membership', 'other'];
/** "Service", "Menu item". */
export const kindLabel = (kind: string | null | undefined) => {
  const words = (kind || '').replace('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A save refused because the count moved while the form was open: the count it is now (`''`: nobody counts it), else null. */
export function countNow(error: unknown): string | null {
  const { code, data } = (error || {}) as { code?: string; data?: { details?: { stock_quantity?: number | null } } };
  if (code !== 'COUNT_CHANGED') return null;
  return data?.details?.stock_quantity == null ? '' : String(data.details.stock_quantity);
}

export function catalogItemForm(item?: Partial<CatalogItem> | null): CatalogItemForm {
  const stock = item?.track_inventory && item.stock_quantity != null ? String(item.stock_quantity) : '';
  const soldAt = item?.available_at_location_ids?.length ? item.available_at_location_ids : null;
  return {
    name: item?.name || '',
    kind: item?.kind || 'service',
    category_id: item?.category_id || '',
    price: priceInputFromCents(item?.price_cents),
    price_max: priceInputFromCents(item?.price_max_cents),
    price_unit: item?.price_unit || '',
    duration: item?.duration_minutes ? String(item.duration_minutes) : '',
    description: item?.description || '',
    tags: (item?.tags || []).join(', '),
    is_featured: item?.is_featured === true,
    status: item?.status || 'active',
    image_url: item?.image_url || '',
    image_file_id: item?.image_file_id || null,
    image_was: item?.image_url || '',
    is_orderable: item?.is_orderable === true,
    prep_minutes: item?.prep_minutes ? String(item.prep_minutes) : '',
    stock,
    stock_was: stock,
    modifiers: (item?.modifiers || []).map((group) => ({
      id: group.id, name: group.name, required: group.required, many: group.max_select > 1, max_select: group.max_select,
      options: group.options.map((option) => ({ id: option.id, name: option.name, price: option.price_delta_cents ? priceInputFromCents(option.price_delta_cents) : '' })),
    })),
    sold_at: soldAt,
    sold_was: soldAt,
  };
}

/** The form for a new item that starts as this one: everything but its place, its count and being featured. */
export function catalogItemCopy(item: Partial<CatalogItem>): CatalogItemForm {
  const form = catalogItemForm(item);
  // Its photo is the new item's to send, and its groups of options are its own.
  return {
    ...form, name: `${form.name} (copy)`.slice(0, 200), is_featured: false, status: form.status === 'archived' ? 'active' : form.status,
    stock: '', stock_was: '', image_was: '', sold_was: null,
  };
}

/** The choices as the server takes them, or what to fix. Groups left empty are left out. */
function optionGroups(groups: OptionGroupForm[]): { error: string } | { groups: ModifierGroup[] } {
  const ready: ModifierGroup[] = [];
  for (const group of groups) {
    const options = group.options.filter((option) => option.name.trim());
    if (!group.name.trim() && options.length === 0) continue;
    if (!group.name.trim()) return { error: 'Name each group of options, like Size or Milk.' };
    if (options.length === 0) return { error: `Add at least one option to ${group.name.trim()}, or remove it.` };
    const priced = options.map((option) => ({ option, cents: centsFromPriceInput(option.price) }));
    if (priced.some((row) => row.cents === 'invalid')) return { error: `In ${group.name.trim()}, enter what an option adds in dollars, like 1 or 0.50.` };
    ready.push({
      // "More than one" keeps the limit the group came with (2 of 6), and is any number of them where it had none.
      id: group.id, name: group.name.trim(), required: group.required,
      max_select: !group.many ? 1 : group.max_select && group.max_select > 1 ? Math.min(group.max_select, options.length) : options.length,
      options: priced.map(({ option, cents }) => ({ id: option.id, name: option.name.trim(), price_delta_cents: typeof cents === 'number' ? cents : 0 })),
    });
  }
  return { groups: ready };
}

/** What the server takes for this form, or what to fix first. Emptied fields are null or empty, so they are cleared. */
export function catalogItemFields(form: CatalogItemForm, ordering = false) {
  const name = form.name.trim();
  if (!name) return { error: 'Name is required.' } as const;
  const price = centsFromPriceInput(form.price);
  const most = centsFromPriceInput(form.price_max);
  if (price === 'invalid' || most === 'invalid') return { error: PRICE_INPUT_ERROR } as const;
  if (most !== null && price === null) return { error: 'Enter the price too, or leave the max price empty.' } as const;
  if (most !== null && price !== null && most <= price) return { error: 'The max price must be more than the price.' } as const;
  if (form.kind === 'donation' && price !== null) return { error: 'A donation has no set price. Leave the price empty.' } as const;
  const duration = form.duration.trim();
  if (duration && !(/^\d{1,5}$/.test(duration) && Number(duration) > 0)) return { error: 'Enter how long it takes in minutes, like 45.' } as const;
  const tags = [...new Set(form.tags.split(',').map((tag) => tag.trim()).filter(Boolean))];
  if (tags.length > 20 || tags.some((tag) => tag.length > 50)) return { error: 'Use up to 20 tags of 50 characters each.' } as const;
  // Only where the server takes orders, and only for what is ordered: an older one is sent what it always was.
  const ordered = ordering && ORDERED_KINDS.has(form.kind);
  // Ticked for them and without one price, it is left off; not once they typed choices, minutes or a count for it, which would
  // be gone without a word.
  const theirs = !form.orderable_auto || form.modifiers.length > 0 || form.prep_minutes.trim() !== '' || form.stock.trim() !== '';
  const orderable = ordered && form.is_orderable && (theirs || (price !== null && price >= 50 && most === null));
  const whole = (text: string, least: number, most_: number) => /^\d{1,6}$/.test(text) && Number(text) >= least && Number(text) <= most_;
  if (orderable && (price === null || most !== null)) return { error: 'To be ordered, it needs one price: fill it in, and leave the max price empty.' } as const;
  if (orderable && price !== null && price < 50) return { error: 'Something people order costs at least $0.50.' } as const;
  if (orderable && form.prep_minutes.trim() && !whole(form.prep_minutes.trim(), 1, 240)) return { error: 'Enter 1 to 240 minutes to make it, or leave it empty.' } as const;
  if (orderable && form.stock.trim() && !whole(form.stock.trim(), 0, 100000)) return { error: 'Enter how many are left as a whole number, or leave it empty.' } as const;
  if (form.sold_at && form.sold_at.length === 0) return { error: 'Tick the locations that have it, or choose All locations.' } as const;
  const options = optionGroups(orderable ? form.modifiers : []);
  if ('error' in options) return { error: options.error } as const;
  const count = form.stock.trim();
  return {
    fields: {
      ...(ordered ? {
        is_orderable: orderable,
        ...(orderable ? {
          prep_minutes: form.prep_minutes.trim() ? Number(form.prep_minutes) : null,
          // Only a count the owner changed: orders may have moved it while this form was open. With it, the one it
          // opened with, so the server doesn't write over one that has moved.
          ...(count !== form.stock_was.trim() ? { track_inventory: count !== '', stock_quantity: count === '' ? null : Number(count),
            seen_quantity: form.stock_was.trim() === '' ? null : Number(form.stock_was) } : {}),
          modifiers: options.groups,
        } : {}),
        // Turned into something people book or ask about: it can't be ordered any more, and the switch for it is gone.
      } : ordering && form.is_orderable ? { is_orderable: false } : {}),
      ...(String(form.sold_at) !== String(form.sold_was) ? { available_at_location_ids: form.sold_at ?? [] } : {}),
      ...(form.image_url !== form.image_was ? { image_url: form.image_url || null, image_file_id: form.image_url ? form.image_file_id : null } : {}),
      name,
      kind: form.kind,
      category_id: form.category_id || null,
      price_cents: price,
      price_max_cents: most,
      price_unit: form.price_unit.trim(),
      duration_minutes: duration ? Number(duration) : null,
      description: form.description.trim(),
      tags,
      is_featured: form.is_featured,
      status: form.status,
    },
  } as const;
}
