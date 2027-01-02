/** One buyer and three sellers on testnet, each seller's agent at a URL of its own. */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Handpenny, TESTNET } from "@handpenny/sdk";
import { afterAll, expect, it } from "vitest";
import { addSellers, CHAIRS, type Owner, type Party, setTable } from "../src/demo.ts";
import { inStages } from "../src/owner.ts";
import { seatFile, takeSeat } from "../src/seat.ts";
import { haggleServer } from "../src/server.ts";
import { shopAround } from "../src/shop.ts";
import { template } from "../src/speaker.ts";
import { talkAt } from "../src/wire.ts";

const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) server.close();
});

it("strikes one bargain among three sellers, and not with the dearest", async () => {
  const handpenny = new Handpenny(TESTNET);
  const table = await setTable(handpenny, CHAIRS, {
    buyerSpeaker: template,
    sellerSpeaker: template,
  });
  const { limits, plan } = CHAIRS.seller;
  const parties = [90, -60].map(
    (by): Party => ({
      limits: { ...limits, price: limits.price + by },
      plan: { ...plan, hope: { ...plan.hope, price: plan.hope.price + by } },
    }),
  );
  const more = await addSellers(handpenny, table.seller.mandate, parties);

  const sit = ({ secret, mandate, agentKey }: Owner, { plan }: Party) => {
    const authority = inStages(secret, plan.hope, [0.8]).first;
    const file = seatFile({ mandate, agentKey, authority, plan, brief: CHAIRS.brief });
    return takeSeat(file, handpenny);
  };
  const stall = async (owner: Owner, party: Party) => {
    const server = haggleServer({ seat: await sit(owner, party), speaker: template });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    return talkAt(`http://127.0.0.1:${port}`, owner.mandate, table.buyer.mandate.id);
  };
  const talks = await Promise.all([
    stall(table.seller, CHAIRS.seller),
    ...parties.map((party, i) => stall(more[i] as Owner, party)),
  ]);

  const deal = await shopAround(await sit(table.buyer, CHAIRS.buyer), talks, { speaker: template });
  expect(deal).toBeDefined();
  expect(deal?.talk).not.toBe(talks[1]);

  const ids = [table.buyer.mandate.id, ...talks.map(({ theirs }) => theirs.id)];
  const states = (await handpenny.mandates(ids)).map((mandate) => mandate?.state);
  const struck = { kind: "struck", bargain: deal?.bargain };
  expect(states.filter((state) => state?.kind === "struck")).toEqual([struck, struck]);
  expect(states[0]).toEqual(struck);
});
