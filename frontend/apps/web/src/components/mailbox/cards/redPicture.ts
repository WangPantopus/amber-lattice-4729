// ============================================================
// What a red envelope is kept as (CardKeep): a picture of it with its slip beside it, or one sheet of paper that makes a real one,
// to cut out and glue, with the slip to put in it. Families hand these over on paper, and what else goes in is theirs to decide.
// Drawn on this device, as every card's are (sharePicture).
// ============================================================

import { cardPen } from './cardFont';
import { measureNote } from './CardPaper';
import { blessingOf, faceOf, redArt, sayingArt, type Blessing } from './redEnvelopes';
import { canvasOf, cardBack, drawSlip, image, loadArt, loadFonts, PRINT_SHEET, setShadow, SERIF, tableCloth, tableLight, toJpeg, type Art, type Ctx, type ShareDetails } from './sharePicture';
import { tableTint } from './cardArt';

const GOLD = '#f0cd7e';
const NAME = `${cardPen.style.fontFamily}, 'Kaiti SC', 'Kaiti TC', STKaiti, BiauKai, GungSeo, ui-serif, Georgia, serif`;
const PAPER = { red: ['#cd2832', '#a3131e'], white: ['#fbf6ea', '#efe6d3'] } as const;

type Parts = { front: HTMLImageElement; flap: HTMLImageElement; head: HTMLImageElement; saying: HTMLImageElement | null; paper: 'red' | 'white'; blessing: Blessing | null };
async function load(details: ShareDetails, blessingId: string | null, to: string | null): Promise<[Parts, Art]> {
  const { design } = details.card;
  const { paper } = faceOf(design);
  const blessing = blessingOf(blessingId);
  const [front, flap, head, saying, art] = await Promise.all([image(redArt(`${design}-front`)), image(redArt(`${design}-flap`)), image(redArt(`${paper}-slip`)), blessing ? image(sayingArt(blessing.id)) : null, loadArt(design, false), loadFonts(`${details.note} ${details.fromName} ${to ?? ''}`)]);
  return [{ front, flap, head, saying, paper, blessing }, art];
}

/** Drawn about its own middle, turned this far. */
function turned(ctx: Ctx, x: number, y: number, w: number, h: number, turn: number, draw: () => void) {
  ctx.save();
  ctx.translate(x + (w / 2), y + (h / 2));
  ctx.rotate((turn * Math.PI) / 180);
  ctx.translate(-w / 2, -h / 2);
  draw();
  ctx.restore();
}

/** Writes a name where the page does, smaller if it's long: in gold, or in ink on white paper; never in red. */
function name(ctx: Ctx, to: string | null, paper: 'red' | 'white', w: number) {
  if (!to?.trim()) return;
  const u = w / 100;
  ctx.save();
  ctx.translate(u * 50, u * 146.5);
  ctx.rotate((-1.5 * Math.PI) / 180);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = paper === 'white' ? '#2a2320' : GOLD;
  ctx.font = `${u * Math.min(13.5, 172 / [...to.trim()].length)}px ${NAME}`;
  ctx.fillText(to.trim(), 0, 0, u * 90);
  ctx.restore();
}

/** The slip, 1.66 times as tall as it is wide: the blessing over the back of a card. */
function slip(ctx: Ctx, details: ShareDetails, parts: Parts, art: Art, w: number, x: number, y: number, turn: number) {
  turned(ctx, x, y, w, w * 1.66, turn, () => {
    const headH = w * 0.46;
    cardBack(ctx, details, art, measureNote(details.note), w, 0, headH, 0);
    ctx.save();
    if (!details.plain) setShadow(ctx, 1, 2, 6, 'rgba(0, 0, 0, 0.35)', turn);
    ctx.drawImage(parts.head, 0, 0, w, headH + 0.5);
    ctx.restore();
    if (parts.saying) {
      const scale = Math.min((w * 0.8) / parts.saying.naturalWidth, (w * 0.31) / parts.saying.naturalHeight);
      const [sw, sh] = [parts.saying.naturalWidth * scale, parts.saying.naturalHeight * scale];
      ctx.drawImage(parts.saying, (w - sw) / 2, ((headH - (parts.paper === 'white' ? w * 0.034 : 0)) - sh) / 2, sw, sh);
    }
  });
}

