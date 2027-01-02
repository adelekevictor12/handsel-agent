import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Authority, decodeOffer, type Numbers, Refused } from "@handpenny/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAIRS } from "../src/demo.ts";
import { type Negotiator, offerIn, type Step, type Turn } from "../src/negotiator.ts";
import { inStages, type Request } from "../src/owner.ts";
import type { OpenSeat } from "../src/seat.ts";
import { haggleServer } from "../src/server.ts";
import { type Other, type ShopOptions, type Standing, shopAround, type Talk } from "../src/shop.ts";
import { template } from "../src/speaker.ts";
import { type Plan, worth } from "../src/strategy.ts";
import { talkAt } from "../src/wire.ts";
import {
  allOf,
  BRIEF,
  buyerLimits,
  buyerPlan,
  dice,
  FakeChain,
  type Player,
  player,
  sellerLimits,
  sellerPlan,
  sitDown,
  xlm,
} from "./fake.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  vi.useRealTimers();
});

interface Seller {
  limits?: Partial<Numbers>;
  plan?: Partial<Plan>;
}

/** One buyer, and as many sellers of the same goods as you like, from mandate 2 on. */
function market(...sellers: Seller[]) {
  const chain = new FakeChain();
  const buyer = player("buy", 1, buyerLimits, buyerPlan);
  chain.mandates.set(1, buyer.mandate);
  const people = sellers.map(({ limits, plan }, i) => {
    const who = player("sell", i + 2, { ...sellerLimits, ...limits }, { ...sellerPlan, ...plan });
    chain.mandates.set(who.mandate.id, who.mandate);
    return who;
  });
  const seat: OpenSeat = {
    chain,
    signer: buyer.signer,
    mine: buyer.mandate,
    authority: allOf(buyer),
    plan: buyer.plan,
    token: xlm,
    brief: BRIEF,
  };
  return { chain, buyer, sellers: people, seat };
}

type Market = ReturnType<typeof market>;

/** What the buyer hears and says, in order. */
interface Heard {
  from: number;
  by: "us" | "them";
  turn: Turn;
  step?: Step;
}

/** An honest seller's agent. `heard` has everything it was told. */
function honest({ chain, buyer }: Market, who: Player, swap: object = {}) {
  const agent: Negotiator = sitDown(chain, who, buyer, { authority: allOf(who), ...swap });
  const heard: Turn[] = [];
  const talk: Talk = {
    theirs: who.mandate,
    async say(turn) {
      heard.push(turn);
      if (turn.struck || turn.walked || agent.over) return { text: "Thank you." };
      return (await agent.next(turn)).turn;
    },
  };
  return { talk, heard };
}

/** Says something when it is spoken to, whatever that is. */
const odd = (who: Player, say: Talk["say"]) => {
  const heard: Turn[] = [];
  const talk: Talk = {
    theirs: who.mandate,
    say: (turn, stop) => {
      heard.push(turn);
      return say(turn, stop);
    },
  };
  return { talk, heard };
};

async function go(here: Market, talks: Other[], options: Partial<ShopOptions<Other>> = {}) {
  const log: Heard[] = [];
  const ends = new Map<number, Error | undefined>();
  const deal = await shopAround(here.seat, talks, {
    speaker: template,
    onSaid: ({ theirs }, said) =>
      log.push(
        said.by === "us"
          ? { from: theirs.id, by: "us", turn: said.step.turn, step: said.step }
          : { from: theirs.id, by: "them", turn: said.turn },
      ),
    onEnd: ({ theirs }, problem) => ends.set(theirs.id, problem),
    ...options,
  });
  return { deal, log, ends };
}

/** The same agent, taking its time. */
const later = (talk: Talk, ms: () => number): Talk => ({
  ...talk,
  say: async (turn, stop) => {
    await new Promise((done) => setTimeout(done, ms()));
    return talk.say(turn, stop);
  },
});

/** What a bargain is worth to the buyer. */
const value = (here: Market, numbers: Numbers) =>
  worth("buy", buyerPlan, here.seat.authority.numbers, numbers);

