// ============================================================
// PantopusMark — Pantopus C / Curl (the waving octopus).
//
// Canonical vector paths copied verbatim from the Pantopus C Logo Kit
// (docs/brand/pantopus-c/). Every web brand surface (headers, app shell,
// sign-in/registration, onboarding, mail badges) renders through here.
//
// Colour roles:
//   auto     Pantopus Red (#F0323B) in light mode (Red on White),
//            pure white (#FFFFFF) in dark mode (White on Black), via
//            `--color-brand-mark` in globals.css.
//   reverse  Pure white (#FFFFFF) for dark or coloured surfaces.
//   tile     Primary identity: white octopus on Pantopus Red (#F0323B)
//            rounded tile (rx=225 on 1024x1024).
//   blue     Official secondary light variant: Pantopus Blue (#1555FF).
// ============================================================

'use client';

import { useId } from 'react';

/** Official waving-octopus even-odd path from Pantopus C Logo Kit (140x100 local grid). */
export const PANTOPUS_OCTOPUS_PATH =
  'M23.5 64C12.5 29 33 1 61.5 1C91 1 109 30 95.5 58C110 53 123 47 123 36C123 29.5 116.5 28.7 114.5 34.5C112.5 40.3 105 39 105 32C105 23 112.4 16.5 121 16.5C132.5 16.5 139.5 25.5 139.5 38C139.5 55 127 68.64 109 78.5C100 83.43 100.5 98 84.5 98C77.4 98 71.6 93.7 69.5 87.3C64.5 103 44.5 104 38 88.5C19 98.5 -2.5 84.5 0.5 64C2.5 50 19 51.5 23.5 64ZM49.078 41.9C48.656 38.892 50.751 36.111 53.759 35.688C56.767 35.265 59.549 37.361 59.971 40.369L60.945 47.301C61.368 50.309 59.272 53.09 56.264 53.513C53.256 53.936 50.475 51.84 50.053 48.832ZM71.855 38.699C71.432 35.691 73.528 32.91 76.536 32.487C79.544 32.064 82.325 34.16 82.747 37.168L83.722 44.1C84.144 47.108 82.049 49.889 79.041 50.312C76.033 50.735 73.251 48.639 72.829 45.631Z';

/** Official outlined wordmark letter paths from Pantopus C Logo Kit (Horizontal.svg). */
const WORDMARK_LETTERS: ReadonlyArray<readonly [number, string]> = [
  [0, 'M0 134V15Q0 0 15 0H54C86 0 106 18 106 46C106 75 85 93 54 93H29V114C29 127 22 134 9 134Z M29 68H53C67 68 77 60 77 46C77 32 67 25 53 25H29Z'],
  [111, 'M0 84C0 54 20 32 47 32C63 32 74 39 80 48V44Q80 34 90 34H108V134H89Q80 134 80 125V120C73 130 63 136 47 136C20 136 0 114 0 84Z M29 84C29 100 39.5 111 54 111C69 111 80 100 80 84C80 68 69 57 54 57C39.5 57 29 68 29 84Z'],
  [233, 'M0 134V34H18Q28 34 28 44V49C35 38 46 32 61 32C85 32 99 48 99 74V134H80Q70 134 70 124V79C70 65 63 58 51 58C38 58 29 67 29 82V134Z'],
  [342, 'M15 58H0V34H15V26Q15 6 35 6H44V34H74Q74 58 53 58H44V94C44 105 49 110 58 110C64 110 69 108 74 104V128C69 133 60 136 50 136C27 136 15 124 15 100Z'],
  [423, 'M0 84C0 54 23 32 54 32C85 32 108 54 108 84C108 114 85 136 54 136C23 136 0 114 0 84Z M29 84C29 100 39.5 111 54 111C68.5 111 79 100 79 84C79 68 68.5 57 54 57C39.5 57 29 68 29 84Z'],
  [544, 'M0 168V34H18Q28 34 28 44V48C35 38 45 32 61 32C88 32 108 54 108 84C108 114 88 136 61 136C45 136 35 130 29 121V148C29 161 22 168 9 168Z M28 84C28 100 39 111 54 111C68.5 111 79 100 79 84C79 68 68.5 57 54 57C39 57 28 68 28 84Z'],
  [664, 'M99 34V134H81Q71 134 71 124V119C64 130 53 136 38 136C14 136 0 120 0 94V34H19Q29 34 29 44V89C29 103 36 110 48 110C61 110 70 101 70 86V34Z'],
  [772, 'M0 119L14 101C23 109 35 114 48 114C58 114 63 111 63 105C63 99 56 97 42 94C23 90 5 84 5 63C5 44 22 32 47 32C64 32 78 37 89 46L76 64C68 58 57 54 47 54C38 54 33 57 33 62C33 68 40 70 54 73C74 77 91 83 91 104C91 124 74 136 47 136C29 136 12 130 0 119Z'],
];

