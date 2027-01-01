/**
 * The endings that one person brings about alone: an owner who changes their
 * mind, a payment released by a stranger, a seller who never delivers, and an
 * arbiter who decides. On Stellar testnet.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { Authority } from "../src/limits.ts";
import { hashText } from "../src/text.ts";
import { fresh, handsel, openPair, XLM } from "./world.ts";

const HELD = 910_000_000n; // 130 XLM less the 30% deposit

/** Wait until the ledger's own clock is past a moment. */
async function until(moment: number) {
  while ((await handsel.clock()).now <= moment) await sleep(3000);
}

describe.concurrent("endings on testnet", () => {
  it("kills a signed offer when its owner revokes", async () => {
    const { buyer, seller, ids, offerAt } = await openPair();
    const offer = await offerAt(1300);
    await handsel.check(offer);
    const { fee } = await handsel.revoke(seller.owner, ids.sell);

    expect((await handsel.mandate(ids.sell))?.state).toEqual({ kind: "revoked" });
    const granted = Authority.grant(buyer.secret, buyer.secret.limits);
    await expect(handsel.strike(buyer.agent, offer, granted)).rejects.toMatchObject({
      reason: "MandateClosed",
    });
    console.log({ revoke: fee });
  });

  it("lets a stranger release the payment, but only when the time to object is over", async () => {
    const { buyer, seller, strikeAt } = await openPair();
    const id = await strikeAt(1300);
    await handsel.deliver(seller.owner, id, hashText("waybill 120"));
    const stranger = fresh();
    await handsel.fund(stranger.address);
    await expect(handsel.claim(stranger, id)).rejects.toMatchObject({ reason: "WindowOpen" });

    const state = (await handsel.bargain(id))?.state;
    if (state?.kind !== "delivered") throw new Error("not delivered");
    const before = await handsel.balance(XLM, seller.owner.address);
    await until(state.at + 60);
    const late = handsel.object(buyer.owner, id, hashText("too late"));
    await expect(late).rejects.toMatchObject({ reason: "WindowOver" });
    const { fee } = await handsel.claim(stranger, id);

    expect(await handsel.bargain(id)).toMatchObject({ held: 0n, state: { kind: "paid" } });
    expect(await handsel.balance(XLM, seller.owner.address)).toBe(before + HELD);
    console.log({ claim: fee });
  });

  it("gives the balance back when the deadline passes and nothing came", async () => {
    const { buyer, strikeAt } = await openPair({ soonest: 0 });
    const id = await strikeAt(1300, 0);
    const before = await handsel.balance(XLM, buyer.owner.address);
    await until((await handsel.bargain(id))?.dueAt ?? 0);
    const { fee } = await handsel.reclaim(buyer.owner, id);

    expect(await handsel.bargain(id)).toMatchObject({ held: 0n, state: { kind: "refunded" } });
    expect(await handsel.balance(XLM, buyer.owner.address)).toBe(before + HELD - fee);
    console.log({ reclaim: fee });
  });

  it("lets the arbiter split the balance, but only after an objection", async () => {
    const arbiter = fresh();
    await handsel.fund(arbiter.address);
    const { buyer, seller, strikeAt } = await openPair({ arbiter: arbiter.address });
    const id = await strikeAt(1300);
    await handsel.deliver(seller.owner, id, hashText("waybill 121"));
    await expect(handsel.arbitrate(arbiter, id, 0n)).rejects.toMatchObject({
      reason: "NotObjected",
    });
    await handsel.object(buyer.owner, id, hashText("half of them never came"));
    await expect(handsel.arbitrate(arbiter, id, HELD + 1n)).rejects.toMatchObject({
      reason: "BadSplit",
    });

    const before = await handsel.balance(XLM, buyer.owner.address);
    const { fee } = await handsel.arbitrate(arbiter, id, 300_000_000n);
    expect(await handsel.bargain(id)).toMatchObject({
      held: 0n,
      state: { kind: "split", toSeller: 300_000_000n },
    });
    expect(await handsel.balance(XLM, buyer.owner.address)).toBe(before + HELD - 300_000_000n);
    console.log({ arbitrate: fee });
  });
});