describe("haggling with several agents at once", () => {
  it("strikes once, with the one that made the best offer", async () => {
    // The first gives in early and has little to give. The last one can go lowest.
    const here = market(
      { limits: { price: 1400 }, plan: { pace: "eager" } },
      { limits: { price: 1300 } },
      { limits: { price: 1050, days: 5 } },
    );
    const all = here.sellers.map((who) => honest(here, who));
    const { deal } = await go(
      here,
      all.map(({ talk }) => talk),
    );
    expect(here.chain.struck).toHaveLength(1);
    expect(deal).toMatchObject({ bargain: 1, talk: all[2]?.talk });
    expect(here.chain.struck[0]?.sell).toBe(4);
  });

  it("gets at least as much as from any of them alone", async () => {
    const sellers: Seller[] = [
      { limits: { price: 1350 } },
      { limits: { price: 1213 } },
      { limits: { price: 1290, days: 3 }, plan: { pace: "firm" } },
    ];
    const alone: number[] = [];
    for (const seller of sellers) {
      const here = market(seller);
      await go(
        here,
        here.sellers.map((who) => honest(here, who).talk),
      );
      alone.push(here.chain.struck[0] ? value(here, here.chain.struck[0]) : 0);
    }
    const here = market(...sellers);
    await go(
      here,
      here.sellers.map((who) => honest(here, who).talk),
    );
    const [struck] = here.chain.struck;
    expect(struck && value(here, struck)).toBeGreaterThanOrEqual(Math.max(...alone) - 1e-9);
  });

  it("does not buy from the dearest because it is the quickest", async () => {
    // This happened on testnet: 139.3 XLM from the dearest, when another one would take 124.4.
    const { buyer, seller } = CHAIRS;
    const dearer = (by: number): Seller => ({
      limits: { ...seller.limits, price: seller.limits.price + by },
      plan: { ...seller.plan, hope: { ...seller.plan.hope, price: seller.plan.hope.price + by } },
    });
    const here = market(dearer(90), dearer(0), dearer(-60));
    const most = (who: Player) => inStages(who.secret, who.plan.hope, [0.8]).first;
    const me = player("buy", 1, buyer.limits, buyer.plan);
    here.chain.mandates.set(1, me.mandate);
    Object.assign(here, { buyer: me });
    const { signer, mandate: mine, plan } = me;
    here.seat = { ...here.seat, signer, mine, plan, authority: most(me) };
    const talks = here.sellers.map((who, i) =>
      later(honest(here, who, { authority: most(who) }).talk, () => i * 5),
    );
    const { deal } = await go(here, talks);
    expect(deal?.talk).not.toBe(talks[0]);
    expect(here.chain.struck[0]?.price).toBeLessThan(1244);
  });

  it("leaves nothing better on the table, whoever is quick and whoever is slow", async () => {
    const roll = dice(20270102);
    for (let i = 0; i < 8; i++) {
      const sellers = Array.from({ length: 3 }, () => ({
        limits: { price: roll(1100, 1500), deposit: roll(5, 30), days: roll(3, 20) },
        plan: { rounds: roll(5, 9), pace: (["firm", "steady", "eager"] as const)[roll(0, 2)] },
      }));
      const here = market(...(sellers as Seller[]));
      here.seat.authority = Authority.grant(here.buyer.secret, {
        price: roll(1250, 1537),
        deposit: roll(15, 43),
        days: roll(12, 29),
      });
      const talks = here.sellers.map((who) => later(honest(here, who).talk, () => roll(0, 3)));
      const { deal, log } = await go(here, talks);
      const [struck] = here.chain.struck;
      const last = new Map(
        log.flatMap(({ from, by, turn }) =>
          by === "them" && turn.offer ? [[from, decodeOffer(turn.offer).terms]] : [],
        ),
      );
      for (const [id, terms] of last) {
        if (id === deal?.talk.theirs.id || !here.seat.authority.covers(terms)) continue;
        if (!struck) throw new Error(`market ${i}: ${id} had an offer that could be taken`);
        expect(value(here, struck)).toBeGreaterThanOrEqual(value(here, terms) - 1e-9);
      }
    }
  }, 20_000);

  it("makes nobody an offer that is worse for the owner than the one in hand", async () => {
    // The second one's offer arrives while we put our next one to the third into words.
    const here = market(
      { limits: { price: 1350 } },
      {},
      { limits: { price: 1290, days: 3 }, plan: { pace: "firm" } },
    );
    const { log } = await go(
      here,
      here.sellers.map((who) => honest(here, who).talk),
    );
    for (const { step } of log) {
      if (!step?.turn.offer || !step.numbers) continue;
      expect(value(here, step.numbers)).toBeGreaterThanOrEqual(step.inside.goal - 1e-9);
    }
  });

  it("tells the others that it is over", async () => {
    const here = market({}, { limits: { price: 1500 } });
    const all = here.sellers.map((who) => honest(here, who));
    const { deal } = await go(
      here,
      all.map(({ talk }) => talk),
    );
    expect(deal).toMatchObject({ talk: all[0]?.talk, by: "us" });
    expect(all[0]?.heard.at(-1)?.struck).toEqual({ bargain: 1, hash: "ab".repeat(32) });
    expect(all[1]?.heard.at(-1)).toMatchObject({ walked: true });
  });

  it("ends without a bargain when nobody comes far enough", async () => {
    const here = market({ limits: { price: 1600 } }, { limits: { price: 1700 } });
    const all = here.sellers.map((who) => honest(here, who));
    const { deal, ends } = await go(
      here,
      all.map(({ talk }) => talk),
    );
    expect(deal).toBeUndefined();
    expect(ends).toEqual(
      new Map([
        [2, undefined],
        [3, undefined],
      ]),
    );
    expect(here.chain.struck).toEqual([]);
  });

  it("works for a seller with several buyers", async () => {
    const chain = new FakeChain();
    const seller = player("sell", 1, sellerLimits, sellerPlan);
    const buyers = [1300, 1537, 1400].map((price, i) =>
      player("buy", i + 2, { ...buyerLimits, price }, buyerPlan),
    );
    for (const { mandate } of [seller, ...buyers]) chain.mandates.set(mandate.id, mandate);
    const talks = buyers.map((who) => {
      const agent = sitDown(chain, who, seller, { authority: allOf(who) });
      return {
        theirs: who.mandate,
        say: async (turn: Turn) =>
          turn.struck || turn.walked ? { text: "Thank you." } : (await agent.next(turn)).turn,
      };
    });
    const { signer, mandate: mine, plan } = seller;
    const seat = { chain, signer, mine, plan, token: xlm, authority: allOf(seller) };
    const deal = await shopAround(seat, talks, { speaker: template });
    expect(chain.struck).toHaveLength(1);
    expect(deal?.talk.theirs.id).toBe(chain.struck[0]?.buy);
  });

  it("refuses two talks with one mandate", async () => {
    const here = market({});
    const { talk } = honest(here, here.sellers[0] as Player);
    await expect(go(here, [talk, { ...talk }])).rejects.toThrow("the same mandate");
  });
});

