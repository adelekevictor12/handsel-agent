/** `handpenny demo`: two agents haggle over 40 chairs on testnet and strike a real bargain. */
import { explorerLink, Handpenny, hashText, TESTNET } from "@handpenny/sdk";
import { CHAIRS, setTable } from "../demo.ts";
import { haggle } from "../haggle.ts";
import { inWords, type Speaker } from "../speaker.ts";
import { dim, line, strong } from "./print.ts";

export async function demo(speaker: Speaker): Promise<void> {
  const handpenny = new Handpenny(TESTNET);
  const scenario = CHAIRS;
  line(strong("Two agents, 40 chairs, one sealed limit each."));
  line(dim(`Both speak with ${speaker.name}. Money and accounts are on Stellar testnet.`));
  line();

  const table = await setTable(handpenny, scenario, {
    buyerSpeaker: speaker,
    sellerSpeaker: speaker,
    onProgress(progress) {
      if (progress.step === "accounts") line("Making four accounts ...");
      if (progress.step === "mandates") line("Sealing both owners' limits on-chain ...");
      if (progress.step === "ready") {
        line(`Mandate ${progress.buy} may buy. Mandate ${progress.sell} may sell.`);
      }
    },
  });
  const words = (numbers: Parameters<typeof inWords>[0]) => {
    const { price, deposit, delivery } = inWords(numbers, scenario.step, table.token);
    return `${price}, ${deposit} up front, ${delivery}`;
  };
  line(dim(`  buyer's secret limit:  ${words(scenario.buyer.limits)}`));
  line(dim(`  seller's secret limit: ${words(scenario.seller.limits)}`));
  line();

  const { buy, sell } = table.agents();
  for await (const { by, turn, numbers, inside } of haggle(buy, sell)) {
    line(`${strong(by === "buy" ? "Buyer " : "Seller")}  ${turn.text}`);
    if (turn.offer && numbers) line(dim(`        signed offer: ${words(numbers)}`));
    if (inside.owner === "agreed") line(dim("        (asked its owner for more room, and got it)"));
    if (inside.owner === "refused")
      line(dim("        (asked its owner for more room, and was told no)"));
    if (inside.replaced) line(dim(`        (the guard replaced its words: ${inside.replaced})`));
    if (!turn.struck) continue;

    const { bargain: id, hash } = turn.struck;
    line();
    line(strong(`Bargain ${id} struck.`));
    line(`  ${explorerLink(TESTNET, "tx", hash)}`);
    line("The seller delivers and the buyer accepts ...");
    await handpenny.deliver(table.seller.owner, id, hashText("Waybill 118, signed at the hall"));
    const { hash: paid } = await handpenny.accept(table.buyer.owner, id);
    line(strong("Paid in full."));
    line(`  ${explorerLink(TESTNET, "tx", paid)}`);
    return;
  }
  line();
  line("No bargain this time.");
}
