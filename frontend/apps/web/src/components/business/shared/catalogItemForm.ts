import type { CatalogItem } from '@pantopus/api';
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
}

export const CATALOG_KINDS = ['service', 'product', 'menu_item', 'class', 'rental', 'event', 'membership', 'other'];
export const kindLabel = (kind: string | null | undefined) => (kind || '').replace('_', ' ');

export function catalogItemForm(item?: Partial<CatalogItem> | null): CatalogItemForm {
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
  };
}

/** What the server takes for this form, or what to fix first. Emptied fields are null or empty, so they are cleared. */
export function catalogItemFields(form: CatalogItemForm) {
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
  return {
    fields: {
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