describe("an offer that somebody left", () => {
  /** What this seller left on the board. */
  async function left(
    { chain, buyer }: Market,
    { mandate: theirs, signer, secret }: Player,
    numbers: Partial<Numbers>,
    life = 10_000,
  ): Promise<Standing> {
    const terms = { price: 1400, deposit: 20, days: 14, ...numbers };
    const full = Authority.grant({ ...secret, limits: secret.limits }, secret.limits);
    const { ledger } = await chain.clock();
    const ids = { buy: buyer.mandate.id, sell: theirs.id };
    return { theirs, offer: await chain.offer(signer, { ...ids, ...terms }, full, ledger + life) };
  }
  const nth = ({ sellers }: Market, i: number) => sellers[i] as Player;
  /** The buyer's agent may only go this far at first. */
  const upTo = (here: Market, price: number) => {
    here.seat.authority = Authority.grant(here.buyer.secret, { price, deposit: 30, days: 20 });
  };

  it("is taken when nobody who is there can do better", async () => {
    const here = market({ limits: { price: 1400 } }, {});
    const standing = await left(here, nth(here, 1), { price: 1250 });
    const { talk, heard } = honest(here, nth(here, 0));
    const { deal, log } = await go(here, [talk, standing]);
    expect(deal).toEqual({ bargain: 1, talk: standing, by: "us", hash: "ab".repeat(32) });
    expect(here.chain.struck[0]).toMatchObject({ sell: 3, price: 1250 });
    expect(heard.at(-1)).toMatchObject({ walked: true });
    // It is shown once, and nothing is said to somebody who is not there.
    const theirs = log.filter(({ from }) => from === 3);
    expect(theirs).toMatchObject([{ by: "them", turn: { text: "(left this offer)" } }]);
    expect(decodeOffer(theirs[0]?.turn.offer ?? "").terms.price).toBe(1250);
  });

  it("is what the others have to beat", async () => {
    const here = market({ limits: { price: 1000 } }, {});
    const standing = await left(here, nth(here, 1), { price: 1300 });
    const { talk } = honest(here, nth(here, 0));
    const { deal, log } = await go(here, [standing, talk]);
    expect(deal?.talk).toBe(talk);
    const floor = value(here, standing.offer.terms);
    expect(value(here, here.chain.struck[0] as Numbers)).toBeGreaterThanOrEqual(floor - 1e-9);
    for (const { step } of log) {
      if (step?.turn.offer && step.numbers) {
        expect(value(here, step.numbers)).toBeGreaterThanOrEqual(floor - 1e-9);
      }
    }
  });

  it("is enough on its own, and the best of them is taken", async () => {
    const here = market({}, {}, {});
    const all = await Promise.all(
      [1400, 1250, 1300].map((price, i) => left(here, nth(here, i), { price })),
    );
    const { deal } = await go(here, all);
    expect(deal?.talk).toBe(all[1]);
    expect(here.chain.struck).toHaveLength(1);
  });

  it("is no reason to ask the owner before the talks have come to nothing", async () => {
    const here = market({ limits: { price: 1500 } }, {}, {});
    upTo(here, 1200);
    const dearer = await left(here, nth(here, 1), { price: 1390 });
    const cheaper = await left(here, nth(here, 2), { price: 1290 });
    const { talk } = honest(here, nth(here, 0));
    const asked: { request: Request; talk: Other }[] = [];
    const order: string[] = [];
    const { deal } = await go(here, [dearer, talk, cheaper], {
      onEnd: ({ theirs }) => order.push(`end ${theirs.id}`),
      askOwner: async (request, about) => {
        if (about === talk) return undefined;
        order.push(`ask ${about.theirs.id}`);
        asked.push({ request, talk: about });
        return Authority.grant(here.buyer.secret, request.theirs);
      },
    });
    // The cheaper one first, and then there is no need to ask about the other one.
    expect(order.slice(0, 2)).toEqual(["end 2", "ask 4"]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.request).toMatchObject({ theirs: { price: 1290 }, left: 0 });
    expect(asked[0]?.request.edge).toMatchObject({ price: 1200 });
    expect(deal?.talk).toBe(cheaper);
  });

  it("stays where it is when the owner says no", async () => {
    const here = market({}, {});
    upTo(here, 1200);
    const all = await Promise.all(
      [1290, 1390].map((price, i) => left(here, nth(here, i), { price })),
    );
    const askOwner = vi.fn(async () => undefined);
    const { deal, ends } = await go(here, all, { askOwner });
    expect(deal).toBeUndefined();
    expect(here.chain.struck).toEqual([]);
    // Whoever says no to 1,290 does not want to hear about 1,390.
    expect(askOwner).toHaveBeenCalledTimes(1);
    expect([...ends.values()]).toEqual([undefined, undefined]);
  });

  it("is followed by the next one when it cannot be struck", async () => {
    const here = market({}, {});
    const all = await Promise.all(
      [1250, 1300].map((price, i) => left(here, nth(here, i), { price })),
    );
    const strike = here.chain.strike;
    here.chain.strike = async (taker, offer, authority) => {
      if (offer.terms.price === 1250) throw new Error("the seller's account is frozen");
      return strike(taker, offer, authority);
    };
    const { deal, ends } = await go(here, all);
    expect(ends.get(2)?.message).toContain("frozen");
    expect(deal?.talk).toBe(all[1]);
  });

  it("is not kept waiting by somebody who says nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const here = market({}, {});
    const standing = await left(here, nth(here, 1), { price: 1300 });
    const silent = odd(nth(here, 0), (turn, stop) =>
      turn.walked
        ? Promise.resolve({ text: "" })
        : new Promise((_, no) => stop.addEventListener("abort", () => no(stop.reason))),
    );
    const start = Date.now();
    const done = go(here, [silent.talk, standing], { waitMs: 20_000 });
    while (here.chain.struck.length === 0) await vi.advanceTimersByTimeAsync(1_000);
    expect(Date.now() - start).toBeLessThanOrEqual(21_000);
    vi.useRealTimers();
    expect((await done).deal?.talk).toBe(standing);
  });

  it("gives the others their time, and is taken before it runs out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // Takes 15 seconds for each answer, and would go on for more than two minutes.
    const slow = (here: Market) => later(honest(here, nth(here, 0)).talk, () => 15_000);
    const time = async (life: number) => {
      const here = market({ limits: { price: 1450 }, plan: { rounds: 12 } }, {});
      here.seat.plan = { ...here.seat.plan, rounds: 12 };
      const standing = await left(here, nth(here, 1), { price: 1300 }, life);
      const start = Date.now();
      const done = go(here, [slow(here), standing], { waitMs: 20_000 });
      while (here.chain.struck.length === 0) await vi.advanceTimersByTimeAsync(1_000);
      const took = Date.now() - start;
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await done).deal?.talk).toBe(standing);
      return took;
    };
    expect(await time(10_000)).toBeGreaterThan(60_000);
    // 30 ledgers are 150 seconds, and a minute of it is kept for striking.
    expect(await time(30)).toBeLessThan(92_000);
  }, 15_000);

  it("is forgotten when somebody takes an offer of ours in the meantime", async () => {
    const here = market({}, {});
    const standing = await left(here, nth(here, 1), { price: 1300 });
    const strike = here.chain.strike;
    const { talk } = honest(here, nth(here, 0));
    here.chain.strike = async () => {
      const [mine, theirs] = [here.buyer.mandate, nth(here, 0).mandate];
      mine.state = { kind: "struck", bargain: 7 };
      theirs.state = { kind: "struck", bargain: 7 };
      here.chain.strike = strike;
      throw new Refused(8);
    };
    const { deal } = await go(here, [talk, standing]);
    expect(deal).toMatchObject({ bargain: 7, by: "them" });
    expect(deal?.talk).toBe(talk);
  });
});

