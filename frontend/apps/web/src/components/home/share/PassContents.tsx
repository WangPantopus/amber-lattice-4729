'use client';

import { useEffect, useState } from 'react';
import * as api from '@pantopus/api';

// What each kind of pass shows when it doesn't name its parts: the server's own lists (mutate_home_external_share).
const PARTS: Record<string, string[]> = {
  wifi_only: ['wifi', 'parking'],
  vendor: ['entry_instructions', 'parking'],
  airbnb: ['wifi', 'parking', 'house_rules', 'entry_instructions', 'trash_day', 'local_tips', 'emergency'],
  guest: ['wifi', 'parking', 'house_rules', 'entry_instructions', 'emergency'],
};
const WORDS: Record<string, string> = {
  wifi: 'the Wi-Fi name and password', entry_instructions: 'how to get in', parking: 'where to park',
  house_rules: 'the house rules', trash_day: 'the trash day', local_tips: 'your local tips', emergency: 'the emergency information',
};
const list = (parts: string[]) => {
  const words = parts.map((part) => WORDS[part] ?? part);
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
};

/** Which parts of a pass this home has saved. A part that couldn't be read is left out: nothing is said about it. */
export function useSavedPassParts(homeId: string): Record<string, boolean> {
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let active = true;
    setSaved({});
    void Promise.allSettled([api.homeProfile.getHomeSettings(homeId), api.homeProfile.getHomeAccessSecrets(homeId), api.homeProfile.getHomeEmergencies(homeId)])
      .then(([settings, secrets, emergencies]) => {
        if (!active) return;
        const next: Record<string, boolean> = {};
        if (settings.status === 'fulfilled') {
          const home = settings.value.home;
          const has = (value: string | null | undefined) => Boolean(value?.trim());
          Object.assign(next, { house_rules: has(home.house_rules), trash_day: has(home.trash_day), local_tips: has(home.local_tips) });
          // Left out of the answer for somebody who may not read them.
          if (home.entry_instructions !== undefined) next.entry_instructions = has(home.entry_instructions);
          if (home.parking_instructions !== undefined) next.parking = has(home.parking_instructions);
        }
        if (secrets.status === 'fulfilled') next.wifi = secrets.value.secrets.some((row) => row.access_type === 'wifi' && row.visibility !== 'sensitive');
        if (emergencies.status === 'fulfilled') next.emergency = emergencies.value.emergencies.length > 0;
        setSaved(next);
      });
    return () => { active = false; };
  }, [homeId]);
  return saved;
}

/** A Wi-Fi pass for a home with no Wi-Fi saved would open on nothing. */
export const passNeedsWifi = (kind: string | null, saved: Record<string, boolean>) => kind === 'wifi_only' && saved.wifi === false;

/** Said before a pass is made: what whoever has its link will see, and what isn't saved yet. */
export default function PassContents({ kind, sections, saved }: { kind: string; sections?: string[]; saved: Record<string, boolean> }) {
  if (passNeedsWifi(kind, saved)) {
    return (
      <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        No Wi-Fi is saved for this home yet. Add it in the Pantopus app on your phone, under Access &amp; Codes, then make this pass.
      </p>
    );
  }
  const parts = sections ?? PARTS[kind] ?? [];
  const shown = parts.filter((part) => saved[part] !== false);
  const missing = parts.filter((part) => saved[part] === false);
  return (
    <div className="space-y-1 text-xs text-app-text-secondary" data-testid="passContents">
      <p>{shown.length ? `Whoever has the link sees ${list(shown)}.` : 'Nothing for this pass is saved yet: whoever opens it sees an empty page.'}</p>
      {shown.length > 0 && missing.length > 0 && <p>Not saved yet, so not on it: {list(missing)}.</p>}
    </div>
  );
}
