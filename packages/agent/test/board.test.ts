import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Authority, encodeOffer, type Listing, type Numbers } from "@handpenny/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { goTo, isKnown, whoAnswered } from "../src/board.ts";
import { TESTNET_XLM } from "../src/demo.ts";
import { haggleServer } from "../src/server.ts";
import { shopAround } from "../src/shop.ts";
import { template } from "../src/speaker.ts";
import { approach } from "../src/wire.ts";
import {
  allOf,
  BRIEF,
  buyerLimits,
  buyerPlan,
  FakeChain,
  type Player,
  player,
  sellerLimits,
  sellerPlan,
  xlm,
} from "./fake.ts";

const open: Server[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const server of open.splice(0)) server.close();
});

/** A buyer with mandate 1, and sellers of the same goods from mandate 2 on. */
function market(...limits: Partial<Numbers>[]) {
  const chain = Object.assign(new FakeChain(), {
    onBoard: [] as Listing[],
    answers: async () => ({ listings: chain.onBoard }),
  });
  const buyer = player("buy", 1, buyerLimits, buyerPlan);
  const sellers = limits.map((some, i) =>
    player("sell", i + 2, { ...sellerLimits, ...some }, sellerPlan),
  );
  for (const { mandate } of [buyer, ...sellers]) chain.mandates.set(mandate.id, mandate);
  const sit = ({ signer, mandate: mine, plan }: Player, authority: Authority) => ({
    ...{ chain, signer, mine, plan, authority, token: xlm, brief: BRIEF },
  });
  return { chain, buyer, sellers, sit, seat: sit(buyer, allOf(buyer)) };
}

type Market = ReturnType<typeof market>;

const answer = ({ mandate }: Player, reach: string): Listing => ({
  mandate,
  notice: { mandate: mandate.id, answers: 1, words: "", reach, place: 1, postedAt: 0 },
});

async function offerOf({ chain }: Market, who: Player, price: number, life = 1000) {
  const ids = who.mandate.side === "sell" ? { buy: 1, sell: who.mandate.id } : { buy: 1, sell: 2 };
  const terms = { ...ids, price, deposit: 20, days: 14 };
  const { ledger } = await chain.clock();
  return encodeOffer(await chain.offer(who.signer, terms, allOf(who), ledger + life));
}

/** Pretend that these names on the internet are servers on this computer. */
function internet(names: Record<string, string>) {
  const real = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const { origin, pathname } = new URL(String(input));
    const there = names[origin];
    if (!there) return Promise.reject(new TypeError("fetch failed"));
    return real(there + pathname, init);
  });
}

async function listen(server: Server): Promise<string> {
  open.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const stand = (here: Market, who: Player) =>
  listen(haggleServer({ seat: here.sit(who, allOf(who)), speaker: template }));

describe("going to everybody who answered on the board", () => {
  it("haggles with the agents and weighs the offers, and takes the best", async () => {
    for (const [price, winner] of [
      [1250, 3],
      [1500, 2],
    ] as const) {
      const here = market({ price: 1100 }, {}, {});
      const [live, absent, broken] = here.sellers as [Player, Player, Player];
      internet({ "https://live.example": await stand(here, live) });
      here.chain.onBoard = [
        answer(absent, await offerOf(here, absent, price)),
        answer(broken, "https://nobody.example"),
        answer(live, "https://live.example/"),
      ];
      const answers = await whoAnswered(here.seat);
      expect(answers.map(({ problem }) => problem?.message)).toEqual([
        undefined,
        "nobody answers at https://nobody.example/",
        undefined,
      ]);
      const others = answers.flatMap(({ other }) => other ?? []);
      const deal = await shopAround(here.seat, others, { speaker: template });
      expect(deal?.talk.theirs.id).toBe(winner);
      expect(here.chain.struck).toHaveLength(1);
      vi.restoreAllMocks();
    }
  });
});

describe("somebody who answered", () => {
  const whyNot = async (here: Market, listing: Listing) =>
    goTo(here.seat, listing).then(
      () => "nothing",
      (error: Error) => error.message,
    );

  it("has to leave something we can use", async () => {
    const here = market({});
    const [seller] = here.sellers as [Player];
    const call = internet({});
    for (const reach of ["", "ring the bell", "http://a.example", "https://192.168.0.1"]) {
      expect(await whyNot(here, answer(seller, reach))).toContain("neither an offer nor an addr");
    }
    // Nobody in our own network was bothered.
    expect(call).not.toHaveBeenCalled();
  });

  it("has to speak for the mandate that answered", async () => {
    const here = market({}, {});
    const [one, two] = here.sellers as [Player, Player];
    internet({ "https://one.example": await stand(here, one) });
    expect(await whyNot(here, answer(two, "https://one.example"))).toBe(
      "the agent at https://one.example speaks for mandate 2, not 3",
    );
  });

  it("has to leave an offer that is valid, and its own", async () => {
    const here = market({}, {});
    const [one, two] = here.sellers as [Player, Player];
    const good = await offerOf(here, one, 1300);
    expect(await whyNot(here, answer(one, good))).toBe("nothing");
    expect(await whyNot(here, answer(two, good))).toBe("it names other mandates");
    const mine = await offerOf(here, here.buyer, 1300);
    expect(await whyNot(here, answer(one, mine))).toContain("from our own side");
    const old = await offerOf(here, one, 1300, 0);
    expect(await whyNot(here, answer(one, old))).toBe("it has expired");

    // Signed with the real key, and further than its owner would go.
    const loose = Authority.grant(
      player("sell", 2, { price: 1, deposit: 1, days: 1 }, sellerPlan).secret,
      {
        price: 900,
        deposit: 20,
        days: 14,
      },
    );
    const terms = { buy: 1, sell: 2, price: 900, deposit: 20, days: 14 };
    const forged = encodeOffer(await here.chain.offer(one.signer, terms, loose, 9_999));
    expect(await whyNot(here, answer(one, forged))).toContain("does not match the seal");

    one.mandate.state = { kind: "revoked" };
    expect(await whyNot(here, answer(one, good))).toBe("mandate 2 is revoked");
  });
});

describe("an address that sends us on", () => {
  it("is not followed", async () => {
    const here = market({});
    const [seller] = here.sellers as [Player];
    const inside = vi.fn();
    const router = await listen(
      createServer((_, response) => {
        inside();
        response.end("{}");
      }),
    );
    const away = await listen(
      createServer((_, response) => response.writeHead(307, { location: router }).end()),
    );
    internet({ "https://sly.example": away });
    await expect(goTo(here.seat, answer(seller, "https://sly.example"))).rejects.toThrow(
      "sends us on to another address",
    );
    vi.restoreAllMocks();
    await expect(approach(here.seat, away)).rejects.toThrow("sends us on to another address");
    expect(inside).not.toHaveBeenCalled();
  });
});

describe("isKnown", () => {
  it("goes by the address, because anybody can make a token and call it XLM", () => {
    expect(isKnown({ address: TESTNET_XLM })).toBe(true);
    const fake = { address: "CDPEZJVZRKU2SGKL453BIHTTKALULHL6DYE4LV4DRZDR6QWJMOE7KL2X" };
    expect(isKnown({ ...fake, symbol: "XLM" } as typeof fake)).toBe(false);
  });
});
