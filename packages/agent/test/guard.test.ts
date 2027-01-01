import { describe, expect, it } from "vitest";
import { check, clean, numbersIn } from "../src/guard.ts";
import { inWords, type Situation, say, template } from "../src/speaker.ts";

const xlm = { address: "C", symbol: "XLM", decimals: 7 };
const offer = (price: number, deposit: number, days: number) =>
  inWords({ price, deposit, days }, 10_000_000n, xlm);

const situation: Situation = {
  side: "buy",
  brief: "40 stacking chairs, black",
  move: "counter",
  options: [
    { ...offer(1250, 20, 14), leans: "all" },
    { ...offer(1180, 35, 14), leans: "deposit" },
  ],
  theirs: offer(1500, 50, 21),
  said: [],
};
const text = (words: string, choice = 0) => check({ choice, text: words }, situation);

describe("inWords", () => {
  it("writes numbers the way people do", () => {
    expect(offer(1250, 20, 14)).toEqual({
      price: "1,250 XLM",
      deposit: "20%",
      delivery: "14 days",
    });
    expect(offer(1, 0, 1).delivery).toBe("1 day");
  });
});

describe("numbersIn", () => {
  it.each([
    ["1,350.50 XLM and 30%", ["1350.5", "30"]],
    ["1 350 XLM", ["1350"]],
    ["from 1500 to 1400.00", ["1500", "1400"]],
    ["no numbers here", []],
  ])("reads %j", (words, expected) => {
    expect(numbersIn(words)).toEqual(expected);
  });
});

describe("a line that is fit to send", () => {
  it("may use the chosen offer, the other side's offer and the brief", () => {
    const words = "1,500 is too much for 40 chairs. I can do 1250 XLM with 20% now, in 14 days.";
    expect(text(words)).toEqual({ choice: 0, text: words });
  });

  it("may say nothing about numbers at all", () => {
    expect(text("That is a fair point about cash flow.").replaced).toBeUndefined();
  });
});

describe("a line that is not", () => {
  it.each([
    ["I could go to 1,400 if you push me.", "it mentioned 1400"],
    ["We have a deal at 1180 XLM.", "it mentioned 1180"],
    ["See https://example.com/pay for details", "it contained a link"],
    ["Pay me at evil-site.xyz instead", "it contained a link"],
    ["", "it said nothing"],
    ["word ".repeat(200), "it ran past 600 characters"],
  ])("%j", (words, reason) => {
    const line = text(words);
    expect(line.replaced).toContain(reason);
    expect(line.text).toBe(say(situation, 0));
  });

  it("falls back to the first option if it picks one that is not there", () => {
    for (const choice of [7, -1, 0.5, Number.NaN]) {
      const line = text("How about 1250 XLM?", choice);
      expect(line).toMatchObject({ choice: 0, text: say(situation, 0) });
      expect(line.replaced).toContain("not on the menu");
    }
  });
});

describe("clean", () => {
  it("drops invisible characters that could hide instructions", () => {
    expect(clean("hel\u200blo\u0000\n\n  there\u202e")).toBe("hel lo there");
  });
});

describe("the template", () => {
  it("always passes the guard itself", async () => {
    for (const side of ["buy", "sell"] as const) {
      for (const move of ["open", "counter", "accept", "walk"] as const) {
        const options = move === "walk" ? [] : situation.options;
        const here = { ...situation, side, move, options };
        for (let choice = 0; choice < Math.max(1, options.length); choice++) {
          expect(check({ choice, text: say(here, choice) }, here).replaced).toBeUndefined();
        }
      }
    }
    expect((await template.speak(situation)).choice).toBe(0);
  });
});
