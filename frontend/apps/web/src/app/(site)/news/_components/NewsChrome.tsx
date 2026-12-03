import Link from 'next/link';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@pantopus/utils';
import { PantopusMark } from '@/components/brand/PantopusMark';
import type { NewsCrumb } from '@/lib/site/news';

// The local news pages' frame (/news and each place's page): a top bar with the brand, the breadcrumb, and the band
// that leads into the app. Server-rendered in the app's own tokens, light or dark with the system; a story's page has
// the reader's own top bar instead (PublicStoryReader).

/** The top bar, as wide as the page's own column (`wide`: /news's). */
export function NewsNav({ wide = false }: { wide?: boolean }) {
  return (
    <nav className="sticky top-0 z-50 border-b border-app-border-subtle bg-app-surface/90 backdrop-blur-md" aria-label="Pantopus News">
      <div className={`mx-auto flex h-16 items-center justify-between gap-3 px-4 sm:px-6 ${wide ? 'max-w-4xl' : 'max-w-3xl'}`}>
        <Link prefetch={false} href="/" className="flex min-w-0 items-center gap-2.5">
          <PantopusMark size={28} className="flex-shrink-0" />
          <span className="text-xl font-bold tracking-tight text-app-text">Pantopus</span>
          <span className="hidden text-sm font-semibold text-app-text-secondary sm:inline">
            <span aria-hidden="true">· </span>News
          </span>
        </Link>
        <div className="flex flex-shrink-0 items-center gap-2">
          <Link prefetch={false} href="/login" className="px-3 py-2 text-sm font-medium text-app-text-strong transition hover:text-primary-700 dark:hover:text-primary-300">
            Sign in
          </Link>
          <Link prefetch={false} href="/download" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-700">
            Get the app
          </Link>
        </div>
      </div>
    </nav>
  );
}

/** The visible breadcrumb; the page's structured data carries its own. The last step is this page. */
export function NewsBreadcrumb({ items }: { items: NewsCrumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-app-text-secondary">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 gap-y-1 p-0">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.name}-${i}`} className="flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true" className="text-app-text-muted">›</span> : null}
              {last ? (
                <span aria-current="page" className="font-medium text-app-text">{item.name}</span>
              ) : item.path ? (
                <Link prefetch={false} href={item.path} className="underline-offset-2 hover:text-primary-700 hover:underline dark:hover:text-primary-300">
                  {item.name}
                </Link>
              ) : (
                <span>{item.name}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The two store badges (white ones on a dark page), and the web sign-up. */
export function NewsAppButtons() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {IOS_APP_STORE_URL ? (
        <a href={IOS_APP_STORE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-lg">
          <picture>
            <source srcSet="/landing/badge-appstore-dark.svg" media="(prefers-color-scheme: dark)" />
            <img src="/landing/badge-appstore.svg" alt="Download on the App Store" width={132} height={44} />
          </picture>
        </a>
      ) : null}
      {ANDROID_PLAY_STORE_URL ? (
        <a href={ANDROID_PLAY_STORE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-lg">
          <picture>
            <source srcSet="/landing/badge-playstore-dark.svg" media="(prefers-color-scheme: dark)" />
            <img src="/landing/badge-playstore.svg" alt="Get it on Google Play" width={139} height={44} />
          </picture>
        </a>
      ) : null}
      <Link prefetch={false} href="/register" className="text-sm font-semibold text-primary-600 underline-offset-2 hover:underline dark:text-primary-400">
        Or sign up free on the web
      </Link>
    </div>
  );
}

/** The band that leads into the app: Today → Around you is where these briefs live for a person's own place. */
export function NewsAppBand({ title, text }: { title: string; text: string }) {
  return (
    <section className="mt-12 rounded-2xl border border-app bg-surface p-6 shadow-sm sm:p-8" aria-labelledby="news-app-title">
      <h2 id="news-app-title" className="aym-serif m-0 text-2xl font-bold leading-snug text-app-text">{title}</h2>
      <p className="mb-5 mt-2 max-w-2xl text-sm leading-relaxed text-app-text-secondary">{text}</p>
      <NewsAppButtons />
    </section>
  );
}