export type PantopusMarkVariant = 'auto' | 'reverse' | 'tile' | 'blue';

type PantopusMarkProps = {
  /** Rendered edge length in px. Minimum 16. */
  size: number;
  /** `auto` is Red on light / White on dark; `reverse` is White; `tile` is White on Red tile; `blue` is Pantopus Blue. */
  variant?: PantopusMarkVariant;
  /**
   * Accessible name. Omit when the mark sits beside the "Pantopus"
   * wordmark — the text carries the name and the mark is decorative.
   */
  title?: string;
  className?: string;
};

function resolveFill(variant: PantopusMarkVariant): string {
  switch (variant) {
    case 'reverse':
    case 'tile':
      return '#FFFFFF';
    case 'blue':
      return 'var(--color-brand-blue, #1555FF)';
    case 'auto':
    default:
      return 'var(--color-brand-mark, #F0323B)';
  }
}

export function PantopusMark({ size, variant = 'auto', title, className = '' }: PantopusMarkProps) {
  const uid = useId();
  const titleId = `pt-mark-title-${uid}`;
  const isTile = variant === 'tile';
  const fill = resolveFill(variant);

  return (
    <svg
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-labelledby={title ? titleId : undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title id={titleId}>{title}</title> : null}
      {isTile ? (
        <>
          <rect x="0" y="0" width="1024" height="1024" rx="225" fill="var(--color-brand-red, #F0323B)" />
          <g transform="translate(197.777187 284.147332) scale(4.622859)">
            <path fillRule="evenodd" d={PANTOPUS_OCTOPUS_PATH} fill={fill} />
          </g>
        </>
      ) : (
        <g transform="translate(63.1102671 186.4961886) scale(6.6040843)">
          <path fillRule="evenodd" d={PANTOPUS_OCTOPUS_PATH} fill={fill} />
        </g>
      )}
    </svg>
  );
}

type PantopusLockupProps = {
  /** Nominal height scale in px; the horizontal lockup preserves the kit's 1091:168 ratio. */
  size: number;
  variant?: PantopusMarkVariant;
  className?: string;
};

/**
 * Official horizontal Pantopus C lockup (octopus + outlined wordmark) from the Logo Kit.
 * Light mode (`auto`) renders Red on White (#F0323B); dark mode (`auto`) renders White on Black (#FFFFFF).
 */
export function PantopusLockup({ size, variant = 'auto', className = '' }: PantopusLockupProps) {
  const uid = useId();
  const titleId = `pt-lockup-title-${uid}`;
  const height = Math.round(size * 1.12);
  const width = Math.round((height * 1091) / 168);
  const fill = resolveFill(variant === 'tile' ? 'auto' : variant);

  return (
    <span className={`inline-flex items-center select-none ${className}`}>
      <svg
        viewBox="0 0 1091 168"
        width={width}
        height={height}
        role="img"
        aria-labelledby={titleId}
        focusable="false"
      >
        <title id={titleId}>Pantopus</title>
        <g transform="translate(0 1) scale(1.36)">
          <path fillRule="evenodd" d={PANTOPUS_OCTOPUS_PATH} fill={fill} />
        </g>
        <g transform="translate(228 0)" fill={fill} fillRule="evenodd">
          {WORDMARK_LETTERS.map(([x, d]) => (
            <path key={x} transform={`translate(${x} 0)`} d={d} />
          ))}
        </g>
      </svg>
    </span>
  );
}

export default PantopusMark;
