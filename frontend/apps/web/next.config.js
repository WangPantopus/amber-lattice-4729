const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');
const { mediaCspSources, mediaRemotePatterns } = require('./src/lib/media-hosts');

const defaultApiUrl =
  process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === 'development'
    ? 'http://127.0.0.1:8000'
    : 'http://localhost:8000');

// The root layout's scripts load on every page. The modules they share with a layout's
// or a page's scripts (the API client, React Query...) go out once, in one chunk the root
// layout loads, instead of also in those other chunks: webpack's default split (shared
// groups of 20 KB or more, at most 25 requests per entry) left the smaller shared groups
// copied into each, so a page loaded some modules twice. Every page loads the root layout,
// so no page gets code it didn't load already. 'app/layout' and 'main-app' are Next's names
// for the root layout's entry and the App Router's own; modules in the latter (React, Next)
// keep Next's split.
//
// #3427 added this and #3428 took it out: on the throttled profile, the chunk's early request
// delayed the stylesheets. Scripts now wait for the stylesheets (components/StylesheetsFirst.tsx);
// if that ever goes, time this again.
function shareRootLayoutModules(config) {
  const splitChunks = config.optimization && config.optimization.splitChunks;
  if (!splitChunks || !splitChunks.cacheGroups) return;
  splitChunks.cacheGroups.rootLayoutShared = {
    name: 'root-layout-shared',
    chunks: 'all',
    enforce: true,
    // Above webpack's default groups (-10, -20), below Next's lib and framework groups (30, 40).
    priority: 20,
    test(module, { chunkGraph }) {
      if (!module.type || !module.type.startsWith('javascript')) return false;
      let inRootLayout = false;
      let elsewhere = false;
      for (const chunk of chunkGraph.getModuleChunksIterable(module)) {
        if (chunk.name === 'main-app') return false;
        if (chunk.name === 'app/layout') inRootLayout = true;
        else elsewhere = true;
      }
      return inRootLayout && elsewhere;
    },
  };
}

// Grafana Faro (src/lib/faro.ts) reports from the two sites people use: production (pantopus-web's production
// deployment, NEXT_PUBLIC_APP_ENV=production) and staging (the dev branch, NEXT_PUBLIC_APP_ENV=staging). Previews,
// other branches and local builds send nothing. NEXT_PUBLIC_FARO_ENV=local turns it on for a local check only,
// sending to NEXT_PUBLIC_FARO_URL.
function faroEnvironment() {
  if (process.env.NEXT_PUBLIC_FARO_ENV === 'local') return 'local';
  const appEnvironment = (process.env.NEXT_PUBLIC_APP_ENV || '').toLowerCase();
  if (process.env.VERCEL_ENV === 'production' && ['production', 'prod'].includes(appEnvironment)) return 'production';
  if (appEnvironment === 'staging' && process.env.VERCEL_GIT_COMMIT_REF === 'dev') return 'staging';
  return '';
}

// Every fixed word in a page address (the folders under src/app that aren't [params], (groups), _private or
// @slots). Faro keeps these and turns every other segment of an address into ":id", so a link's code, an id or a
// username never leaves the browser (src/lib/faroRedact.ts).
function routeWords() {
  const fs = require('fs');
  const path = require('path');
  const words = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!/^[[(_@]/.test(entry.name)) words.add(entry.name);
      walk(path.join(dir, entry.name));
    }
  };
  walk(path.join(__dirname, 'src/app'));
  return [...words].sort().join(' ');
}

