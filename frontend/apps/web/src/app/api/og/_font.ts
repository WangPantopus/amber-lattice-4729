// ============================================================
// The typeface of the share pictures: Noto Sans, the card renderer's own until Next 16 changed it to Geist, which
// spaces the words and breaks the lines differently.
//
// The file beside this one is Google's Latin cut (version 2.007), under the SIL Open Font License (NotoSans-OFL.txt).
// The renderer still finds other alphabets and emoji by itself. If the file can't be read, it draws in its own face.
// ============================================================

import type { ImageResponse } from 'next/og';

type Fonts = NonNullable<ConstructorParameters<typeof ImageResponse>[1]>['fonts'];

let read: Promise<Fonts> | null = null;

async function notoSans(): Promise<ArrayBuffer | Buffer> {
  if (process.env.NEXT_RUNTIME === 'edge') {
    // An edge route has no files to read; it fetches the copy built into it.
    return (await fetch(new URL('./noto-sans-latin-regular.ttf', import.meta.url))).arrayBuffer();
  } else {
    const { readFile } = await import('node:fs/promises');
    return readFile(`${process.cwd()}/src/app/api/og/noto-sans-latin-regular.ttf`);
  }
}

/** The `fonts` option of a share picture's ImageResponse; the file is read once per server, or again after a failed read. */
export function cardFonts(): Promise<Fonts> {
  read ??= notoSans().then((data): Fonts => [{ name: 'Noto Sans', data, weight: 400, style: 'normal' }]).catch(() => {
    read = null; // The next picture tries again.
    return undefined;
  });
  return read;
}
