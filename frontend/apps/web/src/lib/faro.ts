// Grafana Faro: the website's JavaScript errors and Core Web Vitals, for Grafana Cloud's Frontend Observability app
// "pantopus-web" (stack fondlake475). Loaded after the page is idle (components/FrontendObservability.tsx), only on
// the production and staging sites (next.config.js).
//
// What it sends: errors (type, message, stack), web vitals (LCP, INP, CLS, FCP, TTFB), and a session start per
// sampled visit, with the browser's name, version and OS. What it never sends: who the visitor is (no user, no
// account id), session replays, clicks or what was typed, console output, the addresses of the requests a page
// makes, or the visitor's location. Every address and string goes through faroRedact.ts first.
import {
  ErrorsInstrumentation,
  initializeFaro,
  SessionInstrumentation,
  ViewInstrumentation,
  WebVitalsInstrumentation,
  type Faro,
  type TransportItem,
} from '@grafana/faro-web-sdk';
import { redactDeep, redactPath, redactUrl } from './faroRedact';

// The app's collector address. It is public by design: it only accepts data, and only from the allowed origins
// set in Grafana (pantopus.com, www.pantopus.com, staging.pantopus.com).
const COLLECTOR_URL = 'https://faro-collector-prod-us-west-0.grafana.net/collect/ddd53951fdb48da7cc6237ad2007cbb5';

// Grafana Cloud Free counts 50,000 sessions a month across both sites; production keeps 3 visits in 10.
const ENVIRONMENTS: Record<string, { url: string; samplingRate: number }> = {
  production: { url: COLLECTOR_URL, samplingRate: 0.3 },
  staging: { url: COLLECTOR_URL, samplingRate: 1 },
  local: { url: process.env.NEXT_PUBLIC_FARO_URL || '', samplingRate: 1 },
};

let faro: Faro | null = null;

function safeItem(item: TransportItem): TransportItem {
  const { user: _user, ...meta } = item.meta;
  // The page the item was captured on (a batch can leave after the next page opened).
  const href = meta.page?.url || window.location.href;
  let pathname = '/';
  try {
    pathname = new URL(href).pathname;
  } catch {}
  const page = { url: redactUrl(href), id: redactPath(pathname) };
  const browser = meta.browser ? { ...meta.browser, userAgent: undefined } : undefined;
  return {
    ...item,
    payload: redactDeep(item.payload),
    meta: redactDeep({ ...meta, page, ...(browser ? { browser } : {}) }),
  };
}

/** Starts Faro once, where this build reports. */
export function startFaro(): void {
  const environment = process.env.NEXT_PUBLIC_FARO_ENV || '';
  const settings = ENVIRONMENTS[environment];
  if (faro || !settings?.url || typeof window === 'undefined') return;
  faro = initializeFaro({
    url: settings.url,
    app: {
      name: 'pantopus-web',
      version: process.env.NEXT_PUBLIC_BUILD_SHA || 'unknown',
      environment,
    },
    sessionTracking: { enabled: true, persistent: false, samplingRate: settings.samplingRate },
    trackGeolocation: false,
    trackResources: false,
    webVitalsInstrumentation: { trackAttributionSources: false },
    pageTracking: { generatePageId: (location) => redactPath(location.pathname) },
    instrumentations: [
      new ErrorsInstrumentation(),
      new WebVitalsInstrumentation(),
      new SessionInstrumentation(),
      new ViewInstrumentation(),
    ],
    beforeSend: safeItem,
    // Other scripts on the page can't reach it through window.faro (to name a user, say).
    preventGlobalExposure: true,
  });
}

/** An error a React error boundary caught (it never reaches window.onerror). Nothing happens while Faro is off. */
export function reportCaughtError(error: unknown): void {
  if (!faro || !(error instanceof Error)) return;
  faro.api.pushError(error, { type: 'react-error-boundary' });
}