/** @type {import('next').NextConfig} */
const createNextConfig = (phase) => ({
  // Keep local dev output separate from production build output. Next build
  // and Next dev both write generated server chunks, so sharing .next can
  // corrupt localhost when background build checks run during manual testing.
  distDir:
    process.env.NEXT_DIST_DIR ||
    (phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next'),
  output: 'standalone',
  reactStrictMode: true,
  // Search engines and link-preview fetchers get a page's title, description, canonical and robots tags in <head>.
  // On a page rendered per request, Next sends those tags inside <body> whenever they are ready after the page's
  // first bytes, and it does so for any crawler it expects to run script, Googlebot among them (seen on /start, the
  // card pages and /property-records); a search engine may not read them there. Setting this replaces Next's own
  // list (next/dist/shared/lib/router/utils/html-bots.js), so that list is repeated here with Googlebot, the AI
  // assistants' fetchers and anything that calls itself a bot, crawler or spider added. A person's browser is not
  // matched and loads as before.
  htmlLimitedBots:
    /Googlebot|GoogleOther|[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|ChatGPT-User|Claude-User|Perplexity-User|meta-external|bot\b|crawler|spider/i,
  experimental: {
    // Moments accepts a 50 MiB video plus its JPEG poster and two moderation frames.
    middlewareClientMaxBodySize: '56mb',
    // Instant Screens (contract §3): a page visited in this tab reopens from the router's
    // memory instead of asking the server for its route again, so going back is instant and
    // works offline. Signed-in pages are thin client wrappers (their data loads in the
    // browser, kept by TanStack Query for the same 30 minutes), so a kept route carries no
    // account data. Defaults: dynamic 0 s, static 300 s.
    staleTimes: { dynamic: 1800, static: 1800 },
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  transpilePackages: ['@pantopus/api', '@pantopus/types', '@pantopus/utils', '@pantopus/ui-utils', '@pantopus/theme'],
  webpack(config, { dev, isServer }) {
    // Production browser bundles only (shareRootLayoutModules above).
    if (!dev && !isServer) shareRootLayoutModules(config);
    return config;
  },
  images: {
    // Next.js 16+: every `quality` passed to <Image /> must appear here (dev warning today).
    // Repo uses 75 (avatars/thumbs) and 80 (larger media / posts / listings).
    qualities: [75, 80],
    // Uploaded files live in Pantopus's own Supabase Storage or S3/CloudFront
    // (src/lib/media-hosts.js); /_next/image refuses every other host, so it
    // can't be used as a free image proxy. In development an <Image> whose host
    // is missing here throws and takes the whole page down.
    remotePatterns: [
      ...mediaRemotePatterns(),
      { protocol: 'https', hostname: 'pantopus.com' },
      { protocol: 'https', hostname: 'www.pantopus.com' },
      // Local storage only in development: in production these would let the
      // image optimizer fetch from the server's own internal addresses.
      ...(phase === PHASE_DEVELOPMENT_SERVER
        ? [
            { protocol: 'http', hostname: 'localhost' },
            { protocol: 'http', hostname: '127.0.0.1' },
          ]
        : []),
    ],
  },
  env: {
    NEXT_PUBLIC_API_URL: defaultApiUrl,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || 'https://www.pantopus.com',
    NEXT_PUBLIC_BUILD_SHA: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 10),
    NEXT_PUBLIC_FARO_ENV: faroEnvironment(),
    NEXT_PUBLIC_FARO_URL: process.env.NEXT_PUBLIC_FARO_ENV === 'local' ? process.env.NEXT_PUBLIC_FARO_URL || '' : '',
    NEXT_PUBLIC_ROUTE_WORDS: routeWords(),
  },
  // Serve .well-known files with correct Content-Type for Universal Links / App Links.
  // Deploy this app on BOTH https://www.pantopus.com and https://pantopus.com (or ensure
  // apex serves these URLs with 200 + same JSON — redirects on /.well-known can break verification).
  async headers() {
    // Every page: no plugin content and no <base> pointing elsewhere. The only
    // <object>s are PDF viewers (a post's attachment in the lightbox, private
    // claim evidence as checked in-memory bytes), so object-src admits this
    // site, blob: and Pantopus's own storage rather than 'none', which would
    // blank them; the fallback link inside <object> is what Android Chrome shows.
    const objectSources = [
      "'self'",
      'blob:',
      ...mediaCspSources(),
      ...(phase === PHASE_DEVELOPMENT_SERVER ? ['http://localhost:*', 'http://127.0.0.1:*'] : []),
    ];
    const pageCsp = `object-src ${objectSources.join(' ')}; base-uri 'self'`;
    return [
      {
        source: '/chat-offline',
        headers: [
          { key: 'X-Pantopus-Chat-Shell', value: '1' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/chat-service-worker.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache' }],
      },
      // Clickjacking protection for every page except booking embeds, which
      // other sites frame on purpose. Rules below override these per path.
      {
        source: '/((?!book/[^/]+/embed).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: `frame-ancestors 'none'; ${pageCsp}` },
        ],
      },
      // Booking embeds keep every directive but frame-ancestors.
      {
        source: '/book/:slug/embed',
        headers: [{ key: 'Content-Security-Policy', value: pageCsp }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        source: '/status/:token',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      // A letter's claim page: its link carries the claim token.
      {
        source: '/open/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      // Noindex header for signed-in, token and utility routes. A crawler sees it only
      // on a page it may fetch: a path robots.txt blocks can still be listed as a bare
      // address when linked publicly. /open/ (its header above), /cards/journey/,
      // /plan-link/ and /plan-invitation/ rely on their noindex header, so they must
      // stay crawlable (out of robots.ts's PRIVATE_PATHS). Bare /verify-claim and
      // /verify-residency stay indexable.
      ...[
        '/app/:path*',
        '/auth/:path*',
        '/dev/:path*',
        '/guest/:path*',
        '/invite/:path*',
        '/join/:path*',
        '/shared/:path*',
        '/session/:path*',
        '/unlisted',
        '/plan-link/:path*',
        '/plan-invitation/:path*',
        '/plans/unsubscribe',
        '/fridge-card/:path*',
        '/no-mail/:path*',
        '/cards/journey/:path*',
        '/start/record',
        '/identity-check/:path*',
        '/verify-claim/:code',
        '/verify-residency/:code',
        '/book/o/:path*',
        '/booking/:path*',
        '/support-trains/:path*',
      ].map((source) => ({
        source,
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      })),
      {
        source: '/.well-known/apple-app-site-association',
        headers: [{ key: 'Content-Type', value: 'application/json' }],
      },
      {
        source: '/.well-known/assetlinks.json',
        headers: [{ key: 'Content-Type', value: 'application/json' }],
      },
    ];
  },
  // Proxy API calls through Next.js so backend cookies are same-origin.
  async redirects() {
    return [
      // Resolve the app entry before React renders its server redirect. Keep
      // the destination relative so local and deployed hosts retain cookies.
      { source: '/app', destination: '/app/place', permanent: false },
      // Old /app addresses also redirect here: their redirect() pages render inside the
      // app shell's Suspense, so Next redirects on the client, which crashed with
      // "Rendered more hooks than during the previous render" (Next's Router). The Mailbox's old
      // addresses do the same in the middleware, after its launch cuts and sign-in redirect.
      { source: '/app/hub', destination: '/app/place', permanent: false },
      { source: '/app/control-center', destination: '/app/place', permanent: false },
      { source: '/app/neighborhood', destination: '/app/nearby', permanent: false },
      { source: '/app/businesses/new', destination: '/app/business/new', permanent: false },
      { source: '/app/chat/new', destination: '/app/chat', permanent: false },
      { source: '/invite/lease/:token', destination: '/app/homes/invite?type=lease&code=:token', permanent: false },
    ];
  },
  async rewrites() {
    const backendUrl = defaultApiUrl;
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
      // Socket.IO must be same-origin as the page so httpOnly `pantopus_access` is sent
      // (see SocketContext + backend/socket/chatSocketio.js cookie fallback for `__session__`).
      {
        source: '/socket.io/:path*',
        destination: `${backendUrl}/socket.io/:path*`,
      },
    ];
  },
});

module.exports = createNextConfig;
