import type { EntityType } from '@pantopus/types';

// What a business does, as the create wizard offers it. The same tiles, sublines and order as the iOS and Android
// wizards (side-session note "Phase 0 wording", December 2, 2026). The label is the category saved on the business.
export interface BusinessCategoryChoice {
  key: string;
  label: string;
  subline: string;
  /** The business type the choice starts with; the owner can change it. */
  entityType: EntityType;
}

export const BUSINESS_CATEGORY_CHOICES: BusinessCategoryChoice[] = [
  { key: 'home', label: 'Home services', subline: 'Handyman · cleaning · moving', entityType: 'home_service' },
  { key: 'food', label: 'Food & drink', subline: 'Restaurants · bars · cafés', entityType: 'for_profit' },
  { key: 'beauty', label: 'Beauty & wellness', subline: 'Salons · gyms · spas', entityType: 'for_profit' },
  { key: 'shops', label: 'Shops & markets', subline: 'Stores · markets · boutiques', entityType: 'for_profit' },
  { key: 'venues', label: 'Clubs & venues', subline: 'Nightlife · event spaces · clubs', entityType: 'for_profit' },
  { key: 'personal', label: 'Personal services', subline: 'Tutoring · childcare · pet care', entityType: 'for_profit' },
  { key: 'tech', label: 'Tech & repair', subline: 'Devices · networks · break-fix', entityType: 'for_profit' },
  { key: 'delivery', label: 'Delivery & errands', subline: 'Last-mile · courier · grocery', entityType: 'for_profit' },
  { key: 'goods', label: 'Goods & retail', subline: 'Selling new or pre-loved items', entityType: 'for_profit' },
  { key: 'rentals', label: 'Rentals', subline: 'Short or long-term · gear · vehicles', entityType: 'for_profit' },
  { key: 'vehicles', label: 'Vehicles & rideshare', subline: 'Driving · towing · fleet', entityType: 'for_profit' },
  { key: 'other', label: 'Something else', subline: 'Tell us what you do', entityType: 'for_profit' },
];

/** The saved category for a choice: its name, or nothing for "Something else" (the owner types their own). */
export function savedCategoryName(choice: BusinessCategoryChoice | undefined): string | null {
  if (!choice || choice.key === 'other') return null;
  return choice.label;
}

// The legal entity (`business_type`), in the words all three apps use.
export const BUSINESS_TYPE_CHOICES: { value: EntityType; label: string; description: string }[] = [
  { value: 'for_profit', label: 'For-profit business', description: 'Shop, restaurant, salon, contractor or other business' },
  { value: 'home_service', label: 'Home service', description: 'You go to your customers: lawn care, cleaning, repairs' },
  { value: 'nonprofit_501c3', label: 'Nonprofit (501(c)(3))', description: 'Food bank, shelter, arts group or other tax-exempt nonprofit' },
  { value: 'religious_org', label: 'Religious organization', description: 'Church, mosque, temple, synagogue or other place of worship' },
  { value: 'community_group', label: 'Community group', description: "HOA, residents' association, club or community organization" },
  { value: 'sole_proprietor', label: 'Sole proprietor', description: 'Freelancer, independent contractor or one-person business' },
  { value: 'pop_up_temporary', label: 'Pop-up or temporary', description: 'Market stall, seasonal pop-up or other short-term business' },
  { value: 'franchise_location', label: 'Franchise location', description: 'One location of a chain or franchise' },
];

export function businessTypeLabel(value: string | null | undefined): string {
  return BUSINESS_TYPE_CHOICES.find((c) => c.value === value)?.label || 'For-profit business';
}