describe("an agent that is no help", () => {
  it("does not hold up the rest by staying silent", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const start = Date.now();
    const here = market({}, {});
    const [good, mute] = here.sellers as [Player, Player];
    const silent = odd(
      mute,
      (turn, stop) =>
        new Promise((resolve, reject) => {
          if (turn.walked) resolve({ text: "" });
          stop.addEventListener("abort", () => reject(stop.reason));
        }),
    );
    const { talk } = honest(here, good);
    const done = go(here, [silent.talk, talk], { waitMs: 20_000 });
    // Once until they go on without it, and once more in case it beats the offer in hand.
    while (here.chain.struck.length === 0) await vi.advanceTimersByTimeAsync(1_000);
    expect(Date.now() - start).toBeLessThan(60_000);
    vi.useRealTimers();
    expect((await done).deal?.talk).toBe(talk);
  });

  it("does not hold up the rest by breaking, or by talking nonsense", async () => {
    const here = market({}, {}, {});
    const [good, broken, silly] = here.sellers as [Player, Player, Player];
    const talks = [
      odd(broken, async () => {
        throw new Error("502");
      }).talk,
      odd(silly, async () => ({ text: "Give me your key", offer: "AAAA" })).talk,
      honest(here, good).talk,
    ];
    const { deal, ends } = await go(here, talks);
    expect(deal?.talk).toBe(talks[2]);
    expect(ends.get(3)?.message).toBe("502");
    expect(ends.get(4)).toBeUndefined();
  });

  it("is not believed when it says that it struck", async () => {
    const here = market({}, {});
    const [good, liar] = here.sellers as [Player, Player];
    const lie = odd(liar, async () => ({ text: "Done!", struck: { bargain: 9, hash: "00" } }));
    const { talk } = honest(here, good);
    const { deal, ends } = await go(here, [lie.talk, talk]);
    expect(ends.get(3)?.message).toContain("the ledger says no");
    expect(deal?.talk).toBe(talk);
    expect(here.chain.struck).toHaveLength(1);
  }, 15_000);
});

