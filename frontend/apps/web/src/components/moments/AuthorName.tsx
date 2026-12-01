'use client';

// A Moment author's name as a way to their profile (founder, 2026-11-29: from a Moment to the person and the rest of what
// they posted), for the places that show only the name: the sky's group view and the scene from every phone. A made-up
// name and the Pantopus account stay plain words.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Author } from '@pantopus/api/endpoints/moments';
import { momentAuthorPath, opensProfile } from './momentAuthor';

export default function AuthorName({ author, className }: { author: Author | null | undefined; className?: string }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  if (!author) return null;
  if (!opensProfile(author)) return <>{author.name}</>;
  return (
    <button
      type="button"
      className={className}
      aria-label={`Open ${author.name}’s profile`}
      aria-busy={opening || undefined}
      onClick={async (e) => {
        e.stopPropagation();
        if (opening) return;
        setOpening(true);
        try {
          router.push(await momentAuthorPath(author));
        } finally {
          setOpening(false);
        }
      }}
    >
      {author.name}
    </button>
  );
}
