import type { ProfileCover, ProfileCoverFrame } from '@pantopus/api';

/**
 * How the picture at the top of a profile fits a top of any shape (its width over its height). A part of the picture
 * is in shares of its width and height. The iPhone app's ProfileCover.swift and Android's ProfileCover.kt fit it the
 * same way.
 */

/** How the person has placed the picture so far: how large (1 shows as much as fits), and which point is in the middle. */
export type CoverCrop = { zoom: number; x: number; y: number };

export const MAX_ZOOM = 4;
/** The shapes a picture is framed in: this page's own top, or the nearest that is still like a phone's. */
export const frameShape = (shape: number) => Math.min(3, Math.max(1.8, shape || 2.2));

/** The largest part of this shape that a picture of this ratio holds. */
function largest(ratio: number, shape: number) {
  return ratio > shape ? { width: shape / ratio, height: 1 } : { width: 1, height: ratio / shape };
}

/** A part of this size as near to this middle as the picture's edges allow. */
function within(size: { width: number; height: number }, x: number, y: number): ProfileCoverFrame {
  return {
    x: Math.min(1 - size.width, Math.max(0, x - size.width / 2)),
    y: Math.min(1 - size.height, Math.max(0, y - size.height / 2)),
    ...size,
  };
}

/** The smallest part of this shape that holds the chosen frame; the largest there is when the picture can't hold it. */
export function partHolding(cover: ProfileCover, shape: number): ProfileCoverFrame {
  const { frame } = cover;
  const most = largest(cover.width / cover.height, shape);
  const need = Math.min(1, Math.max(frame.width / most.width, frame.height / most.height));
  return within({ width: most.width * need, height: most.height * need }, frame.x + frame.width / 2, frame.y + frame.height / 2);
}

/** The part a crop shows. */
export function cropPart(crop: CoverCrop, ratio: number, shape: number): ProfileCoverFrame {
  const most = largest(ratio, shape);
  return within({ width: most.width / crop.zoom, height: most.height / crop.zoom }, crop.x, crop.y);
}

/** The crop that shows the picture as it stands at the top now. */
export function cropShowing(cover: ProfileCover, shape: number): CoverCrop {
  const part = partHolding(cover, shape);
  const zoom = largest(cover.width / cover.height, shape).width / part.width;
  return { zoom: Math.min(MAX_ZOOM, Math.max(1, zoom)), x: part.x + part.width / 2, y: part.y + part.height / 2 };
}

/** The crop enlarged by `scale` and moved by shares of its window (0.5 is half the window); it never uncovers an edge. */
export function changeCrop(crop: CoverCrop, ratio: number, shape: number, change: { scale?: number; dx?: number; dy?: number }): CoverCrop {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom * (change.scale ?? 1)));
  const part = cropPart({ ...crop, zoom }, ratio, shape);
  const moved = {
    zoom,
    x: part.x + part.width / 2 - (change.dx ?? 0) * part.width,
    y: part.y + part.height / 2 - (change.dy ?? 0) * part.height,
  };
  const settled = cropPart(moved, ratio, shape);
  return { zoom, x: settled.x + settled.width / 2, y: settled.y + settled.height / 2 };
}

/** Where the whole picture lies in a window that shows `part` of it, in percentages of the window. */
export function partStyle(part: ProfileCoverFrame) {
  return {
    width: `${100 / part.width}%`,
    height: `${100 / part.height}%`,
    left: `${(-part.x / part.width) * 100}%`,
    top: `${(-part.y / part.height) * 100}%`,
  };
}
