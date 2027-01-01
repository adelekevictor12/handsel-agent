/** Fresh, funded testnet accounts and a pair of open mandates. */
import { Keypair } from "@stellar/stellar-sdk";
import { Handsel, keypairSigner } from "../src/client.ts";
import type { Table } from "../src/contract.ts";
import { Authority, sealLimits } from "../src/limits.ts";
import { TESTNET } from "../src/network.ts";
import { hashText } from "../src/text.ts";

/** Native XLM as a token contract on testnet. */
export const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export const handsel = new Handsel(TESTNET);

export const table: Table = {
  brief: hashText("40 stacking chairs, black, delivered to Yaba"),
  token: XLM,
  step: 1_000_000n, // 0.1 XLM
  inspectSecs: 60,
};

const fresh = () => keypairSigner(Keypair.random());

export async function openPair() {
  const buy = sealLimits("buy", { price: 1500, deposit: 40, days: 30 });
  const sell = sealLimits("sell", { price: 1200, deposit: 20, days: 7 });
  const buyer = { owner: fresh(), agent: fresh(), ...buy };
  const seller = { owner: fresh(), agent: fresh(), ...sell };

  const all = [buyer.owner, buyer.agent, seller.owner, seller.agent];
  await Promise.all(all.map((who) => handsel.rpc.fundAddress(who.address)));

  const clock = await handsel.clock();
  const expiresAt = clock.now + 3600;
  const open = (who: typeof buyer, side: "buy" | "sell") =>
    handsel.open(who.owner, { agent: who.agent.address, side, table, seals: who.seals, expiresAt });
  const [approved, bought, sold] = await Promise.all([
    handsel.approve(buyer.owner, XLM, 5_000_000_000n, { ...clock, expiresAt }),
    open(buyer, "buy"),
    open(seller, "sell"),
  ]);
  const ids = { buy: bought.id, sell: sold.id };

  /** The seller's agent offers this price, at 30% deposit and 14 days. */
  const offerAt = async (price: number) => {
    const { ledger } = await handsel.clock();
    const full = Authority.grant(seller.secret, seller.secret.limits);
    const terms = { ...ids, price, deposit: 30, days: 14 };
    return handsel.offer(seller.agent, terms, full, ledger + 200);
  };
  return { buyer, seller, ids, offerAt, costs: { approve: approved.fee, open: bought.fee } };
}

export type Pair = Awaited<ReturnType<typeof openPair>>;
