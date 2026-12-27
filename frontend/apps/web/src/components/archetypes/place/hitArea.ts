// A 44 px touch target around a control that is drawn smaller: the control's own invisible ::after takes the extra
// presses, so nothing drawn moves or grows.

const AREA = "relative after:absolute after:content-['']";

export const HIT_AREA = {
  /** A line of text, about 20 px tall. */
  text: `${AREA} after:-inset-x-2 after:-inset-y-3`,
  /** A tick box of 22 px. */
  s22: `${AREA} after:-inset-[11px]`,
  /** A round or square button of 28 to 30 px. */
  s30: `${AREA} after:-inset-2`,
  /** One of a wrapping row of 32 px chips, 6 px apart: as far as its neighbors allow. */
  chip: `${AREA} after:-inset-[3px]`,
  /** A button of 34 to 36 px. */
  s36: `${AREA} after:-inset-[5px]`,
};
