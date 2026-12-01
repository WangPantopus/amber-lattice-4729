'use client';

// A decorated photo-card style's face (photo-styles contract, section 4), drawn from styles.json in its order: the back
// layer (its stock colour until it arrives), the effects at their still frame, the photo in its window, the over layer,
// the words, the paper's grain and edges. The face is the paper front's size (5:6, 1cqw = 1% of its width), so every
// table, row and preview lays it out as any card.

import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { STYLE_FONTS } from './fonts';
import { STYLE_FILE } from './kit';
import type { PhotoStyle, StyleEffect, StyleLine, StyleRun, StyleShape } from './types';
import css from './StyleFace.module.css';

// Nothing here is shared with the routes' own chunks (the paper's rules are this chunk's own copies, the pen's family
// comes as a prop), so loading the styles never re-splits the cards' CSS or JS.
const fontFamily = (font: StyleLine['font'], pen: string) => (font === 'script' ? STYLE_FONTS.script : font === 'serif' ? STYLE_FONTS.serif : pen);

/** The file for a layer at this face's size: the large one on the table and in views, the small one in lists. */
const fileOf = (stem: string, small: boolean) => `${STYLE_FILE.files.base}${stem}-${small ? STYLE_FILE.files.sizes[1] : STYLE_FILE.files.sizes[0]}.webp`;

function fillText(text: string, caption: string, year: number) {
  const y = String(year);
  return text.replace('{family}', caption).replace('{yearHead}', y.slice(0, 2)).replace('{yearTail}', y.slice(2)).replace('{year}', y);
}

function fillCss(line: StyleLine, gradientId: (id: string) => string): CSSProperties {
  const fill = line.fill;
  if ('foil' in fill) {
    const foil = STYLE_FILE.foil[fill.foil];
    return {
      backgroundImage: `linear-gradient(${foil.angle}deg, ${foil.stops.map(([o, c]) => `${c} ${o * 100}%`).join(', ')})`,
      backgroundSize: '320% 100%',
      backgroundPositionY: '50%',
      WebkitBackgroundClip: 'text',
      backgroundClip: 'text',
      color: 'transparent',
    };
  }
  if ('gradient' in fill) return { fill: `url(#${gradientId(fill.gradient)})` } as CSSProperties;
  return { color: fill.color };
}

function shadowCss(line: StyleLine): CSSProperties {
  const list = line.shadows ?? [];
  const of = (kind: 'text' | 'drop') => list.filter((s) => s.kind === kind).map((s) => `${s.color} ${s.x}cqw ${s.y}cqw ${s.blur}cqw`).join(', ');
  const text = of('text');
  const drop = of('drop');
  return { ...(text ? { textShadow: text } : {}), ...(drop ? { filter: `drop-shadow(${drop})` } : {}) };
}

function runCss(run: StyleRun, pen: string): CSSProperties {
  return {
    ...(run.font ? { fontFamily: fontFamily(run.font, pen) } : {}),
    ...(run.weight ? { fontWeight: run.weight } : {}),
    ...(run.italic !== undefined ? { fontStyle: run.italic ? 'italic' : 'normal' } : {}),
    ...(run.uppercase !== undefined ? { textTransform: run.uppercase ? 'uppercase' : 'none' } : {}),
    ...(run.letterSpacing !== undefined ? { letterSpacing: `${run.letterSpacing}em` } : {}),
    ...(run.color ? { color: run.color } : {}),
    ...(run.sizeScale ? { fontSize: `${run.sizeScale}em` } : {}),
    ...(run.baselineShift ? { verticalAlign: `${-run.baselineShift}em` } : {}),
    ...(run.padding ? { padding: `0 ${run.padding}em` } : {}),
    ...(run.lineHeight ? { lineHeight: run.lineHeight } : {}),
  };
}

/** The window's outline: a rectangle, the ellipse in it, or a semicircular top with softly rounded feet. */
function maskCss(style: PhotoStyle, box: { w: number; h: number }): CSSProperties {
  if (style.window.mask === 'round') return { borderRadius: '50%' };
  if (style.window.mask === 'arch') {
    const r = ((box.w / 2) / box.h) * 100;
    return { borderRadius: `50% 50% 0.5cqw 0.5cqw / ${r}% ${r}% 0.5cqw 0.5cqw` };
  }
  return {};
}

/** Where the photo lies inside its window: the window itself, or for a style that covers it, the photo's shape over it. */
function photoBoxCss(style: PhotoStyle, box: { w: number; h: number }, shape: StyleShape): CSSProperties | null {
  if (style.fit !== 'cover') return null;
  const [sw, sh] = shape === 'portrait' ? [4, 5] : shape === 'square' ? [1, 1] : [4, 3];
  const [fx, fy] = style.window.focus ?? [0.5, 0.4];
  const scale = Math.max(box.w / sw, box.h / sh);
  const w = (sw * scale) / box.w * 100;
  const h = (sh * scale) / box.h * 100;
  return { position: 'absolute', width: `${w}%`, height: `${h}%`, left: `${(100 - w) * fx}%`, top: `${(100 - h) * fy}%` };
}

