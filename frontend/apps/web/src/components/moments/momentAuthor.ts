// From a Moment to the person who posted it. A Moment carries its author's account id, not their username, so the
// profile's address is read when the face or the name is tapped (as the viewer's "Open profile" always has).

import { users } from '@pantopus/api';
import type { Author } from '@pantopus/api/endpoints/moments';
import { buildUserProfilePath } from '@pantopus/utils';

/**
 * Whether a Moment's face and name open a profile: everyone's but the Pantopus account's and a made-up name's (its id is
 * the made-up name's, never the account's, so there is no profile to open).
 */
export function opensProfile(author: Author): boolean {
  return author.kind !== 'pantopus' && !author.made_up_name && !!author.id;
}

/** The author's profile page, at their username; at their account id (which the page also reads) if it can't be read. */
export async function momentAuthorPath(author: Author): Promise<string> {
  const profile = await users.getProfileById(author.id).catch(() => null);
  return buildUserProfilePath(profile?.username || author.id);
}
