import { describe, expect, it } from "vitest";
import { readToken } from "../src/token.ts";

const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

describe("readToken", () => {
  it("calls the network's own token XLM", () => {
    expect(readToken(TOKEN, "native", 7)).toEqual({ address: TOKEN, symbol: "XLM", decimals: 7 });
  });

  it.each([0, 18, 38])("takes %i decimals", (decimals) => {
    expect(readToken(TOKEN, "ABC", decimals).decimals).toBe(decimals);
  });

  // Showing an amount with that many decimals would take all the memory of a browser.
  it.each([39, 4_294_967_295, -1, 1.5, "7", undefined])("refuses %j decimals", (decimals) => {
    expect(() => readToken(TOKEN, "ABC", decimals)).toThrow("how many decimals");
  });

  it("keeps a stranger's symbol short, and without characters that nobody sees", () => {
    expect(readToken(TOKEN, "\u202eCD\u0000SU\n", 7).symbol).toBe("CD SU");
    expect(readToken(TOKEN, "A".repeat(500), 7).symbol).toBe(`${"A".repeat(20)}…`);
  });

  it("refuses a token without a name", () => {
    expect(() => readToken(TOKEN, "\u200b ", 7)).toThrow("has no symbol");
  });
});
