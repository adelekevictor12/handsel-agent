/** Plain terminal output. Colours are left out when the output is not a terminal. */
const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code: number) => (text: string) =>
  colour ? `\u001b[${code}m${text}\u001b[0m` : text;

export const strong = wrap(1);
export const dim = wrap(2);

export function line(text = ""): void {
  process.stdout.write(`${text}\n`);
}
