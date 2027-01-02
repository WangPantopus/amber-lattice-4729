import Link from 'next/link';
import { PantopusLockup } from '@/components/brand/PantopusMark';

type PantopusBadgeProps = {
  href?: string;
  tagline?: string;
  align?: 'center' | 'left';
  showTagline?: boolean;
  className?: string;
};

export default function PantopusBadge({
  href = '/',
  tagline = 'Real life, connected',
  align = 'center',
  showTagline = true,
  className = '',
}: PantopusBadgeProps) {
  const alignClasses = align === 'center' ? 'items-center text-center' : 'items-start text-left';

  return (
    <Link
      href={href}
      className={`inline-flex flex-col ${alignClasses} gap-1.5 select-none ${className}`}
      aria-label="Go to Pantopus home"
    >
      {/* Red on White in light mode, White on Black in dark mode */}
      <PantopusLockup size={32} variant="auto" />

      {showTagline && (
        <span className="text-xs font-medium text-app-text-secondary dark:text-app-text-muted">
          {tagline}
        </span>
      )}
    </Link>
  );
}