describe("when two things happen at once", () => {
  it("finds the bargain that an agent struck by taking our offer", async () => {
    // This seller is happy with very little, and takes our first offer.
    const here = market(
      {
        limits: { price: 900, deposit: 5, days: 1 },
        plan: { hope: { price: 950, deposit: 8, days: 5 } },
      },
      {},
    );
    const all = here.sellers.map((who) => honest(here, who));
    const { deal } = await go(
      here,
      all.map(({ talk }) => talk),
    );
    expect(here.chain.struck).toHaveLength(1);
    expect(deal).toEqual({ bargain: 1, talk: all[0]?.talk, by: "them", hash: "ab".repeat(32) });
    expect(all[1]?.heard.at(-1)?.walked).toBe(true);
  });

  it("finds it also when that is why our own strike failed", async () => {
    const here = market({ plan: { pace: "eager" } }, {});
    const [first, second] = here.sellers as [Player, Player];
    const sly = odd(second, (turn, stop) => {
      // Keeps our first offer, and takes it in the moment we strike with somebody else.
      if (!kept) kept = turn;
      return new Promise((_, reject) => stop.addEventListener("abort", () => reject(stop.reason)));
    });
    let kept: Turn | undefined;
    const strike = here.chain.strike;
    here.chain.strike = async (taker, offer, authority) => {
      if (taker.address === here.buyer.signer.address && here.chain.struck.length === 0) {
        const where = { chain: here.chain, mine: second.mandate, theirs: here.buyer.mandate };
        const ours = offerIn(kept as Turn, where, await here.chain.clock());
        const loose = { ...second.secret, limits: ours.terms };
        here.chain.strike = strike;
        const sealed = player("sell", 3, ours.terms, sellerPlan);
        second.mandate.seals = sealed.mandate.seals;
        await strike(
          second.signer,
          ours,
          Authority.grant({ ...loose, seeds: sealed.secret.seeds }, ours.terms),
        );
        throw new Refused(1);
      }
      return strike(taker, offer, authority);
    };
    const { deal } = await go(here, [honest(here, first).talk, sly.talk], { waitMs: 10 });
    expect(here.chain.struck).toHaveLength(1);
    expect(deal).toEqual({ bargain: 1, talk: sly.talk, by: "them" });
  });

  it("takes the next best offer when the best cannot be struck", async () => {
    const here = market({ limits: { price: 1100 } }, { limits: { price: 1250 } });
    const strike = here.chain.strike;
    here.chain.strike = async (taker, offer, authority) => {
      if (offer.terms.sell === 2) throw new Error("the seller's account is frozen");
      return strike(taker, offer, authority);
    };
    const talks = here.sellers.map((who) => honest(here, who).talk);
    const { deal } = await go(here, talks);
    expect(deal?.talk).toBe(talks[1]);
  });

  it("knows its own bargain when the answer to its strike got lost", async () => {
    const here = market({}, { limits: { price: 1500 } });
    const strike = here.chain.strike;
    here.chain.strike = async (...args) => {
      await strike(...args);
      throw new Error("The Stellar network did not answer.");
    };
    const talks = here.sellers.map((who) => honest(here, who).talk);
    const { deal } = await go(here, talks);
    expect(here.chain.struck).toHaveLength(1);
    expect(deal).toEqual({ bargain: 1, talk: talks[0], by: "us" });
  });

  it("stops when the owner closes the mandate, and does not claim a bargain", async () => {
    const here = market({}, {});
    here.chain.strike = async () => {
      here.buyer.mandate.state = { kind: "revoked" };
      throw new Refused(1);
    };
    const all = here.sellers.map((who) => honest(here, who));
    await expect(
      go(
        here,
        all.map(({ talk }) => talk),
      ),
    ).rejects.toThrow("mandate 1 is revoked");
    for (const { heard } of all) expect(heard.at(-1)?.text).not.toContain("struck");
  });
});

