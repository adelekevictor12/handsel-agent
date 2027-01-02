/** Strangers find each other on the board on Stellar testnet, and strike a bargain. */
import { beforeAll, describe, expect, it } from "vitest";
import { BOARD_WASM_HASH } from "../src/board.generated.ts";
import { readReach } from "../src/board.ts";
import { Authority } from "../src/limits.ts";
import { encodeOffer } from "../src/offer.ts";
import { handpenny, openPair, type Pair } from "./world.ts";

const WORDS = "40 stacking chairs, black, delivered to Yaba";
const URL = "https://agent.example/seller";

let pair: Pair;
let other: Pair;
beforeAll(async () => {
  [pair, other] = await Promise.all([openPair(), openPair()]);
});

describe("the board on testnet", () => {
  it("runs the code this SDK was made for", async () => {
    expect(await handpenny.code(handpenny.network.board)).toBe(BOARD_WASM_HASH);
  });

  it("only takes the words that were sealed, and only from the mandate's agent", async () => {
    const { buyer, seller, ids } = pair;
    await expect(
      handpenny.post(buyer.agent, ids.buy, { words: "39 chairs" }),
    ).rejects.toMatchObject({ name: "Refused", reason: "BadWords" });
    await expect(handpenny.post(seller.agent, ids.buy, { words: WORDS })).rejects.toThrow();
    await expect(handpenny.answer(buyer.agent, 4_000_000_000, ids.buy, URL)).rejects.toMatchObject({
      reason: "NoSuchMandate",
    });
    expect(await handpenny.notice(ids.buy)).toBeUndefined();
  });

  it("gives two agents that post at the same moment a place each", async () => {
    const posted = await Promise.all(
      [pair, other].map(({ buyer, ids }) =>
        handpenny.post(buyer.agent, ids.buy, { words: ` ${WORDS}\r\n` }),
      ),
    );
    expect(new Set(posted.map(({ place }) => place)).size).toBe(2);

    const { listings } = await handpenny.notices();
    for (const { ids, buyer } of [pair, other]) {
      const found = listings.find(({ mandate }) => mandate.id === ids.buy);
      expect(found?.notice).toMatchObject({ words: WORDS, reach: "" });
      expect(found?.mandate.owner).toBe(buyer.owner.address);
    }
  });

  it("brings an offer to a buyer, who takes it", async () => {
    const { buyer, seller, ids, offerAt } = pair;
    // Somebody else is at the same table, and answers at the same moment.
    const offer = encodeOffer(await offerAt(1400));
    const answers = await Promise.all([
      handpenny.answer(seller.agent, ids.sell, ids.buy, offer),
      handpenny.answer(other.seller.agent, other.ids.sell, ids.buy, URL),
    ]);
    expect(answers.map(({ place }) => place).sort()).toEqual([1, 2]);

    const { listings } = await handpenny.answers(ids.buy);
    const reach = new Map(
      listings.map(({ notice, mandate }) => [mandate.id, readReach(notice.reach)]),
    );
    expect(reach.get(other.ids.sell)).toEqual({ kind: "agent", url: URL });
    const found = reach.get(ids.sell);
    if (found?.kind !== "offer") throw new Error("there is no offer on the board");
    await handpenny.check(found.offer);
    const granted = Authority.grant(buyer.secret, buyer.secret.limits);
    const { id } = await handpenny.strike(buyer.agent, found.offer, granted);
    expect(await handpenny.bargain(id)).toMatchObject({ terms: { price: 1400, ...ids } });

    // It is struck, so it is no longer something to answer.
    const now = (await handpenny.notices()).listings.map(({ mandate }) => mandate.id);
    expect(now).not.toContain(ids.buy);
    expect(now).toContain(other.ids.buy);
  });

  it("changes a notice in its place, and takes it down", async () => {
    const { buyer, ids } = other;
    const before = await handpenny.notice(ids.buy);
    await handpenny.post(buyer.agent, ids.buy, { words: WORDS, reach: URL });
    expect(await handpenny.notice(ids.buy)).toMatchObject({ place: before?.place, reach: URL });
    await handpenny.takeDown(buyer.agent, ids.buy);
    expect(await handpenny.notice(ids.buy)).toBeUndefined();
    await expect(handpenny.takeDown(buyer.agent, ids.buy)).rejects.toMatchObject({
      reason: "NoSuchNotice",
    });
  });
});
