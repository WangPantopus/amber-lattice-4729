import Link from 'next/link';
import { LayoutDashboard } from 'lucide-react';
import credits from './credits.json';
import { jsonLd, webPageLd } from '@/lib/site/jsonLd';
import { publicPageMetadata } from '@/lib/site/pageMetadata';
import SiteFooter from '@/components/site/SiteFooter';

// ─────────────────────────────────────────────────────────────────────────────
// Pantopus — /about/data-sources
// frontend/apps/web/src/app/(site)/about/data-sources/page.tsx
//
// The credit each publisher of an address or property file asks for. credits.json holds the list;
// scripts/property-index/credits-report.cjs compares it with the rights register.
// ─────────────────────────────────────────────────────────────────────────────

type CreditRow = {
  id: string;
  publisher: string;
  url: string;
  license: string;
  license_url?: string;
  dataset?: string;
  statement?: string;
};


export const metadata = publicPageMetadata({
  path: '/about/data-sources',
  title: 'Data sources for address and property records',
  description:
    "The public files behind Pantopus's address and property records: who publishes each one, the license it comes under, and the credit each publisher asks for.",
});

export default function DataSourcesPage() {
  return (
    <div className="min-h-screen bg-app-surface">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            webPageLd({
              path: '/about/data-sources',
              name: 'Data sources for address and property records',
              description:
                "The public files behind Pantopus's address and property records: who publishes each one, the license it comes under, and the credit each publisher asks for.",
              breadcrumb: [
                { name: 'About', path: '/about' },
                { name: 'Data sources', path: '/about/data-sources' },
              ],
            }),
          ),
        }}
      />
      <SiteNav />

      <main>
        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-10">
          <h1 className="text-4xl md:text-5xl font-extrabold text-app-text dark:text-white leading-tight tracking-tight mb-5">
            Data sources
          </h1>
          <p className="text-lg text-app-text-secondary dark:text-app-text-muted leading-relaxed mb-4">
            Pantopus&apos;s address and property records come from public files. These publishers ask to be credited.
          </p>
          <p className="text-app-text-secondary dark:text-app-text-muted leading-relaxed mb-4">
            We standardize each file and combine it with others, so what you see in Pantopus has been changed from the original. No publisher here endorses Pantopus or its use of their data, and each provides its data as is, without warranty.
          </p>
          <p className="text-sm text-app-text-muted dark:text-app-text-secondary">
            Last updated: {credits.updated}
          </p>
        </section>

        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 space-y-12">
          {credits.groups.map((group) => (
            <div key={group.title}>
              <h2 className="text-2xl font-bold text-app-text dark:text-white mb-2">{group.title}</h2>
              {group.note ? (
                <p className="text-app-text-secondary dark:text-app-text-muted leading-relaxed mb-2">{group.note}</p>
              ) : null}
              <ul className="divide-y divide-app-border-subtle">
                {(group.sources as CreditRow[]).map((source) => (
                  <CreditItem key={source.id} source={source} />
                ))}
              </ul>
            </div>
          ))}

          <div>
            <h2 className="text-2xl font-bold text-app-text dark:text-white mb-2">Business catalog public records</h2>
            <p className="text-app-text-secondary dark:text-app-text-muted leading-relaxed mb-2">
              Pantopus also indexes official public business, licensing, and food-safety registries published by federal, state, county, and municipal agencies. Publishers requesting a specific notice are listed below.
            </p>
            <ul className="divide-y divide-app-border-subtle">
              <CreditItem
                source={{
                  id: 'city-of-chicago-business-data',
                  publisher: 'City of Chicago Data Portal',
                  url: 'https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html',
                  dataset: 'Business Licenses – Current Active and Food Inspections',
                  statement:
                    "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
                  license: 'City of Chicago Data Terms of Use',
                  license_url: 'https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html',
                }}
              />
              <CreditItem
                source={{
                  id: 'iowa-active-business-entities',
                  publisher: 'Iowa Secretary of State',
                  url: 'https://data.iowa.gov/catalog/dataset/554',
                  dataset: 'Active Iowa Business Entities',
                  statement: 'Combined with other public records and changed for use in Pantopus.',
                  license: 'Creative Commons Attribution 4.0',
                  license_url: 'https://creativecommons.org/licenses/by/4.0/',
                }}
              />
            </ul>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function CreditItem({ source }: { source: CreditRow }) {
  const linkClass = 'text-primary-700 dark:text-primary-300 underline underline-offset-2 hover:decoration-2 break-words';
  return (
    <li className="py-4">
      <a href={source.url} target="_blank" rel="noopener noreferrer" className={`font-semibold ${linkClass}`}>
        {source.publisher}
      </a>
      {source.dataset ? (
        <p className="mt-1 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed">{source.dataset}</p>
      ) : null}
      {source.statement ? (
        <p className="mt-1 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed break-words">{source.statement}</p>
      ) : null}
      <p className="mt-1 text-sm text-app-text-muted dark:text-app-text-secondary">
        {source.license_url ? (
          <a href={source.license_url} target="_blank" rel="noopener noreferrer" className={linkClass}>{source.license}</a>
        ) : source.license}
      </p>
    </li>
  );
}

function SiteNav() {
  return (
    <nav className="sticky top-0 z-50 bg-app-surface/90 backdrop-blur-md border-b border-app-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <Link href="/" className="flex items-center gap-2.5">
            <LayoutDashboard className="w-7 h-7 text-primary-600" />
            <div className="flex flex-col leading-none">
              <span className="text-xl font-bold tracking-tight text-primary-700 dark:text-primary-400">Pantopus</span>
              <span className="hidden sm:block text-[10px] font-medium text-app-text-muted dark:text-app-text-secondary tracking-wide uppercase">Real life, connected</span>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/login" className="text-sm font-medium text-app-text-strong hover:text-primary-700 dark:hover:text-primary-300 px-3 py-2 transition">
              Sign in
            </Link>
            <Link href="/register" className="text-sm font-semibold bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 transition">
              Get started free
            </Link>
          </div>
        </div>
      </div>
    </nav>
  );
}