function Effects({ effects, gid, small }: { effects: StyleEffect[]; gid: (id: string) => string; small: boolean }) {
  const shapes: ReactNode[] = [];
  const pictures: ReactNode[] = [];
  effects.forEach((e, i) => {
    if (e.type === 'candle') {
      // eslint-disable-next-line @next/next/no-img-element
      pictures.push(<img key={i} src={fileOf(`glory-fx-${e.sprite}`, small)} alt="" draggable={false} className={`${css.layer} ${e.blend === 'softLight' ? css.softLight : ''}`} data-fx={e.type} />);
    } else if (e.type === 'ring') {
      shapes.push(<circle key={i} cx={e.cx} cy={e.cy} r={e.r} fill="none" stroke={e.stroke} strokeWidth={e.width} strokeDasharray={e.dash.join(' ')} strokeLinecap={e.lineCap as 'round'} data-fx={e.type} />);
    } else if (e.type === 'windowGlow') {
      shapes.push(<rect key={i} x={e.x} y={e.y} width={e.w} height={e.h} rx={e.rx} ry={e.ry} fill={e.color} data-fx={e.type} />);
    } else if (e.type === 'twinkle' || e.type === 'glow' || e.type === 'starTwinkle') {
      shapes.push(<ellipse key={i} cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill={e.gradient ? `url(#${gid(e.gradient)})` : e.color} opacity={e.opacity} data-fx={e.type} />);
    }
  });
  return (
    <>
      {pictures}
      {shapes.length ? <svg className={css.art} viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">{shapes}</svg> : null}
    </>
  );
}

export default function StyleFace({
  style,
  shape,
  caption,
  year,
  photo,
  windowClassName = '',
  small = false,
  decorative = false,
  spoken,
  pen,
  className = '',
  cssStyle,
  children,
}: {
  style: PhotoStyle;
  shape: StyleShape;
  caption: string | null;
  year: number;
  /** What lies in the window: the photo, the studio's crop, the covered veil, or its place while it loads. */
  photo: ReactNode;
  windowClassName?: string;
  /** The small layer files (rows, the mantel, the studio row). */
  small?: boolean;
  /** Said by what holds it (a row, the mantel's button): nothing of its own for a screen reader. */
  decorative?: boolean;
  spoken: string;
  /** The cards' pen (cardFont's family), for the plaid tag's family line. */
  pen: string;
  className?: string;
  cssStyle?: CSSProperties;
  /** What moves over the face on the table (sheen, shade). */
  children?: ReactNode;
}) {
  const uid = useId().replace(/:/g, '');
  const gid = (id: string) => `${uid}-${id}`;
  const root = useRef<HTMLDivElement>(null);
  const layers = style.layers[shape] ?? Object.values(style.layers)[0] ?? { back: null, over: null };
  const box = style.window.boxes[shape] ?? Object.values(style.window.boxes)[0]!;
  const family = (caption || '').trim();

  // The family line shrinks to fit its width, on one line, never below its floor (styles.json): measured once the
  // fonts are in, again when the caption changes.
  const [fit, setFit] = useState<Record<number, number>>({});
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    let live = true;
    const measure = () => {
      if (!live) return;
      const unit = el.getBoundingClientRect().width / 100;
      if (!unit) return;
      const next: Record<number, number> = {};
      el.querySelectorAll<HTMLElement>('[data-fit]').forEach((line) => {
        const i = Number(line.dataset.fit);
        const spec = style.words[i].fit!;
        const ink = (line.firstElementChild as HTMLElement | null)?.getBoundingClientRect().width ?? 0;
        const natural = ink / unit / Number(line.dataset.scale || 1);
        if (natural > spec.width) next[i] = Math.max(spec.min, spec.width / natural);
      });
      setFit((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    measure();
    void document.fonts?.ready.then(measure);
    document.fonts?.addEventListener?.('loadingdone', measure);
    return () => { live = false; document.fonts?.removeEventListener?.('loadingdone', measure); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style.id, family]);

  const lines = style.words.map((line, i) => {
    let text = line.text;
    if (line.role === 'family' && !family) {
      if (!line.withoutFamily) return null;
      text = line.withoutFamily;
    }
    if (line.path) {
      const p = line.path;
      return (
        <svg key={i} className={css.art} viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">
          <defs><path id={`${uid}-ring`} d={`M${p.cx},${p.cy - p.r} a${p.r},${p.r} 0 1,1 0,${2 * p.r} a${p.r},${p.r} 0 1,1 0,${-2 * p.r}`} /></defs>
          <text fontFamily={fontFamily(line.font, pen)} fontWeight={line.weight} fontSize={line.size} letterSpacing={line.letterSpacingUnits} fill={'gradient' in line.fill ? `url(#${gid(line.fill.gradient)})` : undefined}>
            <textPath href={`#${uid}-ring`} textLength={p.textLength} lengthAdjust={p.lengthAdjust as 'spacing'}>{text}</textPath>
          </text>
        </svg>
      );
    }
    const scale = line.role === 'family' ? fit[i] ?? 1 : 1;
    const top = line.baseline! - (line.baseline! - line.top!) * scale;
    const place: CSSProperties = line.align === 'left'
      ? { left: `${line.box!.x}cqw`, textAlign: 'left' }
      : { left: `${line.box!.x}cqw`, width: `${line.box!.w}cqw`, textAlign: 'center' };
    if (line.rotate) {
      place.transform = `rotate(${line.rotate.angle}deg)`;
      place.transformOrigin = `${line.rotate.origin[0] - line.box!.x}cqw ${line.rotate.origin[1] - top}cqw`;
    }
    const foil = 'foil' in line.fill;
    const lineCss: CSSProperties = {
      ...place,
      top: `${top}cqw`,
      fontSize: `${line.size * scale}cqw`,
      lineHeight: line.lineHeight,
      fontFamily: fontFamily(line.font, pen),
      fontWeight: line.weight,
      fontStyle: line.italic ? 'italic' : 'normal',
      textTransform: line.uppercase ? 'uppercase' : 'none',
      letterSpacing: `${line.letterSpacing ?? 0}em`,
      ...fillCss(line, gid),
      ...shadowCss(line),
    };
    if (line.lines) {
      return (
        <div key={i} className={css.line} style={{ ...lineCss, whiteSpace: 'nowrap' }}>
          {line.lines.map((l, k) => <span key={k}>{k ? <br /> : null}{l}</span>)}
        </div>
      );
    }
    const content = line.runs
      ? line.runs.map((run, k) => {
        const own = Object.keys(run).length > 1;
        const runText = line.role === 'family' && !family ? fillText(run.text, '', year) : fillText(run.text, family, year);
        return own ? <span key={k} style={runCss(run, pen)}>{runText}</span> : runText;
      })
      : fillText(text, family, year);
    return (
      <div key={i} className={`${css.line} ${foil ? css.foil : ''}`} style={lineCss} data-fit={line.role === 'family' && family && line.fit ? i : undefined} data-scale={scale}>
        <span>{content}</span>
      </div>
    );
  });

  const photoBox = photoBoxCss(style, box, shape);
  return (
    <div
      ref={root}
      className={`${css.face} ${className}`}
      style={cssStyle}
      data-style={style.id}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : spoken}
      aria-hidden={decorative ? true : undefined}
    >
      <div className={css.inner} style={{ backgroundColor: style.stock }}>
        <svg width="0" height="0" className={css.defs} aria-hidden="true">
          <defs>
            {Object.entries(STYLE_FILE.gradients).map(([id, g]) => (g.kind === 'radial' ? (
              <radialGradient key={id} id={gid(id)}>{g.stops.map(([o, c, a], k) => <stop key={k} offset={o} stopColor={c} stopOpacity={a} />)}</radialGradient>
            ) : (
              <linearGradient key={id} id={gid(id)} x1={g.from?.[0] ?? 0} y1={g.from?.[1] ?? 0} x2={g.to?.[0] ?? 1} y2={g.to?.[1] ?? 0}>
                {g.stops.map(([o, c, a], k) => <stop key={k} offset={o} stopColor={c} stopOpacity={a} />)}
              </linearGradient>
            )))}
          </defs>
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {layers.back ? <img src={fileOf(layers.back, small)} alt="" draggable={false} decoding="async" className={css.layer} /> : null}
        <Effects effects={style.effects} gid={gid} small={small} />
        <div
          className={`${css.window} ${windowClassName}`}
          style={{ left: `${box.x}cqw`, top: `${box.y}cqw`, width: `${box.w}cqw`, height: `${box.h}cqw`, ...maskCss(style, box) }}
          data-testid="photoCardBox"
        >
          {photoBox ? <div style={photoBox}>{photo}</div> : photo}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {layers.over ? <img src={fileOf(layers.over, small)} alt="" draggable={false} decoding="async" className={css.layer} /> : null}
        <div className={css.words} aria-hidden="true">{lines}</div>
        {style.grain ? <div className={css.grain} style={{ opacity: style.grain }} /> : null}
        <div className={css.edges} />
        {children}
      </div>
    </div>
  );
}
