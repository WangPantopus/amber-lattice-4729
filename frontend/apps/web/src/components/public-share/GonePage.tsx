import Link from 'next/link';
import OpenInAppButton from './OpenInAppButton';

/** What a shared link says once its listing or task is over. The two sides still reach theirs in the app. */
export default function GonePage({ title, text, about, app }: {
  title: string;
  text: string;
  /** The page that says what this part of Pantopus is. */
  about: { href: string; label: string };
  app: { appUrl: string; linkHref: string; fallbackUrl: string | null };
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-app px-4 text-app">
      <div className="w-full max-w-md rounded-3xl border border-app bg-surface p-8 text-center shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-app">{title}</h1>
        <p className="mt-3 text-base leading-7 text-app-text-secondary">{text}</p>
        <div className="mt-6 flex flex-col gap-3">
          <Link href={about.href} className="rounded-full bg-primary-600 px-4 py-3 text-sm font-semibold text-white hover:bg-primary-700">
            {about.label}
          </Link>
          <OpenInAppButton {...app} className="rounded-full border border-app px-4 py-3 text-center text-sm font-semibold text-app hover:bg-surface-muted">
            It was mine: open it in the app
          </OpenInAppButton>
        </div>
      </div>
    </main>
  );
}