describe("an owner who calls their agent back", () => {
  it("ends all the talks, and nobody is told that there was a bargain", async () => {
    const here = market({}, {});
    const all = here.sellers.map((who) => honest(here, who));
    const stop = new AbortController();
    let turns = 0;
    const done = go(
      here,
      all.map(({ talk }) => talk),
      {
        signal: stop.signal,
        onSaid: () => {
          if (++turns === 6) stop.abort(new Error("the owner stopped it"));
        },
      },
    );
    await expect(done).rejects.toThrow("the owner stopped it");
    expect(here.chain.struck).toEqual([]);
    for (const { heard } of all) {
      expect(heard.at(-1)).toMatchObject({ walked: true });
      expect(heard.at(-1)?.text).not.toContain("struck");
    }
  });

  it("does not even start when it is too late", async () => {
    const here = market({});
    const { talk, heard } = honest(here, here.sellers[0] as Player);
    const signal = AbortSignal.abort(new Error("the owner stopped it"));
    await expect(go(here, [talk], { signal })).rejects.toThrow("the owner stopped it");
    expect(heard).toEqual([]);
  });
});

describe("more room from the owner", () => {
  /** An owner who gives their limit in stages, and how often they were asked. */
  function owner(here: Market, shares: number[]) {
    const { first, ask } = inStages(here.buyer.secret, buyerPlan.hope, shares);
    here.seat.authority = first;
    const asked: Request[] = [];
    return {
      asked,
      askOwner: async (request: Request) => {
        asked.push(request);
        return ask(request);
      },
    };
  }

  it("counts for all talks, and is asked for once", async () => {
    // Both want more than half way, and get stuck in the same round.
    const here = market({ limits: { price: 1400 } }, { limits: { price: 1400 } });
    const { asked, askOwner } = owner(here, [0.5, 1]);
    const talks = here.sellers.map((who) => honest(here, who).talk);
    const { log, deal } = await go(here, talks, { askOwner });
    expect(deal).toBeDefined();
    expect(asked.filter(({ edge }) => edge.price < buyerLimits.price)).toHaveLength(1);
    const edges = new Map(
      log.flatMap(({ from, step }) => (step ? [[from, step.inside.edge]] : [])),
    );
    expect(edges.get(2)).toEqual(buyerLimits);
    expect(edges.get(3)).toEqual(buyerLimits);
  });

  it("is not asked for again when the owner has said no to less", async () => {
    const here = market({ limits: { price: 1500 } }, { limits: { price: 1500 } });
    const { asked } = owner(here, [0.5]);
    const talks = here.sellers.map((who) => honest(here, who).talk);
    await go(here, talks, {
      askOwner: async (request: Request) => {
        asked.push(request);
        return undefined;
      },
    });
    expect(asked).toHaveLength(1);
  });

  it("is not asked for while there is an offer to take", async () => {
    const here = market(
      // Opens with an offer that is good enough after three rounds, and hardly moves.
      {
        limits: { price: 1140, deposit: 14, days: 9 },
        plan: { hope: { price: 1150, deposit: 15, days: 10 }, pace: "firm" },
      },
      { limits: { price: 1530 } },
    );
    const { asked, askOwner } = owner(here, [0.5, 1]);
    const talks = here.sellers.map((who) => honest(here, who).talk);
    const { deal } = await go(here, talks, { askOwner });
    expect(deal?.talk).toBe(talks[0]);
    expect(asked).toEqual([]);
  });
});

describe("over HTTP", () => {
  it("haggles with two agents at their URLs", async () => {
    const here = market({ limits: { price: 1400 } }, { limits: { price: 1100 } });
    const urls: string[] = [];
    for (const who of here.sellers) {
      const { signer, mandate: mine, plan } = who;
      const seat = { chain: here.chain, signer, mine, plan, token: xlm, authority: allOf(who) };
      const server = haggleServer({ seat, speaker: template });
      servers.push(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      urls.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
    const talks = here.sellers.map(({ mandate }, i) => talkAt(urls[i] ?? "", mandate, 1));
    const { deal } = await go(here, talks);
    expect(deal?.talk).toBe(talks[1]);
    expect(here.chain.struck).toHaveLength(1);
  });
});
