// ============================================================
// Place — Today / Environment detail (C3).
// Current conditions + hourly + 5-day, AQI with its scale and plain
// meaning, NWS alerts (list or "no active alerts"), and the sun arc.
// Post-v1 rows (pollen, trash, outages) render as "coming soon".
// Everything reads from the `today` group of the PlaceIntelligence
// contract and degrades section-by-section.
// ============================================================

'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { LucideIcon } from 'lucide-react';
import type {
  PlaceIntelligence,
  PlaceWeatherData,
  PlaceWeatherDay,
  PlaceAirQualityData,
  PlaceAlertsData,
  PlaceWeatherAlert,
  PlaceSunriseSunsetData,
  PlaceGoodDayData,
  PlaceAddressCalendarData,
  PlaceBlockDensityData,
  PlaceYourHomeData,
  GoodDayVerdict,
  WeatherConditionCode,
  AirQualityCategory,
} from '@pantopus/types';
import {
  Sun,
  Cloud,
  CloudSun,
  CloudRain,
  CloudSnow,
  CloudFog,
  CloudHail,
  CloudLightning,
  Wind,
  Sunrise,
  Check,
  Flower2,
  Trash2,
  ZapOff,
} from 'lucide-react';
import { SectionCard, DetailHeader, DetailSectionLabel, SourceNote, ComingSoonRow } from '@/components/archetypes/place';
import { findPlaceSection, detailAddress } from './sections';
import AddressCalendarCard from './AddressCalendarCard';
import { TODAY_COMING_UP_ID, requestPickupLight } from './pickupSaved';
import SkyCard from '@/components/sky/SkyCard';
import SunCard from '@/components/sky/SunCard';
import type { TodaySkyInput } from '@/components/sky/todaySky';
import { fmtSunDay, fmtTime, statusToState } from './format';

// ── Weather glyphs — condition → lucide icon + token tint ────
// sun amber == app-warning; rain/snow == sky primary; rest == muted.
const WX: Record<WeatherConditionCode, { icon: LucideIcon; tint: string }> = {
  clear: { icon: Sun, tint: 'text-app-warning' },
  partly_cloudy: { icon: CloudSun, tint: 'text-app-text-muted' },
  cloudy: { icon: Cloud, tint: 'text-app-text-muted' },
  fog: { icon: CloudFog, tint: 'text-app-text-muted' },
  rain: { icon: CloudRain, tint: 'text-app-link' },
  snow: { icon: CloudSnow, tint: 'text-primary-400' },
  sleet: { icon: CloudHail, tint: 'text-app-link' },
  thunderstorm: { icon: CloudLightning, tint: 'text-app-warning' },
  wind: { icon: Wind, tint: 'text-app-text-muted' },
};

function WxGlyph({ code, size = 22 }: { code: WeatherConditionCode; size?: number }) {
  const w = WX[code] ?? WX.cloudy;
  const Icon = w.icon;
  return <Icon size={size} strokeWidth={2} className={w.tint} />;
}

