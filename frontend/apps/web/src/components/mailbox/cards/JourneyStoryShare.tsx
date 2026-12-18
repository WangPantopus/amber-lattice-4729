'use client';

import { useState } from 'react';
import type { CardJourney } from '@pantopus/api';
import { daysLine, stopDay, stopLabel } from './journeyMap';
import styles from './JourneyPage.module.css';

const fmt = (n: number) => n.toLocaleString('en-US');

async function drawSvgToCanvas(ctx: CanvasRenderingContext2D, svgMarkup: string, x: number, y: number, width: number, height: number): Promise<void> {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    ctx.drawImage(img, x, y, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function renderJourneyStoryPng(journey: CardJourney, mapSvg: string): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Warm card-table wood & candle glow matching JourneyPage.module.css
  const bg = ctx.createLinearGradient(0, 0, 0, 1920);
  bg.addColorStop(0, '#2a1e15');
  bg.addColorStop(0.55, '#1d150f');
  bg.addColorStop(1, '#120d09');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  const glow = ctx.createRadialGradient(540, 260, 40, 540, 260, 620);
  glow.addColorStop(0, 'rgba(220, 185, 108, 0.16)');
  glow.addColorStop(1, 'rgba(220, 185, 108, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 1920);

  // Header
  ctx.fillStyle = '#dcb96c';
  ctx.font = '600 26px Georgia, "Times New Roman", serif';
  ctx.fillText('P A N T O P U S   P O S T', 80, 150);

  ctx.fillStyle = '#f4ecdd';
  ctx.font = 'italic 400 78px Georgia, "Times New Roman", serif';
  ctx.fillText('This card’s journey', 80, 245);

  // Stats strip
  ctx.strokeStyle = 'rgba(244, 233, 214, 0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 305);
  ctx.lineTo(1000, 305);
  ctx.moveTo(80, 465);
  ctx.lineTo(1000, 465);
  ctx.stroke();

  const stats = [
    { value: fmt(journey.miles), label: 'MILES' },
    { value: fmt(journey.towns), label: 'TOWNS' },
    { value: `${journey.states} of ${journey.states_of}`, label: 'STATES' },
  ];
  stats.forEach((s, idx) => {
    const sx = 80 + idx * 315;
    ctx.fillStyle = '#f4ecdd';
    ctx.font = '400 58px Georgia, "Times New Roman", serif';
    ctx.fillText(s.value, sx, 390);
    ctx.fillStyle = 'rgba(244, 233, 214, 0.65)';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(s.label, sx, 434);
  });

  // Render the US route SVG map
  try {
    await drawSvgToCanvas(ctx, mapSvg, 60, 520, 960, 560);
  } catch {
    // Keep going cleanly if SVG rasterization is restricted
  }

  // Recent town stops (strictly towns & dates — zero names, addresses, or notes)
  const latestStops = [...journey.stops].reverse().slice(0, 5);
  let y = 1160;
  ctx.fillStyle = '#dcb96c';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('POSTMARKS ALONG THE WAY', 80, y);
  y += 58;

  latestStops.forEach((stop, idx) => {
    ctx.beginPath();
    ctx.arc(96, y - 10, 9, 0, Math.PI * 2);
    if (idx === 0) {
      ctx.fillStyle = '#dcb96c';
      ctx.fill();
    } else {
      ctx.strokeStyle = '#dcb96c';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.fillStyle = '#f4ecdd';
    ctx.font = '400 34px Georgia, "Times New Roman", serif';
    ctx.fillText(stopLabel(stop).slice(0, 32), 130, y);

    ctx.fillStyle = 'rgba(244, 233, 214, 0.65)';
    ctx.font = '500 26px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(stopDay(stop.on), 1000, y);
    ctx.textAlign = 'left';

    ctx.fillStyle = 'rgba(244, 233, 214, 0.09)';
    ctx.fillRect(80, y + 22, 920, 1.5);
    y += 74;
  });

  // Days on the road + Footer
  ctx.fillStyle = 'rgba(244, 233, 214, 0.68)';
  ctx.font = '400 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(daysLine(journey.days), 80, 1660);

  ctx.fillStyle = 'rgba(244, 233, 214, 0.16)';
  ctx.fillRect(80, 1715, 920, 2);

  ctx.fillStyle = '#dcb96c';
  ctx.font = 'italic 400 38px Georgia, "Times New Roman", serif';
  ctx.fillText('Start a travelling card of your own — free', 80, 1790);

  ctx.fillStyle = '#f4ecdd';
  ctx.font = '600 30px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('pantopus.com/cards', 80, 1848);

  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export default function JourneyStoryShare({ journey, mapSvg }: { journey: CardJourney; mapSvg: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');

  const handleShare = async () => {
    if (state === 'busy') return;
    setState('busy');
    try {
      const blob = await renderJourneyStoryPng(journey, mapSvg);
      if (!blob) { setState('idle'); return; }
      const filename = `pantopus-card-journey-${journey.states}-states.png`;
      const file = new File([blob], filename, { type: 'image/png' });
      const isTouchMobile = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(pointer: coarse)').matches;
      if (isTouchMobile && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'This card’s journey on Pantopus', url: 'https://pantopus.com/cards' });
          setState('done');
          window.setTimeout(() => setState('idle'), 2400);
          return;
        } catch (error) {
          // Closed by the person: nothing was shared, so nothing is saved or said to be.
          if ((error as { name?: string } | null)?.name === 'AbortError') { setState('idle'); return; }
          // Fall through to direct download
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState('done');
      window.setTimeout(() => setState('idle'), 2400);
    } catch {
      setState('idle');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleShare()}
      className={styles.storyBtn}
      data-testid="journeyShareStory"
    >
      {state === 'busy' ? 'Rendering 9:16 map…' : state === 'done' ? '9:16 Story map saved' : 'Share map to Stories (9:16)'}
    </button>
  );
}