/** The envelope, shut, beside its slip, on the table: 1600 pixels wide. */
export async function drawRedKeepsake(details: ShareDetails, blessing: string | null, to: string | null): Promise<Blob> {
  const [parts, art] = await load(details, blessing, to);
  const [width, height] = [800, 590];
  const [canvas, ctx] = canvasOf(width, height);
  tableCloth(ctx, art, tableTint(details.card.table), width, height);
  const w = 246;
  turned(ctx, 96, 44, w, w * 1.86, -3, () => {
    ctx.save();
    setShadow(ctx, 3, 8, 16, 'rgba(16, 3, 5, 0.6)', -3);
    ctx.fillStyle = PAPER[parts.paper][1];
    ctx.fillRect(1, w * 0.04, w - 2, w * 1.8);
    ctx.restore();
    ctx.drawImage(parts.front, 0, 0, w, w * 1.86);
    name(ctx, to, parts.paper, w);
    ctx.drawImage(parts.flap, 0, 0, w, w * 0.56);
  });
  slip(ctx, details, parts, art, 280, 424, 36, 1.6);
  drawSlip(ctx, art, details, 261, 526, -1.2, 262, 42, 11.5, 11.5);
  tableLight(ctx, art, width, height);
  return toJpeg(canvas);
}

// The sheet, in inches: an envelope 2.95 by 5.49, whose back stands beside its front, and the slip lying on its side under them.
const IN = PRINT_SHEET.width / 2 / 8.5;
const [W, H] = [2.95 * IN, 2.95 * 1.86 * IN];
const TAB = 0.42 * IN;
/** The flap to cut: a little deeper than the drawn one, so the coin is on it. */
const flapPath = (w: number) => new Path2D(`M0 0H${w}V${w * 0.25}Q${w / 2} ${w * 0.81} 0 ${w * 0.25}Z`);

