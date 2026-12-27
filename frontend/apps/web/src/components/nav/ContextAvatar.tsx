'use client';

import { useState } from 'react';
import Image from 'next/image';
import { IdentityIcons } from '@/lib/icons';

// Who you are acting as, in the menu's card and its switcher (navigation simplification): your photo or the business's
// logo, else the first letter on the identity's own colour, as the shell's other avatars are drawn. Decorative: the
// name is always written beside it.

const LOOK = {
  personal: { shape: 'rounded-full', letter: 'bg-primary-600 text-white', Icon: IdentityIcons.personal },
  business: { shape: 'rounded-lg', letter: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-200', Icon: IdentityIcons.business },
} as const;

export default function ContextAvatar({ kind, name, url, size = 32 }: { kind: keyof typeof LOOK; name: string; url?: string | null; size?: number }) {
  // A picture that fails to load gives way to the letter rather than a broken image.
  const [failed, setFailed] = useState<string | null>(null);
  const { shape, letter, Icon } = LOOK[kind];
  const box = { width: size, height: size };
  if (url && failed !== url) {
    return <Image src={url} alt="" aria-hidden="true" width={size} height={size} sizes={`${size}px`} quality={75} onError={() => setFailed(url)} className={`shrink-0 bg-app-surface-sunken object-cover ${shape}`} style={box} />;
  }
  return (
    <span aria-hidden="true" style={box} className={`flex shrink-0 select-none items-center justify-center text-sm font-semibold ${shape} ${letter}`}>
      {Array.from(name.trim())[0]?.toUpperCase() ?? <Icon className="h-4 w-4" />}
    </span>
  );
}
