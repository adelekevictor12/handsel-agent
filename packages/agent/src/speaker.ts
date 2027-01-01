/**
 * The part that talks. A speaker picks one option from the strategist's menu and
 * says it in words. It can be a language model, because nothing it is told is
 * secret and nothing it picks can cost the owner more.
 */
import { type Field, formatAmount, type Numbers, type Side, type TokenInfo } from "@handsel/sdk";
import type { Option } from "./strategy.ts";

/** An offer the way a person would say it. */
export interface Spoken {
  price: string;
  deposit: string;
  delivery: string;
}

export interface Situation {
  /** Which side we speak for. */
  side: Side;
  /** The written description of the goods, if the owner shared it. */
  brief?: string | undefined;
  move: "open" | "counter" | "accept" | "walk";
  /**
   * For "open" and "counter", offers to choose from. They are all worth the same
   * to the owner. For "accept" it is the offer being taken. Empty for "walk".
   */
  options: (Spoken & { leans: Option["leans"] })[];
  /** The other side's latest offer. */
  theirs?: Spoken | undefined;
  /** The conversation so far, oldest first. */
  said: { by: "us" | "them"; text: string }[];
}

export interface Line {
  /** Which option, counting from 0. */
  choice: number;
  text: string;
}

export interface Speaker {
  /** Shown to people watching, for example "Claude" or "Template". */
  name: string;
  speak(situation: Situation): Promise<Line>;
}

/** Put numbers into words. `step` and `token` come from the table. */
export function inWords(numbers: Numbers, step: bigint, token: TokenInfo): Spoken {
  const { price, deposit, days } = numbers;
  return {
    price: `${formatAmount(step * BigInt(price), token.decimals)} ${token.symbol}`,
    deposit: `${deposit}%`,
    delivery: days === 1 ? "1 day" : `${days} days`,
  };
}

const whole = (o: Spoken) =>
  `${o.price}, with ${o.deposit} up front and delivery within ${o.delivery}`;

const LEANS: Record<Side, Record<Field | "all", string>> = {
  buy: {
    price: "I can move on the price.",
    deposit: "If cash up front helps you, I can pay more of it now.",
    days: "I can give you longer to deliver.",
    all: "Let me come closer.",
  },
  sell: {
    price: "I can come down on the price.",
    deposit: "I can take less of it up front.",
    days: "I can get it to you sooner.",
    all: "Let me come closer.",
  },
};

/**
 * Says the first option in plain sentences. Needs no model and no key, and is
 * what every other speaker falls back to.
 */
export const template: Speaker = {
  name: "Template",
  async speak(situation) {
    return { choice: 0, text: say(situation, 0) };
  },
};

/** The template's words for one option. */
export function say({ side, move, options, theirs }: Situation, choice: number): string {
  const option = options[choice];
  if (move === "walk" || !option) {
    return "I have gone as far as I am allowed to go. Thank you for your time.";
  }
  if (move === "accept") return `Agreed: ${whole(option)}. I am signing it now.`;
  if (move === "open") {
    const offer = side === "buy" ? "I can pay" : "I can supply this for";
    return `Hello. ${offer} ${whole(option)}.`;
  }
  const answer = theirs ? `${theirs.price} does not work for me. ` : "";
  return `${answer}${LEANS[side][option.leans]} How about ${whole(option)}?`;
}
