import * as api from '@pantopus/api';
import { refusalOf } from './claim/claimApi';

/** A username from the business's name: lowercase letters and digits, 3–30 long. */
function usernameFrom(name: string, attempt: number): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 26) || 'business';
  const padded = base.length < 3 ? `${base}biz` : base;
  return attempt === 0 ? padded : `${padded.slice(0, 26)}${attempt + 1}`;
}

/**
 * Makes the signed-in person's own draft of a business, with a page name from its name, and answers its id and page
 * name. Nothing is published, and their sign-in email stays off the page.
 */
export async function createBusinessDraft({ name, email, businessType, categories, website, publicPhone }: {
  name: string;
  /** The person's own sign-in email: the server gives the business an internal account address for it. */
  email: string | null | undefined;
  businessType: string;
  categories: string[];
  website?: string;
  publicPhone?: string;
}): Promise<{ id: string; username: string }> {
  if (!email) throw new Error('Your account has no email to start a business with. Add one in Settings.');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const username = usernameFrom(name, attempt);
    try {
      const created = await api.businesses.createBusinessFull({
        username,
        name: name.slice(0, 100),
        email,
        business_type: businessType,
        categories: categories.map((c) => c.slice(0, 50)),
        ...(website ? { website } : {}),
        ...(publicPhone ? { public_phone: publicPhone } : {}),
      });
      const id = created.business?.id;
      if (!id) throw new Error('The business was not created. Please try again.');
      // A sign-in email is never put on the page unasked; the owner adds a public email on the next screens.
      await api.businesses.updateBusiness(id, { public_email: '' }).catch(() => {});
      return { id, username: created.business?.username || username };
    } catch (e) {
      const { code } = refusalOf(e);
      if (code === 'USERNAME_TAKEN' || code === 'USERNAME_RESERVED') continue;
      throw e;
    }
  }
  throw new Error('We couldn\'t find a free page name for this business. Enter it manually instead.');
}
