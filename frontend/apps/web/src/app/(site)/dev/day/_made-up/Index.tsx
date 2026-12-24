import Link from 'next/link';
import { GROUPS, REAL } from './captions';

export default function Index() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-bold text-app-text">The designed screens</h1>
      <p className="mt-1 text-[15px] text-app-text-secondary">Made-up people, orders and prices. Development only. Nothing here reaches a server.</p>
      {GROUPS.map((group) => (
        <section key={group.title} className="mt-7">
          <h2 className="mb-2 text-[17px] font-bold text-app-text">{group.title}</h2>
          <ul className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface">
            {group.screens.map(([id, caption]) => <li key={id}><Link href={`/dev/day/${id}`} className="block px-4 py-3 text-[15px] font-medium text-app-text hover:bg-app-hover">{caption}</Link></li>)}
          </ul>
        </section>
      ))}
      <p className="mt-7 text-[15px]"><Link href="/dev/day/connected/all" className="font-semibold text-primary-600 hover:underline">The real components, answered by a made-up server</Link></p>
      <section className="mt-7">
        <h2 className="mb-2 text-[17px] font-bold text-app-text">On the real site already, with `taken_care_of` on</h2>
        <ul className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface">
          {REAL.map(([href, caption]) => <li key={href}><Link href={href} className="block px-4 py-3 text-[15px] font-medium text-app-text hover:bg-app-hover">{caption}</Link></li>)}
        </ul>
      </section>
    </main>
  );
}
