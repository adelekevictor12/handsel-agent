/**
 * One bargain from start to finish on Stellar testnet, with fresh accounts.
 * Also the attack the contract exists to stop: an agent whose real key signs a
 * price its owner never allowed.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Authority } from "../src/limits.ts";
import { split } from "../src/money.ts";
import { decodeOffer, encodeOffer } from "../src/offer.ts";
import { hashText } from "../src/text.ts";
import { handsel, openPair, type Pair, table, XLM } from "./world.ts";

let pair: Pair;
beforeAll(async () => {
  pair = await openPair();
});

describe("a bargain on testnet", () => {
  it("shows both mandates to anyone, but not the limits", async () => {
    const { buyer, seller, ids } = pair;
    const [one, two] = await handsel.mandates([ids.buy, ids.sell]);
    expect(one?.owner).toBe(buyer.owner.address);
    expect(one?.seals).toEqual(buyer.seals);
    expect(two?.agent).toBe(seller.agent.address);
    expect(two?.state).toEqual({ kind: "open" });
    expect(await handsel.allowance(XLM, buyer.owner.address)).toBe(5_000_000_000n);
  });

  it("refuses a hacked buyer's agent that signs 1,600 with its real key", async () => {
    const { buyer, offerAt } = pair;
    const offer = await offerAt(1600);
    const granted = Authority.grant(buyer.secret, buyer.secret.limits);
    // A thief with every slip the owner could ever hand out gets the deposit and
    // the days right, and passes off the slip for 1,500 as proof of 1,600.
    const best = granted.slipsFor({ ...offer.terms, price: 1500 });
    const forged = { slipsFor: () => best } as unknown as Authority;
    const refusal = { name: "Refused", reason: "BuyerPrice", code: 20 };
    await expect(handsel.strike(buyer.agent, offer, forged)).rejects.toMatchObject(refusal);
    await expect(handsel.rehearse(buyer.agent.address, offer, forged)).rejects.toMatchObject(
      refusal,
    );
  });

  it("strikes at an agreed price, pays the deposit and holds the rest", async () => {
    const { buyer, seller, offerAt } = pair;
    const offer = decodeOffer(encodeOffer(await offerAt(1350)));
    await handsel.check(offer);

    const before = await handsel.balance(XLM, seller.owner.address);
    const granted = Authority.grant(buyer.secret, { price: 1400, deposit: 30, days: 21 });
    // A rehearsal goes through and leaves everything as it was.
    await handsel.rehearse(buyer.agent.address, offer, granted);
    expect((await handsel.mandate(offer.terms.buy))?.state).toEqual({ kind: "open" });
    const struck = await handsel.strike(buyer.agent, offer, granted);
    const { total, deposit, held } = split(table.step, 1350, 30);

    const bargain = await handsel.bargain(struck.id);
    expect(bargain).toMatchObject({ price: total, deposit, held, state: { kind: "struck" } });
    expect(await handsel.balance(XLM, seller.owner.address)).toBe(before + deposit);
    await expect(handsel.check(offer)).rejects.toThrow("is closed");

    const evidence = hashText("waybill 118, signed by the gate");
    const sent = await handsel.deliver(seller.owner, struck.id, evidence);
    const delivered = await handsel.bargain(struck.id);
    expect(delivered?.state.kind).toBe("delivered");

    const paid = await handsel.accept(buyer.owner, struck.id);
    const closed = await handsel.bargain(struck.id);
    expect(closed).toMatchObject({ held: 0n, state: { kind: "paid" } });

    const costs = { ...pair.costs, strike: struck.fee, deliver: sent.fee, accept: paid.fee };
    // A user should never be charged for anything but their own entries.
    for (const fee of Object.values(costs)) expect(fee).toBeLessThan(5_000_000n); // half an XLM
    console.log({ bargain: struck.id, strike: struck.hash, accept: paid.hash, costs });
  });
});
