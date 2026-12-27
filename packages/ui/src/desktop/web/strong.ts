/**
 * A strong password that can still be typed: three made-up words and a number,
 * from the computer's own chance. Real words would be easier to say, but a
 * list of them short enough to type is short enough to guess. 68 bits.
 */
const FIRST = 'bcdfghjklmnprstvw';
const VOWEL = 'aeiou';
const LAST = 'bdfgklmnprstvxz';

function below(n: number): number {
  const most = Math.floor(2 ** 32 / n) * n;
  const box = new Uint32Array(1);
  do crypto.getRandomValues(box);
  while (box[0]! >= most);
  return box[0]! % n;
}
const one = (from: string): string => from[below(from.length)]!;

export function strongPassword(): string {
  const part = (): string => one(FIRST) + one(VOWEL) + one(LAST);
  const word = (): string => {
    const w = part() + part();
    return w[0]!.toUpperCase() + w.slice(1);
  };
  return `${word()}-${word()}-${10 + below(90)}-${word()}`;
}
