/** Two sellers answer a buyer on the board on testnet: one with an agent, one with an offer. */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Authority, encodeOffer, Handpenny, TESTNET } from "@handpenny/sdk";
import { afterAll, expect, it, vi } from "vitest";
import { whoAnswered } from "../src/board.ts";
import { addSellers, CHAIRS, type Owner, setTable } from "../src/demo.ts";
import { seatFile, takeSeat } from "../src/seat.ts";
import { haggleServer } from "../src/server.ts";
import { shopAround } from "../src/shop.ts";
import { template } from "../src/speaker.ts";

const NAME = "https://seller.handpenny.example";
let server: Server | undefined;
afterAll(() => {
  vi.restoreAllMocks();
  server?.close();
});

it("sends the buyer's agent to both, and takes the better one", async () => {
  const handpenny = new Handpenny(TESTNET);
  const { buyer, seller } = await setTable(handpenny, CHAIRS, {
    buyerSpeaker: template,
    sellerSpeaker: template,
  });
  const cheap = { ...CHAIRS.seller, limits: { price: 1100, deposit: 10, days: 5 } };
  const [away] = (await addSellers(handpenny, seller.mandate, [cheap])) as [Owner];

  const all = ({ secret }: Owner) => Authority.grant(secret, secret.limits);
  const sit = (who: Owner, { plan }: typeof cheap) => {
    const { mandate, agentKey } = who;
    const file = { mandate, agentKey, authority: all(who), plan, brief: CHAIRS.brief };
    return takeSeat(seatFile(file), handpenny);
  };

  server = haggleServer({ seat: await sit(seller, CHAIRS.seller), speaker: template });
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The board only takes names on the public internet, so this stands in for one.
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const text = input instanceof Request ? input.url : String(input);
    return text.startsWith(NAME) ? real(here + text.slice(NAME.length), init) : real(input, init);
  });

  const { ledger } = await handpenny.clock();
  const numbers = { price: 1110, deposit: 15, days: 10 };
  const terms = { buy: buyer.mandate.id, sell: away.mandate.id, ...numbers };
  const offer = await handpenny.offer(away.agent, terms, all(away), ledger + 500);
  const { id: to } = buyer.mandate;
  await Promise.all([
    handpenny.answer(seller.agent, seller.mandate.id, to, NAME),
    handpenny.answer(away.agent, away.mandate.id, to, encodeOffer(offer)),
  ]);

  const seat = await sit(buyer, CHAIRS.buyer);
  const answers = await whoAnswered({ chain: handpenny, mine: seat.mine });
  expect(answers.map(({ problem }) => problem)).toEqual([undefined, undefined]);
  const others = answers.flatMap(({ other }) => other ?? []);
  const deal = await shopAround(seat, others, { speaker: template });
  // The one who is there would have to go below 120 XLM, and its owner never would.
  expect(deal?.talk.theirs.id).toBe(away.mandate.id);
  expect(await handpenny.bargain(deal?.bargain ?? 0)).toMatchObject({ terms });
});
