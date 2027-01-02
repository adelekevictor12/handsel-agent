/** What a token says about itself. Anybody can make one, and give it any name. */
export interface TokenInfo {
  address: string;
  symbol: string;
  decimals: number;
}

/** An i128 has 39 digits, so more decimals than this cannot be meant seriously. */
const MOST_DECIMALS = 38;
const LONGEST_SYMBOL = 20;

/**
 * Make sense of what a token contract gave as its symbol and decimals. Throws if nobody
 * could pay with it. Look at the address to know which token it is, and not at the symbol.
 */
export function readToken(address: string, symbol: unknown, decimals: unknown): TokenInfo {
  const places = typeof decimals === "number" ? decimals : Number.NaN;
  if (!Number.isInteger(places) || places < 0 || places > MOST_DECIMALS) {
    throw new Error(`the token ${address} does not say how many decimals it has`);
  }
  // Invisible characters can turn the text around them.
  const name = String(symbol)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim();
  if (name === "") throw new Error(`the token ${address} has no symbol`);
  const short = name.length > LONGEST_SYMBOL ? `${name.slice(0, LONGEST_SYMBOL)}…` : name;
  return { address, symbol: short === "native" ? "XLM" : short, decimals: places };
}
