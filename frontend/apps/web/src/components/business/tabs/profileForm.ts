import type { BusinessProfile, BusinessUser } from '@pantopus/api';
import { websiteUrl } from '../claim/parts';
import { BUSINESS_TYPE_CHOICES } from '../businessCategories';

// The Profile tab's form: what it opens with, what it refuses before asking the server, and what it sends (only what
// changed, so saving a phone number never rewrites a field someone else just edited).

/** The four the public page and the search data use. Other keys in `social_links` are the apps' own and stay. */
export const SOCIAL_LINKS = [
  { key: 'instagram', label: 'Instagram', site: 'https://www.instagram.com/', placeholder: '@yourbusiness' },
  { key: 'facebook', label: 'Facebook', site: 'https://www.facebook.com/', placeholder: 'facebook.com/yourbusiness' },
  { key: 'twitter', label: 'X', site: 'https://x.com/', placeholder: '@yourbusiness' },
  { key: 'linkedin', label: 'LinkedIn', site: 'https://www.linkedin.com/company/', placeholder: 'linkedin.com/company/yourbusiness' },
] as const;
type SocialKey = (typeof SOCIAL_LINKS)[number]['key'];

export interface ProfileForm {
  name: string;
  tagline: string;
  description: string;
  business_type: string;
  categories: string;
  public_email: string;
  public_phone: string;
  website: string;
  founded_year: string;
  employee_count: string;
  social: Record<SocialKey, string>;
  area_city: string;
  area_state: string;
  area_miles: string;
}

export function profileForm(business: BusinessUser, profile: BusinessProfile): ProfileForm {
  const area = profile?.service_area || {};
  const known = BUSINESS_TYPE_CHOICES.some((choice) => choice.value === profile?.business_type);
  return {
    name: business?.name || '',
    tagline: business?.tagline || '',
    description: profile?.description || '',
    // A value the server no longer accepts shows as "Choose a type" and is left as it is.
    business_type: known ? profile.business_type : '',
    categories: (profile?.categories || []).join(', '),
    public_email: profile?.public_email || '',
    public_phone: profile?.public_phone || '',
    website: profile?.website || '',
    founded_year: profile?.founded_year ? String(profile.founded_year) : '',
    employee_count: profile?.employee_count || '',
    social: Object.fromEntries(SOCIAL_LINKS.map(({ key }) => [key, String(profile?.social_links?.[key] || '')])) as Record<SocialKey, string>,
    area_city: String(area.city || ''),
    area_state: String(area.state || ''),
    area_miles: area.radius_miles ? String(area.radius_miles) : '',
  };
}

const categoriesOf = (text: string) => {
  const seen = new Set<string>();
  return text.split(',').map((name) => name.trim().replace(/\s+/g, ' ')).filter((name) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** "@petal.stem" or "petal.stem" is a name on that site; with a slash, or the site's own domain in it, it is an address. */
function socialUrl(text: string, site: string): string {
  const typed = text.trim();
  if (!typed) return '';
  const domain = new URL(site).hostname.replace(/^www\./, '');
  if (!typed.includes('/') && !typed.toLowerCase().endsWith(domain) && /^@?[\w.-]+$/.test(typed)) return `${site}${typed.replace(/^@/, '')}`;
  return websiteUrl(typed);
}

const isUrl = (text: string) => { try { return Boolean(new URL(text).hostname.includes('.')); } catch { return false; } };

/** Why the form can't be saved yet, or null. */
export function checkProfileForm(form: ProfileForm): string | null {
  if (!form.name.trim()) return 'Your business needs a name.';
  const categories = categoriesOf(form.categories);
  if (categories.length > 10) return 'Choose up to 10 categories.';
  if (categories.some((name) => name.length > 50)) return 'Keep each category to 50 characters.';
  const year = form.founded_year.trim();
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1800 || Number(year) > new Date().getFullYear())) return 'Enter the year you opened, like 2012.';
  if (form.website.trim() && !isUrl(websiteUrl(form.website))) return 'Enter your website’s address, like example.com.';
  const badLink = SOCIAL_LINKS.find(({ key, site }) => form.social[key].trim() && !isUrl(socialUrl(form.social[key], site)));
  if (badLink) return `Enter your ${badLink.label} page’s address or name.`;
  const miles = form.area_miles.trim();
  if (miles && !(/^\d+(\.\d+)?$/.test(miles) && Number(miles) >= 1 && Number(miles) <= 500)) return 'Miles you travel must be a number from 1 to 500.';
  return null;
}

type Changes = Parameters<typeof import('@pantopus/api').businesses.updateBusiness>[1];

/** The fields that differ from what is saved. An emptied field is sent empty: leaving it out would keep the old one. */
export function changedFields(form: ProfileForm, business: BusinessUser, profile: BusinessProfile): Changes {
  const saved = profileForm(business, profile);
  const out: Changes = {};
  for (const key of ['name', 'tagline', 'description', 'public_email', 'public_phone', 'employee_count'] as const) {
    if (form[key].trim() !== saved[key].trim()) out[key] = form[key].trim();
  }
  if (form.website.trim() !== saved.website) out.website = websiteUrl(form.website);
  if (form.business_type && form.business_type !== saved.business_type) out.business_type = form.business_type;
  if (form.categories !== saved.categories) out.categories = categoriesOf(form.categories);
  if (form.founded_year.trim() !== saved.founded_year) out.founded_year = form.founded_year.trim() ? Number(form.founded_year) : null;

  // The server replaces these two whole, so what this form doesn't show goes back with them.
  if (SOCIAL_LINKS.some(({ key }) => form.social[key].trim() !== saved.social[key])) {
    const links: Record<string, string> = { ...(profile?.social_links || {}) };
    for (const { key, site } of SOCIAL_LINKS) {
      const url = socialUrl(form.social[key], site);
      if (url) links[key] = url; else delete links[key];
    }
    out.social_links = links;
  }
  const moved = form.area_city.trim() !== saved.area_city || form.area_state.trim() !== saved.area_state;
  if (moved || form.area_miles.trim() !== saved.area_miles) {
    const area: Record<string, unknown> = { ...(profile?.service_area || {}) };
    const put = (key: string, value: string | number | null) => { if (value) area[key] = value; else delete area[key]; };
    put('city', form.area_city.trim());
    put('state', form.area_state.trim());
    put('radius_miles', form.area_miles.trim() ? Number(form.area_miles) : null);
    // The stored centre belongs to the place it was saved with.
    if (moved) { delete area.center_lat; delete area.center_lng; }
    out.service_area = area;
  }
  return out;
}

/** "Portland, OR, within 15 miles"; null when nothing is set. */
export function serviceAreaText(area: Record<string, unknown> | null | undefined): string | null {
  const place = [area?.city, area?.state].filter(Boolean).join(', ');
  const miles = Number(area?.radius_miles) || 0;
  const within = miles ? `within ${miles} ${miles === 1 ? 'mile' : 'miles'}` : '';
  return [place, within].filter(Boolean).join(', ') || null;
}
