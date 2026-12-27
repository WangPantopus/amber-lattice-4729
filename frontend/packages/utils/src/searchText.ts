// How typed words match a list that is already on the device, the same in every such search.

/** Letters and digits as they are compared: "García" is "garcia" and "O’Brien" is "obrien", however it was typed. */
export function plainText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/['’‘ʼ`]/g, '').toLowerCase();
}

/** Whether every word typed is somewhere in what a row says, in any order. Nothing typed matches every row. */
export function matchesTyped(typed: string, ...said: Array<string | null | undefined>): boolean {
  const words = plainText(typed).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return true;
  const text = plainText(said.filter(Boolean).join(' '));
  return words.every((word) => text.includes(word));
}
