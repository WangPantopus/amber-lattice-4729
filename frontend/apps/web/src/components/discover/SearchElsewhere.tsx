import Link from 'next/link';

const WAY = 'font-medium text-primary-600 hover:underline';

/** Under a search of people and businesses that found nothing: where posts, plans and addresses are looked for. */
export default function SearchElsewhere({ className = '' }: { className?: string }) {
  return (
    <p className={`text-sm ${className}`}>
      Looking for something else? Posts are in{' '}
      <Link href="/app/feed" className={WAY}>Pulse</Link>, plans in{' '}
      <Link href="/app/plans" className={WAY}>Plans</Link>, and an address in{' '}
      <Link href="/app/place/scout" className={WAY}>Look up an address</Link>.
    </p>
  );
}
