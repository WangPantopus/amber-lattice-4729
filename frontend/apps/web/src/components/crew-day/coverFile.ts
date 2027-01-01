/** A box over a photo, each number a part of its width or height, 0 to 1. */
export interface Box { x: number; y: number; w: number; h: number }

/** The longer side of a covered photo at most: more doesn't fit into some phones' drawing memory. */
const LONGEST = 4096;
const COLOUR = '#111827';
export const LEAST = 0.02;

const between = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
/** The box between two points, inside the photo. */
export const boxFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Box => {
  const [x1, x2] = [between(Math.min(a.x, b.x), 0, 1), between(Math.max(a.x, b.x), 0, 1)];
  const [y1, y2] = [between(Math.min(a.y, b.y), 0, 1), between(Math.max(a.y, b.y), 0, 1)];
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};
/** The box that holds both: a finger's way grows by every point it passes. */
export const around = (a: Box, b: Box): Box => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
/** At least so wide and high, to both sides alike: a straight swipe covers more than a line. */
export const thick = (box: Box, w: number, h: number): Box => changed(box, {
  x: -Math.max(0, w - box.w) / 2, y: -Math.max(0, h - box.h) / 2, w: Math.max(0, w - box.w), h: Math.max(0, h - box.h),
});
/** A box moved or made larger or smaller, still inside the photo. */
export const changed = (box: Box, by: { x?: number; y?: number; w?: number; h?: number }): Box => {
  const w = between(box.w + (by.w ?? 0), LEAST, 1);
  const h = between(box.h + (by.h ?? 0), LEAST, 1);
  return { w, h, x: between(box.x + (by.x ?? 0), 0, 1 - w), y: between(box.y + (by.y ?? 0), 0, 1 - h) };
};

/** The photo as it is seen, turned the way the camera held it. Throws when this browser can't open it, or can't turn it: then a box could miss. */
export const opened = (photo: Blob) => createImageBitmap(photo, { imageOrientation: 'from-image' });

/**
 * A new picture from what is seen: the photo with solid boxes, drawn and written anew. Nothing of the first file goes along, so what is
 * under a box isn't in it, nor in a small preview or any other data the camera wrote. Throws when the browser can't open the photo.
 */
export async function covered(photo: Blob, boxes: Box[], name = 'photo.jpg'): Promise<File> {
  const picture = await opened(photo);
  const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no drawing here');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  context.fillStyle = COLOUR;
  // To whole pixels outward: no half-covered edge.
  for (const box of boxes) {
    const [left, top] = [Math.floor(box.x * canvas.width), Math.floor(box.y * canvas.height)];
    context.fillRect(left, top, Math.ceil((box.x + box.w) * canvas.width) - left, Math.ceil((box.y + box.h) * canvas.height) - top);
  }
  const made = await new Promise<Blob | null>((done) => { canvas.toBlob(done, 'image/jpeg', 0.92); });
  canvas.width = 0;
  if (!made) throw new Error('nothing was drawn');
  return new File([made], name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
}
