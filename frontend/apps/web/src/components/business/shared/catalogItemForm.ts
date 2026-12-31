import type { CatalogItem, OptionCountsInput } from '@pantopus/api';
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
  /** "Count each Size by itself": the id of the group counted one by one, null for one count. */
  count_by: string | null;
  /** What is typed for each size, by option id. */
  size_counts: Record<string, string>;
  /** As the item came, where each size was counted: what each had (`seen`), and whether they are to be counted again. */
  sizes_was: { group_id: string; seen: Record<string, number>; doubtful: boolean } | null;
  /** A register sends its count, or it is offered as a batch: it has one count. */
  one_count_only: boolean;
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

const MOST = 100_000;

/** The groups whose choices can each have a count: everybody chooses one, and only one. */
export const countableGroups = (groups: OptionGroupForm[]) => groups.filter((group) => group.required && !group.many && group.name.trim() && group.options.some((option) => option.name.trim()));

/** The group counted one by one in this form; null where the item has one count. */
export const countedGroup = (form: CatalogItemForm) => (form.one_count_only ? null : form.modifiers.find((group) => group.id === form.count_by) ?? null);

/** What the typed sizes add up to; an empty or unreadable one adds nothing. */
export const sizeTotal = (form: CatalogItemForm, group: OptionGroupForm) => group.options.filter((option) => option.name.trim())
  .reduce((sum, option) => sum + (/^\d{1,6}$/.test((form.size_counts[option.id] ?? '').trim()) ? Number(form.size_counts[option.id]) : 0), 0);

/** A save refused because a size moved while the form was open: each one that did, as it is now. */
export function sizesNow(error: unknown): { option_id: string; left: number }[] {
  const { code, data } = (error || {}) as { code?: string; data?: { details?: { options?: { option_id: string; left: number }[] } } };
  return code === 'COUNT_CHANGED' ? data?.details?.options ?? [] : [];
}

/** Those sizes as they are now: shown, and what is seen from here on. The rest of the form stays. */
export function withSizesNow(form: CatalogItemForm, sizes: { option_id: string; left: number }[]): CatalogItemForm {
  const counts = Object.fromEntries(sizes.map((size) => [size.option_id, String(size.left)]));
  const seen = Object.fromEntries(sizes.map((size) => [size.option_id, size.left]));
  // Somebody else started counting them while this form did: from here on it has seen what they gave.
  const was = form.sizes_was?.group_id === form.count_by ? form.sizes_was : form.count_by ? { group_id: form.count_by, seen: {}, doubtful: false } : null;
  return { ...form, size_counts: { ...form.size_counts, ...counts }, sizes_was: was && { ...was, seen: { ...was.seen, ...seen } } };
}

/** The one count as it is now is the one seen from here on. A number that was typed stays; one that wasn't is that count. */
export const withCountNow = (form: CatalogItemForm, now: string): CatalogItemForm => (
  { ...form, stock_was: now, stock: form.stock.trim() === form.stock_was.trim() ? now : form.stock });

/** The item's counts as they are now, in the form that was open: what was typed elsewhere stays. */
export function withCountsOf(form: CatalogItemForm, item: CatalogItem): CatalogItemForm {
  const { stock, stock_was, count_by, size_counts, sizes_was, one_count_only } = catalogItemForm(item);
  return { ...form, stock, stock_was, count_by, size_counts, sizes_was, one_count_only };
}

/** A save refused because the count moved while the form was open: the count it is now (`''`: nobody counts it), else null. */
export function countNow(error: unknown): string | null {
  const { code, data } = (error || {}) as { code?: string; data?: { details?: { stock_quantity?: number | null; options?: unknown } } };
  // A size that moved is told by its own list (sizesNow).
  if (code !== 'COUNT_CHANGED' || data?.details?.options) return null;
  return data?.details?.stock_quantity == null ? '' : String(data.details.stock_quantity);
}

export function catalogItemForm(item?: Partial<CatalogItem> | null): CatalogItemForm {
  const stock = item?.track_inventory && item.stock_quantity != null ? String(item.stock_quantity) : '';
  const sizes = item?.option_counts ?? null;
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
    count_by: sizes?.group_id ?? null,
    size_counts: Object.fromEntries((sizes?.options ?? []).map((option) => [option.option_id, String(option.left)])),
    sizes_was: sizes ? { group_id: sizes.group_id, seen: Object.fromEntries(sizes.options.map((option) => [option.option_id, option.left])), doubtful: sizes.doubtful === true } : null,
    one_count_only: item?.external_provider === 'square' || item?.external_provider === 'shopify' || Boolean((item as { batch?: unknown } | undefined)?.batch),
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
    stock: '', stock_was: '', count_by: null, size_counts: {}, sizes_was: null, one_count_only: false, image_was: '', sold_was: null,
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

/**
 * The counts of each size as the server takes them; `{}` where nothing about them changed (then nothing is said of them, so
 * that what was sold meanwhile stays sold). A size that came with a number goes with the number it opened with.
 */
function sizeFields(form: CatalogItemForm, group: OptionGroupForm): { option_counts?: OptionCountsInput; seen_quantity?: number | null } {
  const was = form.sizes_was?.group_id === group.id ? form.sizes_was : null;
  const counts = group.options.filter((option) => option.name.trim()).map((option) => {
    const seen = was?.seen[option.id];
    return { option_id: option.id, left: Number(form.size_counts[option.id]), ...(seen === undefined ? {} : { seen }) };
  });
  const changed = !was || was.doubtful || counts.some((count) => count.left !== count.seen);
  if (!changed) return {};
  // Counted for the first time: with the one count the form opened with, so that what was sold meanwhile isn't counted back in.
  return { option_counts: { group_id: group.id, counts }, ...(was ? {} : { seen_quantity: form.stock_was.trim() === '' ? null : Number(form.stock_was) }) };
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
  const sized = orderable ? countedGroup(form) : null;
  if (orderable && !sized && form.stock.trim() && !whole(form.stock.trim(), 0, 100000)) return { error: 'Enter how many are left as a whole number, or leave it empty.' } as const;
  if (form.sold_at && form.sold_at.length === 0) return { error: 'Tick the locations that have it, or choose All locations.' } as const;
  const options = optionGroups(orderable ? form.modifiers : []);
  if ('error' in options) return { error: options.error } as const;
  if (sized) {
    const word = sized.name.trim();
    const typed = sized.options.filter((option) => option.name.trim()).map((option) => (form.size_counts[option.id] ?? '').trim());
    if (typed.some((text) => !whole(text, 0, MOST))) return { error: `Enter how many you have of each ${word}.` } as const;
    if (sizeTotal(form, sized) > MOST) return { error: `An item can have up to ${MOST.toLocaleString('en-US')}.` } as const;
  }
  const count = form.stock.trim();
  return {
    fields: {
      ...(ordered ? {
        is_orderable: orderable,
        ...(orderable ? {
          prep_minutes: form.prep_minutes.trim() ? Number(form.prep_minutes) : null,
          // Counted by size, the total is the server's: nothing of the one count goes along.
          ...(sized ? sizeFields(form, sized) : {
            // Only a count the owner changed: orders may have moved it while this form was open. With it, the one it
            // opened with, so the server doesn't write over one that has moved.
            ...(count !== form.stock_was.trim() ? { track_inventory: count !== '', stock_quantity: count === '' ? null : Number(count),
              seen_quantity: form.stock_was.trim() === '' ? null : Number(form.stock_was) } : {}),
            // Back to one count for the item.
            ...(form.sizes_was ? { option_counts: null } : {}),
          }),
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