export async function drawRedSheet(details: ShareDetails, blessing: string | null, to: string | null): Promise<Blob> {
  const [parts, art] = await load(details, blessing, to);
  const [width, height] = [PRINT_SHEET.width / 2, PRINT_SHEET.height / 2];
  const [canvas, ctx] = canvasOf(width, height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  const x = (width - (2 * W) - TAB) / 2;
  const top = (0.3 * IN) + (W * 0.53);
  const paper = (w: number, h: number) => { const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, PAPER[parts.paper][0]); g.addColorStop(1, PAPER[parts.paper][1]); return g; };
  const at = (dx: number, dy: number, draw: () => void) => { ctx.save(); ctx.translate(dx, dy); draw(); ctx.restore(); };
  const ink = parts.paper === 'white' ? '#5b4a36' : GOLD;

  at(x, top, () => { ctx.fillStyle = paper(W, H); ctx.fillRect(0, 0, W, H); ctx.drawImage(parts.front, 0, 0, W, H); name(ctx, to, parts.paper, W); });
  at(x + W, top, () => {
    ctx.fillStyle = paper(W, H);
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(W * 0.04, W * 0.04, W * 0.92, H - (W * 0.08));
    // On its back, for someone who can't read it: what the blessing says and how it's said.
    ctx.textAlign = 'center';
    ctx.fillStyle = ink;
    const middle = H * 0.5;
    if (parts.saying) {
      const scale = Math.min((W * 0.62) / parts.saying.naturalWidth, (W * 0.26) / parts.saying.naturalHeight);
      ctx.drawImage(parts.saying, (W - (parts.saying.naturalWidth * scale)) / 2, middle - (W * 0.1) - (parts.saying.naturalHeight * scale), parts.saying.naturalWidth * scale, parts.saying.naturalHeight * scale);
    }
    if (parts.blessing?.means) { ctx.font = `21px ${SERIF}`; ctx.fillText(parts.blessing.means, W / 2, middle + 12, W * 0.84); }
    ctx.font = `14.5px ${SERIF}`;
    (parts.blessing?.said ?? []).forEach(({ name: of, text }, i) => ctx.fillText(of ? `${of}: ${text}` : text, W / 2, middle + 40 + (i * 21), W * 0.84));
    ctx.font = `11.5px ${SERIF}`;
    ctx.fillText('Made at pantopus.com/cards', W / 2, H - (W * 0.1));
  });
  // The flap, on the back's upper edge: it comes over to the front, so here it stands on its head.
  at(x + (2 * W), top, () => {
    ctx.rotate(Math.PI);
    ctx.fillStyle = paper(W, W * 0.53);
    ctx.fill(flapPath(W));
    ctx.clip(flapPath(W));
    ctx.drawImage(parts.flap, 0, 0, W, W * 0.56);
  });
  const tab = (path: Path2D, word: string, wx: number, wy: number, turn: number) => {
    ctx.fillStyle = '#f4f1ea';
    ctx.fill(path);
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(turn);
    ctx.fillStyle = '#8a8072';
    ctx.textAlign = 'center';
    ctx.font = `13px ${SERIF}`;
    ctx.fillText(word, 0, 4);
    ctx.restore();
  };
  const [right, foot, cut] = [x + (2 * W), top + H, 0.14 * IN];
  const side = new Path2D(`M${right} ${top + cut}L${right + TAB} ${top + (cut * 2.2)}V${foot - (cut * 2.2)}L${right} ${foot - cut}Z`);
  const under = new Path2D(`M${x + cut} ${foot}L${x + (cut * 2.2)} ${foot + TAB}H${x + W - (cut * 2.2)}L${x + W - cut} ${foot}Z`);
  tab(side, 'Glue this inside', right + (TAB / 2), top + (H / 2), Math.PI / 2);
  tab(under, 'Glue this inside', x + (W / 2), foot + (TAB / 2), 0);
  // Where to cut, and where to fold.
  ctx.strokeStyle = '#8f8f8f';
  ctx.lineWidth = 0.9;
  ctx.stroke(new Path2D(`M${x + W} ${top}H${x}V${foot}M${x + W} ${foot}H${right}M${right} ${top}V${top + cut}M${right} ${foot - cut}V${foot}M${x} ${foot}H${x + cut}M${x + W - cut} ${foot}H${x + W}`));
  ctx.stroke(side);
  ctx.stroke(under);
  at(right, top, () => { ctx.rotate(Math.PI); ctx.stroke(flapPath(W)); });
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = parts.paper === 'white' ? 'rgba(90, 74, 54, 0.6)' : 'rgba(255, 236, 200, 0.7)';
  ctx.lineWidth = 1.1;
  ctx.stroke(new Path2D(`M${x + W} ${top}V${foot}M${x + W} ${top}H${right}M${right} ${top + cut}V${foot - cut}M${x + cut} ${foot}H${x + W - cut}`));
  ctx.restore();

  // The slip, on its side.
  const slipW = 2.7 * IN;
  const slipY = foot + TAB + (0.17 * IN);
  const slipX = 0.55 * IN;
  ctx.save();
  ctx.translate(slipX, slipY + slipW);
  ctx.rotate(-Math.PI / 2);
  slip(ctx, { ...details, plain: true }, parts, art, slipW, 0, 0, 0);
  ctx.strokeStyle = '#8f8f8f';
  ctx.lineWidth = 0.9;
  ctx.strokeRect(0, 0, slipW, slipW * 1.66);
  ctx.restore();

  const textX = slipX + (slipW * 1.66) + (0.28 * IN);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#2b2622';
  ctx.font = `600 21px ${SERIF}`;
  ctx.fillText('To make it', textX, slipY + 46);
  ctx.font = `17px ${SERIF}`;
  ['1.  Cut out the envelope and', '     the slip.', '2.  Fold on the dashed lines,', '     the back behind the front,', '     and glue the two tabs.', '3.  Put in the slip, and', '     whatever you like.'].forEach((line, i) => ctx.fillText(line, textX, slipY + 84 + (i * 25) + (i > 1 ? 9 : 0) + (i > 4 ? 9 : 0)));
  return toJpeg(canvas);
}