function fmtHour(iso: string, isNow: boolean): string {
  if (isNow) return 'Now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  let h = d.getHours();
  const suffix = h >= 12 ? 'p' : 'a';
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}${suffix}`;
}

function fmtDay(iso: string, isToday: boolean): string {
  if (isToday) return 'Today';
  // A forecast day is a calendar date ("2026-12-03"): read as UTC midnight it showed the day before west of UTC.
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { weekday: 'short' });
}

// ── Now / current conditions, over the living sky ───────────
function NowCard({ data, sky, at }: { data: PlaceWeatherData; sky: TodaySkyInput; at: number }) {
  const chips: string[] = [];
  if (data.high_f != null && data.low_f != null) chips.push(`H ${Math.round(data.high_f)}° · L ${Math.round(data.low_f)}°`);
  if (data.feels_like_f != null) chips.push(`Feels like ${Math.round(data.feels_like_f)}°`);
  // From 15 mph, as on the apps.
  if (data.wind_mph != null && Math.round(data.wind_mph) >= 15) chips.push(`Wind ${Math.round(data.wind_mph)} mph`);
  return <SkyCard input={sky} at={at} temp={data.current_temp_f} label={data.condition_label} chips={chips} className="rounded-2xl shadow-sm" />;
}

// ── Hourly strip ────────────────────────────────────────────
function HourlyStrip({ data }: { data: PlaceWeatherData }) {
  const hours = data.hourly.slice(0, 12);
  if (hours.length === 0) return null;
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm py-3.5 px-1">
      {/* Focusable so a keyboard can scroll the hours. */}
      <div className="flex overflow-x-auto gap-0.5 pb-0.5 rounded-lg" tabIndex={0} role="region" aria-label="Hourly forecast">
        {hours.map((h, i) => (
          <div key={h.time + i} className="flex-none w-14 flex flex-col items-center gap-2 py-0.5">
            <span className={`text-[13px] font-semibold ${i === 0 ? 'text-app-text' : 'text-app-text-secondary'}`}>{fmtHour(h.time, i === 0)}</span>
            <WxGlyph code={h.condition_code} size={21} />
            <span className="text-[15px] font-semibold text-app-text">{Math.round(h.temp_f)}°</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 5-day forecast ──────────────────────────────────────────
function ForecastRow({ day, isToday, isLast, lo, hi }: { day: PlaceWeatherDay; isToday: boolean; isLast: boolean; lo: number; hi: number }) {
  const span = Math.max(1, hi - lo);
  const left = ((day.low_f - lo) / span) * 100;
  const width = ((day.high_f - day.low_f) / span) * 100;
  return (
    <div className={`flex items-center gap-3 px-4 py-2.5 ${isLast ? '' : 'border-b border-app-border-subtle'}`}>
      <span className="w-11 text-[14.5px] font-semibold text-app-text shrink-0">{fmtDay(day.date, isToday)}</span>
      <span className="w-[30px] flex justify-center shrink-0"><WxGlyph code={day.condition_code} size={19} /></span>
      <span className={`w-7 text-[12.5px] font-semibold shrink-0 ${day.precip_chance > 0 ? 'text-app-link' : 'text-transparent'}`}>{day.precip_chance > 0 ? `${day.precip_chance}%` : '–'}</span>
      <span className="w-6 text-[14.5px] text-app-text-muted text-right shrink-0">{Math.round(day.low_f)}°</span>
      <div className="flex-1 h-[5px] rounded-full bg-app-surface-sunken relative min-w-[40px]">
        {/* warm-to-cool range fill — sky→amber, mapped to tokens */}
        <div className="absolute inset-y-0 rounded-full bg-gradient-to-r from-primary-400 to-app-warning-solid" style={{ left: `${left}%`, width: `${Math.max(width, 4)}%` }} />
      </div>
      <span className="w-6 text-[14.5px] font-semibold text-app-text text-right shrink-0">{Math.round(day.high_f)}°</span>
    </div>
  );
}

function ForecastList({ data }: { data: PlaceWeatherData }) {
  const days = data.daily.slice(0, 5);
  if (days.length === 0) return null;
  const lows = days.map((d) => d.low_f);
  const highs = days.map((d) => d.high_f);
  const lo = Math.min(...lows) - 2;
  const hi = Math.max(...highs) + 2;
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm overflow-hidden">
      {days.map((d, i) => (
        <ForecastRow key={d.date} day={d} isToday={i === 0} isLast={i === days.length - 1} lo={lo} hi={hi} />
      ))}
    </div>
  );
}

// ── AQI — EPA index with its 6-band scale + plain meaning ───
// The six band colors are the standardized US EPA AQI category colors;
// they're a data-viz scale with no design-token equivalent.
const AQI_BANDS = ['#16A34A', '#EAB308', '#F97316', '#DC2626', '#7C3AED', '#7F1D1D'];
// The category word in the band's hue, at a shade that reads (AA) on each theme's card;
// the bar and marker keep the EPA hues above.
const AQI_LABEL_CLASSES = [
  'text-green-700 dark:text-green-400',
  'text-yellow-700 dark:text-yellow-400',
  'text-orange-700 dark:text-orange-400',
  'text-red-700 dark:text-red-400',
  'text-violet-700 dark:text-violet-400',
  'text-red-900 dark:text-red-300',
];
const AQI_BAND_LABELS = ['Good', 'Mod', 'USG', 'Unhlthy', 'V.Unhl', 'Hazard'];
const AQI_BREAKS = [0, 50, 100, 150, 200, 300, 500];

const AQI_BAND_INDEX: Record<AirQualityCategory, number> = {
  good: 0,
  moderate: 1,
  unhealthy_sensitive: 2,
  unhealthy: 3,
  very_unhealthy: 4,
  hazardous: 5,
};

// The server sends pollutant tokens ("pm25", "ozone"); show their usual names.
const POLLUTANT_LABELS: Record<string, string> = { pm25: 'PM2.5', pm10: 'PM10', ozone: 'Ozone', no2: 'NO2', so2: 'SO2', co: 'CO' };

function pollutantLabel(token: string): string {
  return POLLUTANT_LABELS[token.toLowerCase()] ?? token.toUpperCase();
}

function aqiMarkerPct(index: number): number {
  const v = Math.max(0, Math.min(500, index));
  for (let b = 0; b < AQI_BREAKS.length - 1; b += 1) {
    if (v <= AQI_BREAKS[b + 1]) {
      const within = (v - AQI_BREAKS[b]) / (AQI_BREAKS[b + 1] - AQI_BREAKS[b]);
      return ((b + within) / 6) * 100;
    }
  }
  return 100;
}

function AqiCard({ data }: { data: PlaceAirQualityData }) {
  const band = AQI_BAND_INDEX[data.category] ?? 0;
  const labelColor = AQI_BANDS[band];
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]">
      <div className="flex items-end justify-between mb-4">
        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-[38px] leading-10 font-semibold -tracking-[0.02em] text-app-text">{data.index}</span>
            <span className={`text-base font-semibold ${AQI_LABEL_CLASSES[band]}`}>{data.category_label}</span>
          </div>
          <div className="text-[13px] text-app-text-secondary mt-0.5">
            US Air Quality Index{data.dominant_pollutant ? ` (${pollutantLabel(data.dominant_pollutant)})` : ''}
          </div>
        </div>
        <span className="w-11 h-11 rounded-xl bg-app-home-bg flex items-center justify-center shrink-0">
          <Wind size={23} strokeWidth={2} className="text-app-home" />
        </span>
      </div>

      <div className="relative mb-2">
        <div className="flex h-2 rounded-full overflow-hidden">
          {AQI_BANDS.map((c, i) => (
            <div key={i} className="flex-1" style={{ background: c }} />
          ))}
        </div>
        <div
          className="absolute -top-[3px] w-3.5 h-3.5 rounded-full bg-app-surface shadow"
          style={{ left: `${aqiMarkerPct(data.index)}%`, transform: 'translateX(-50%)', border: `3px solid ${labelColor}` }}
        />
      </div>
      <div className="flex justify-between text-[9.5px] font-semibold uppercase tracking-[0.01em] text-app-text-muted">
        {AQI_BAND_LABELS.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </div>

      {data.health_message ? (
        <div className="text-[14px] text-app-text-strong leading-5 mt-3.5 pt-3.5 border-t border-app-border-subtle">
          <span className="font-semibold">What it means:</span> {data.health_message}
        </div>
      ) : null}
    </div>
  );
}

// ── Alerts — list, or the calm "no active alerts" card ──────

/** "Camas, WA": the home's town, the most a shared alert says about where it is; null without both (as in the apps). */
function alertTown(place: { city?: string | null; state?: string | null } | null | undefined): string | null {
  const city = place?.city?.trim();
  const state = place?.state?.trim();
  return city && state ? `${city}, ${state}` : null;
}

/**
 * Shares the alert's name and the public page that shows the town's weather, air and alerts to anyone, signed out
 * (`/start?address=`; founder, 2026-11-29: what can be public is shareable). Never the home's street. A browser with
 * no share sheet copies the link.
 */
export async function shareAlert(event: string, town: string): Promise<'shared' | 'copied' | null> {
  const url = `https://pantopus.com/start?address=${encodeURIComponent(town)}`;
  const text = `${event || 'Weather alert'} for ${town}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: text, text, url });
      return 'shared';
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return null;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return 'copied';
  } catch {
    return null;
  }
}

function AlertRow({ alert, town }: { alert: PlaceWeatherAlert; town: string | null }) {
  const [shared, setShared] = useState<'shared' | 'copied' | null>(null);
  const warn = alert.severity === 'warning';
  const wrap = warn ? 'bg-app-error-bg border-app-error-light' : 'bg-app-warning-bg border-app-warning-light';
  const tile = warn ? 'bg-app-error-light text-app-error' : 'bg-app-warning-light text-app-warning';
  const accent = warn ? 'text-app-error' : 'text-app-warning';
  return (
    <div className={`rounded-2xl shadow-sm p-[15px] border ${wrap}`}>
      <div className="flex items-center gap-3 mb-2.5">
        <span className={`w-[34px] h-[34px] rounded-[9px] flex items-center justify-center shrink-0 ${tile}`}>
          <Wind size={18} strokeWidth={2} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-bold text-app-text -tracking-[0.01em]">{alert.event}</div>
          {alert.headline ? <div className={`text-[12.5px] font-semibold mt-0.5 ${accent}`}>{alert.headline}</div> : null}
        </div>
      </div>
      {alert.description ? <div className="text-[13.5px] text-app-text-strong leading-[19px]">{alert.description}</div> : null}
      {town ? (
        <button
          type="button"
          data-testid="today.advisory.share"
          onClick={() => void shareAlert(alert.event, town).then(setShared)}
          className={`mt-2 min-h-[44px] text-[13.5px] font-semibold ${accent}`}
        >
          {shared === 'copied' ? 'Link copied' : 'Share'}
        </button>
      ) : null}
    </div>
  );
}

function AlertsCard({ data, town }: { data: PlaceAlertsData; town: string | null }) {
  if (!data.active || data.active.length === 0) {
    return (
      <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-4 flex items-center gap-3">
        <span className="w-10 h-10 rounded-[11px] bg-app-home-bg flex items-center justify-center shrink-0">
          <Check size={21} strokeWidth={2.5} className="text-app-home" />
        </span>
        <div>
          <div className="text-[15px] font-semibold text-app-text">No active alerts</div>
          <div className="text-[13px] text-app-text-secondary mt-0.5">No weather or hazard warnings for your area.</div>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {data.active.map((a) => (
        <AlertRow key={a.id} alert={a} town={town} />
      ))}
    </div>
  );
}

// ── Good day to… ────────────────────────────────────────────
// Verdicts, not readings. Each tile answers one everyday question and
// shows the numbers behind it on tap — an opinionated tile that won't
// show its inputs is worse than no tile, because one visibly wrong
// verdict discredits every other card here.
const VERDICT_TINT: Record<GoodDayVerdict, { chip: string; frame: string }> = {
  yes: { chip: 'text-app-success', frame: 'border-app-success-light' },
  caution: { chip: 'text-app-warning', frame: 'border-app-warning-light' },
  no: { chip: 'text-app-text-muted', frame: 'border-app-border' },
};

function GoodDayRow({ data }: { data: PlaceGoodDayData }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const tiles = data.tiles.slice(0, 5);
  if (tiles.length === 0) return null;
  const open = tiles.find((t) => t.id === openId) ?? null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex overflow-x-auto gap-2 pb-0.5 -mx-1 px-1">
        {tiles.map((tile) => {
          // Fallback, not a raw index — an unknown verdict would throw
          // on .frame and blank the Today page.
          const tint = VERDICT_TINT[tile.verdict] ?? VERDICT_TINT.no;
          const isOpen = tile.id === openId;
          return (
            <button
              key={tile.id}
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : tile.id)}
              className={`flex-none w-[104px] flex flex-col items-start gap-1.5 rounded-2xl border bg-app-surface shadow-sm px-3 py-3 text-left transition-colors hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 ${isOpen ? 'border-app-border-strong' : tint.frame}`}
            >
              <span className="text-[19px] leading-none" aria-hidden="true">{tile.glyph}</span>
              <span className="text-[12.5px] font-semibold text-app-text-secondary leading-tight">{tile.label}</span>
              <span className={`text-[13px] font-semibold leading-tight ${tint.chip}`}>{tile.answer}</span>
            </button>
          );
        })}
      </div>
      {open ? (
        <div className="bg-app-surface-sunken border border-app-border-subtle rounded-xl px-3.5 py-2.5">
          <div className="text-[12px] font-semibold text-app-text-secondary mb-0.5">{open.label}</div>
          <div className="text-[13.5px] text-app-text-strong leading-[19px]">{open.because}</div>
        </div>
      ) : null}
    </div>
  );
}


/**
 * [embedded]: inside the Today tab (a claim in review's address), which has its own title: the address line
 * replaces the page header.
 * [todayShowsThisHome]: the Today tab lists this home's dates under "Coming up at home" (it is the person's
 * primary home), so a saved pickup schedule offers "See it in Today".
 */
export default function TodayDetail({
  intelligence,
  homeId = null,
  embedded = false,
  todayShowsThisHome = false,
}: { intelligence: PlaceIntelligence; homeId?: string | null; embedded?: boolean; todayShowsThisHome?: boolean }) {
  const router = useRouter();
  const seeInToday = () => {
    requestPickupLight();
    router.push(`/app/today#${TODAY_COMING_UP_ID}`);
  };
  const calendar = findPlaceSection(intelligence, 'address_calendar');
  const calendarReady = calendar && (calendar.status === 'ready' || calendar.status === 'stale' || calendar.status === 'partial') && calendar.data;
  // A municipality without defaults still has an editable household calendar.
  // Read through the authorized endpoint; never infer access from public data.
  const fallbackCalendar = useQuery({
    queryKey: ['household-calendar', homeId],
    queryFn: () => api.getAddressCalendar(homeId!),
    enabled: Boolean(homeId && !calendarReady),
    staleTime: 0,
  });
  const calendarData = calendarReady ? calendar!.data as PlaceAddressCalendarData : fallbackCalendar.data?.calendar;
  const weather = findPlaceSection(intelligence, 'weather');
  const aqi = findPlaceSection(intelligence, 'air_quality');
  const alerts = findPlaceSection(intelligence, 'alerts');
  const sun = findPlaceSection(intelligence, 'sunrise_sunset');
  const goodDay = findPlaceSection(intelligence, 'good_day_to');
  const goodDayReady = goodDay && (goodDay.status === 'ready' || goodDay.status === 'stale' || goodDay.status === 'partial') && goodDay.data;

  const weatherReady = weather && (weather.status === 'ready' || weather.status === 'stale' || weather.status === 'partial') && weather.data;
  const aqiReady = aqi && (aqi.status === 'ready' || aqi.status === 'stale' || aqi.status === 'partial') && aqi.data;
  const alertsReady = alerts && (alerts.status === 'ready' || alerts.status === 'stale' || alerts.status === 'partial') && alerts.data;
  const sunReady = sun && (sun.status === 'ready' || sun.status === 'stale' || sun.status === 'partial') && sun.data;

  // The Weather box's sky reads what this page already has: the home and the block's density bucket
  // come from their own sections, and locked or unavailable ones leave the scene's first house and no lights.
  const yourHome = findPlaceSection(intelligence, 'your_home')?.data as PlaceYourHomeData | null | undefined;
  const density = findPlaceSection(intelligence, 'block_density')?.data as PlaceBlockDensityData | null | undefined;
  const sky = useMemo<TodaySkyInput | null>(() => {
    if (!weatherReady) return null;
    const data = weather!.data as PlaceWeatherData;
    const sunData = sunReady ? sun!.data as PlaceSunriseSunsetData : null;
    const air = aqiReady ? aqi!.data as PlaceAirQualityData : null;
    return {
      condition: data.condition_code,
      tempF: data.current_temp_f,
      sunrise: sunData?.sunrise_utc ?? sunData?.sunrise,
      sunset: sunData?.sunset_utc ?? sunData?.sunset,
      timeZone: sunData?.time_zone,
      windMph: data.wind_mph,
      windFrom: data.wind_direction,
      hourly: data.hourly,
      air: air ? { index: air.index, pollutant: air.dominant_pollutant } : null,
      pickups: calendarData?.upcoming,
      house: yourHome?.house,
      homeType: yourHome?.home_type,
      density: density?.bucket,
    };
    // The sections' data objects change only with a new read.
  }, [weather, sun, aqi, weatherReady, sunReady, aqiReady, calendarData, yourHome, density]);

  return (
    <>
      {embedded ? (
        <p className="text-[12.5px] font-medium text-app-text-muted truncate">{detailAddress(intelligence.place)}</p>
      ) : (
        <DetailHeader title="Today" address={detailAddress(intelligence.place)} />
      )}
      <div className={embedded ? 'pt-1' : 'px-4 sm:px-5 pt-1 pb-16'}>

        <DetailSectionLabel>Weather</DetailSectionLabel>
        {weatherReady ? (
          <div className="flex flex-col gap-2.5">
            <NowCard data={weather!.data as PlaceWeatherData} sky={sky!} at={Date.parse(intelligence.generated_at)} />
            <HourlyStrip data={weather!.data as PlaceWeatherData} />
            <ForecastList data={weather!.data as PlaceWeatherData} />
          </div>
        ) : (
          <SectionCard icon={CloudSun} title="Weather" state={weather ? statusToState(weather.status) : 'unavailable'} caption={weather?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {weather?.source ? <SourceNote name={weather.source} asOf={fmtTime(weather.as_of) ? `as of ${fmtTime(weather.as_of)}` : undefined} /> : null}

        {goodDayReady ? (
          <>
            <DetailSectionLabel>Good day to…</DetailSectionLabel>
            <GoodDayRow data={goodDay!.data as PlaceGoodDayData} />
            {goodDay?.source ? <SourceNote name={goodDay.source} asOf={fmtTime(goodDay.as_of) ? `as of ${fmtTime(goodDay.as_of)}` : undefined} /> : null}
          </>
        ) : null}

        <DetailSectionLabel>Air quality</DetailSectionLabel>
        {aqiReady ? (
          <AqiCard data={aqi!.data as PlaceAirQualityData} />
        ) : (
          <SectionCard icon={Wind} title="Air quality" state={aqi ? statusToState(aqi.status) : 'unavailable'} caption={aqi?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {aqi?.source ? <SourceNote name={aqi.source} asOf={fmtTime(aqi.as_of) ? `as of ${fmtTime(aqi.as_of)}` : undefined} /> : null}

        <DetailSectionLabel>Alerts</DetailSectionLabel>
        {alertsReady ? (
          <AlertsCard data={alerts!.data as PlaceAlertsData} town={alertTown(intelligence.place)} />
        ) : (
          <SectionCard icon={Check} title="Alerts" state={alerts ? statusToState(alerts.status) : 'unavailable'} caption={alerts?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {alerts?.source ? <SourceNote name={alerts.source} asOf="live" /> : null}

        <DetailSectionLabel>Sun</DetailSectionLabel>
        {sunReady ? (
          <SunCard data={sun!.data as PlaceSunriseSunsetData} />
        ) : (
          <SectionCard icon={Sunrise} title="Sunrise & sunset" state={sun ? statusToState(sun.status) : 'unavailable'} caption={sun?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {sun?.source ? <SourceNote name={sun.source} asOf={sunReady ? fmtSunDay((sun!.data as PlaceSunriseSunsetData).sunrise) : undefined} /> : null}

        {/* The address calendar (Wedge Phase 2, D6): what recurs at THIS address. */}
        <DetailSectionLabel>At this address</DetailSectionLabel>
        {calendarData ? (
          <AddressCalendarCard homeId={homeId} data={calendarData} onSeeInToday={homeId && todayShowsThisHome ? seeInToday : undefined} />
        ) : (
          <SectionCard icon={Trash2} title="Pickup days, tax dates, hearings" state={calendar ? statusToState(calendar.status) : 'unavailable'} caption={calendar?.unavailable_reason ?? 'No calendar for this address yet.'} onRetry={() => window.location.reload()} />
        )}
        {calendar?.source ? <SourceNote name={calendar.source} asOf="next two weeks" /> : null}

        <DetailSectionLabel>Coming soon</DetailSectionLabel>
        <div className="flex flex-col gap-2">
          <ComingSoonRow icon={Flower2} title="Allergen & pollen" sub="Tree, grass, and weed pollen counts" />
          <ComingSoonRow icon={ZapOff} title="Power outages" sub="Live outage map for your block" />
        </div>
      </div>
    </>
  );
}

// ── The place's day on Today's At home ──────────────────────
// One Today on the web (founder, 2026-12-03): Today's At home shows everything this page shows, beside the briefing
// and without what the two said twice, as the apps' At home does. These are this page's parts, drawn as here.

type AnySection = { status: string; data?: unknown } | undefined;
const isShown = (section: AnySection): boolean =>
  !!section && (section.status === 'ready' || section.status === 'stale' || section.status === 'partial') && !!section.data;

/** Whether the place has this part to show (so Today leaves the briefing's own copy of it out). */
export function placeShows(intelligence: PlaceIntelligence, id: 'air_quality' | 'alerts'): boolean {
  // Alerts count once the section is there at all: its "unavailable" card says so in place of the briefing's list.
  return id === 'alerts' ? !!findPlaceSection(intelligence, 'alerts') : isShown(findPlaceSection(intelligence, id));
}

/** What the place adds to the briefing's sky: its wind, the hours ahead, the air, the home's outline, the block's lights. */
export function placeSkyExtras(intelligence: PlaceIntelligence): Partial<TodaySkyInput> {
  const weather = findPlaceSection(intelligence, 'weather');
  const aqi = findPlaceSection(intelligence, 'air_quality');
  const data = isShown(weather) ? weather!.data as PlaceWeatherData : null;
  const air = isShown(aqi) ? aqi!.data as PlaceAirQualityData : null;
  const yourHome = findPlaceSection(intelligence, 'your_home')?.data as PlaceYourHomeData | null | undefined;
  const density = findPlaceSection(intelligence, 'block_density')?.data as PlaceBlockDensityData | null | undefined;
  return {
    ...(data ? { windMph: data.wind_mph, windFrom: data.wind_direction, hourly: data.hourly } : {}),
    ...(air ? { air: { index: air.index, pollutant: air.dominant_pollutant } } : {}),
    ...(yourHome?.house ? { house: yourHome.house } : {}),
    ...(yourHome?.home_type ? { homeType: yourHome.home_type } : {}),
    ...(density?.bucket ? { density: density.bucket } : {}),
  };
}

/** The sky's chips the place adds after the briefing's high and low: feels like, and the wind from 15 mph. */
export function placeWeatherChips(intelligence: PlaceIntelligence): string[] {
  const weather = findPlaceSection(intelligence, 'weather');
  if (!isShown(weather)) return [];
  const data = weather!.data as PlaceWeatherData;
  const chips: string[] = [];
  if (data.feels_like_f != null) chips.push(`Feels like ${Math.round(data.feels_like_f)}°`);
  if (data.wind_mph != null && Math.round(data.wind_mph) >= 15) chips.push(`Wind ${Math.round(data.wind_mph)} mph`);
  return chips;
}

/** A slot's height: on a phone (below 640 px, where some rows wrap) and wider. */
export type DaySlotHeight = { phone: number; wide: number };

/**
 * The room the place's day takes on Today's At home before it can be drawn: its times follow this browser's clock, so
 * it waits for the page to come alive, and its slots hold these heights so nothing under them moves when it comes
 * (2026-12-03; CLS 0.34 at 1,440 px before). Measured on the web at 390 and 768 px and wider; without the place's
 * answer yet, a home's usual day. Keep in step with the parts below.
 */
export function placeDaySlots(intelligence: PlaceIntelligence | null): { hours: DaySlotHeight | null; conditions: DaySlotHeight; alerts: DaySlotHeight | null } {
  const weather = intelligence ? findPlaceSection(intelligence, 'weather') : undefined;
  const weatherData = isShown(weather) ? weather!.data as PlaceWeatherData : null;
  const days = intelligence ? Math.min(weatherData?.daily.length ?? 0, 5) : 5;
  const goodDay = intelligence ? findPlaceSection(intelligence, 'good_day_to') : undefined;
  const tiles = intelligence ? (isShown(goodDay) ? (goodDay!.data as PlaceGoodDayData).tiles.length : 0) : 1;
  // Forecast (label and source, 43 px a day), Good day to…, the air, the sun: 16 px apart.
  const parts = (air: number, sun: number) => [days > 0 ? 52 + days * 43 : 0, tiles > 0 ? 175 : 0, air, sun].filter((height) => height > 0);
  const total = (heights: number[]) => heights.reduce((sum, height) => sum + height, 0) + (heights.length - 1) * 16;
  return {
    hours: !intelligence || weatherData ? { phone: 115, wide: 115 } : null,
    conditions: { phone: total(parts(305, 179)), wide: total(parts(267, 162)) },
    alerts: !intelligence || findPlaceSection(intelligence, 'alerts') ? { phone: 150, wide: 131 } : null,
  };
}

/** The hours ahead, under Today's sky. */
export function PlaceDayHours({ intelligence }: { intelligence: PlaceIntelligence }) {
  const weather = findPlaceSection(intelligence, 'weather');
  return isShown(weather) ? <HourlyStrip data={weather!.data as PlaceWeatherData} /> : null;
}

/** Alerts: each active one (with Share), or "No active alerts", and where they come from. */
export function PlaceDayAlerts({ intelligence }: { intelligence: PlaceIntelligence }) {
  const alerts = findPlaceSection(intelligence, 'alerts');
  if (!alerts) return null;
  return (
    <section aria-label="Alerts">
      <DetailSectionLabel flush>Alerts</DetailSectionLabel>
      {isShown(alerts) ? (
        <AlertsCard data={alerts.data as PlaceAlertsData} town={alertTown(intelligence.place)} />
      ) : (
        <SectionCard icon={Check} title="Alerts" state={statusToState(alerts.status)} caption={alerts.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
      )}
      {alerts.source ? <SourceNote name={alerts.source} asOf="live" /> : null}
    </section>
  );
}

/** Where "Coming up at home" comes from. */
export function PlaceDayCalendarSource({ intelligence }: { intelligence: PlaceIntelligence }) {
  const calendar = findPlaceSection(intelligence, 'address_calendar');
  return calendar?.source ? <SourceNote name={calendar.source} asOf="next two weeks" /> : null;
}

/** The rest of the day outside: the next five days, "Good day to…", the air and the sun, each with its source. */
export function PlaceDayConditions({ intelligence }: { intelligence: PlaceIntelligence }) {
  const weather = findPlaceSection(intelligence, 'weather');
  const goodDay = findPlaceSection(intelligence, 'good_day_to');
  const aqi = findPlaceSection(intelligence, 'air_quality');
  const sun = findPlaceSection(intelligence, 'sunrise_sunset');
  const weatherData = isShown(weather) ? weather!.data as PlaceWeatherData : null;
  const goodDayData = isShown(goodDay) ? goodDay!.data as PlaceGoodDayData : null;
  return (
    <>
      {/* The sky and the hours ahead are at the top of At home; an unavailable reading shows there as the briefing's. */}
      {weatherData && weatherData.daily.length > 0 ? (
        <section aria-label="Forecast">
          <DetailSectionLabel flush>Forecast</DetailSectionLabel>
          <ForecastList data={weatherData} />
          {weather?.source ? <SourceNote name={weather.source} asOf={fmtTime(weather.as_of) ? `as of ${fmtTime(weather.as_of)}` : undefined} /> : null}
        </section>
      ) : null}

      {goodDayData && goodDayData.tiles.length > 0 ? (
        <section aria-label="Good day to…">
          <DetailSectionLabel flush>Good day to…</DetailSectionLabel>
          <GoodDayRow data={goodDayData} />
          {goodDay?.source ? <SourceNote name={goodDay.source} asOf={fmtTime(goodDay.as_of) ? `as of ${fmtTime(goodDay.as_of)}` : undefined} /> : null}
        </section>
      ) : null}

      <section aria-label="Air quality">
        <DetailSectionLabel flush>Air quality</DetailSectionLabel>
        {isShown(aqi) ? (
          <AqiCard data={aqi!.data as PlaceAirQualityData} />
        ) : (
          <SectionCard icon={Wind} title="Air quality" state={aqi ? statusToState(aqi.status) : 'unavailable'} caption={aqi?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {aqi?.source ? <SourceNote name={aqi.source} asOf={fmtTime(aqi.as_of) ? `as of ${fmtTime(aqi.as_of)}` : undefined} /> : null}
      </section>

      <section aria-label="Sun">
        <DetailSectionLabel flush>Sun</DetailSectionLabel>
        {isShown(sun) ? (
          <SunCard data={sun!.data as PlaceSunriseSunsetData} />
        ) : (
          <SectionCard icon={Sunrise} title="Sunrise & sunset" state={sun ? statusToState(sun.status) : 'unavailable'} caption={sun?.unavailable_reason ?? undefined} onRetry={() => window.location.reload()} />
        )}
        {sun?.source ? <SourceNote name={sun.source} asOf={isShown(sun) ? fmtSunDay((sun!.data as PlaceSunriseSunsetData).sunrise) : undefined} /> : null}
      </section>
    </>
  );
}

/** What is coming to this page next. */
export function PlaceDayComingSoon() {
  return (
    <section aria-label="Coming soon">
      <DetailSectionLabel flush>Coming soon</DetailSectionLabel>
      <div className="flex flex-col gap-2">
        <ComingSoonRow icon={Flower2} title="Allergen & pollen" sub="Tree, grass, and weed pollen counts" />
        <ComingSoonRow icon={ZapOff} title="Power outages" sub="Live outage map for your block" />
      </div>
    </section>
  );
}
