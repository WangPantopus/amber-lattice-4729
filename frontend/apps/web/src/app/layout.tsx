import type { Metadata, Viewport } from 'next';
import QueryProvider from '@/lib/query-provider';
import ToastContainer from '@/components/ui/ToastContainer';
import SendInChatHost from '@/components/chat/send/SendInChatHost';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import StylesheetsFirst from '@/components/StylesheetsFirst';
import VisitorCounts from '@/components/VisitorCounts';
import FrontendObservability from '@/components/FrontendObservability';
import { SITE_TITLE } from '@/lib/siteTitle';
import './globals.css';
// Leaflet's stylesheet is imported by the map components themselves (components/map/leaflet-setup.ts and
// each map that doesn't use it), so it loads with a map instead of blocking every page's first paint.

export const metadata: Metadata = {
  metadataBase: new URL('https://pantopus.com'),
  // Mirrors the wedge copy on /start, which is the canonical promise. This
  // is only the inherited default — /start and the other routes that carry
  // their own generateMetadata still win.
  title: SITE_TITLE,
  description:
    "Public records, local risks, and who's verified nearby - free, no account. Look up any U.S. address, then save your place to get daily updates.",
  // Declare ICO, SVG and Google-friendly 48px-multiple PNG icons explicitly so
  // Search, browsers and link unfurlers always find a crisp mark.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 24x24 32x32 48x48 64x64 128x128 256x256' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
      { url: '/icon-512.png', type: 'image/png', sizes: '512x512' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  alternates: {
    types: {
      'application/rss+xml': [
        { url: 'https://pantopus.com/news/feed.xml', title: 'Pantopus Local News' },
        { url: 'https://pantopus.com/guides/feed.xml', title: 'Pantopus Guides' },
      ],
    },
  },
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  themeColor: '#F0323B',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: a public news page's early script sets the reader's kept text size and paper on <html>
    // before the page is drawn (app/(site)/news/_components/NewsStoryPage.tsx); React leaves those attributes alone.
    <html lang="en" className="h-full" suppressHydrationWarning>
      <body className="min-h-full antialiased bg-app text-app selection:bg-primary-200/70 selection:text-app-text dark:selection:text-gray-950">
        <StylesheetsFirst />
        <QueryProvider>{children}<SendInChatHost /></QueryProvider>
        <ToastContainer />
        <ConfirmDialog />
        <VisitorCounts />
        <FrontendObservability />
      </body>
    </html>
  );
}
