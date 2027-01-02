/** `handpenny seats`: a buyer and some sellers on testnet, and a seat file for each one's agent. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Handpenny } from "@handpenny/sdk";
import { addSellers, CHAIRS, type Owner, type Party, setTable } from "../demo.ts";
import { inStages } from "../owner.ts";
import { seatFile } from "../seat.ts";
import { template } from "../speaker.ts";
import { dim, line, strong } from "./print.ts";

/** Started with `npm run handpenny`, where the command itself is not installed. */
const IN_REPO = process.env.npm_lifecycle_event === "handpenny";
const ME = IN_REPO ? "npm run handpenny --" : "handpenny";
/** An assistant reads everything that is printed, so npm must not say anything of its own. */
const ME_ALONE = IN_REPO ? "npm run --silent handpenny --" : "handpenny";

/** How much more or less than the first one the other sellers want, in price steps. */
const OTHERS = [-60, 90, -110, 40];

/** The same seller with other prices. */
function repriced({ limits, plan }: Party, by: number): Party {
  const { hope } = plan;
  return {
    limits: { ...limits, price: limits.price + by },
    plan: { ...plan, hope: { ...hope, price: hope.price + by } },
  };
}

export async function seats(handpenny: Handpenny, dir: string, sellers: number): Promise<void> {
  line(`Making ${sellers + 1} owners and their agents on testnet ...`);
  const table = await setTable(handpenny, CHAIRS, {
    buyerSpeaker: template,
    sellerSpeaker: template,
  });
  await mkdir(dir, { recursive: true });
  const write = async ({ secret, mandate, agentKey }: Owner, { plan }: Party, name: string) => {
    // Most of the way to the limit, so the two can agree without asking for more.
    const { first } = inStages(secret, plan.hope, [0.8]);
    const file = seatFile({ mandate, agentKey, authority: first, plan, brief: CHAIRS.brief });
    const path = join(dir, `${name}.json`);
    await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    line(`  ${path}  ${dim(`mandate ${mandate.id}`)}`);
    return path;
  };
  const parties = OTHERS.slice(0, sellers - 1).map((by) => repriced(CHAIRS.seller, by));
  const others = await addSellers(handpenny, table.seller.mandate, parties);
  const buyer = await write(table.buyer, CHAIRS.buyer, "buyer");
  const files = [await write(table.seller, CHAIRS.seller, "seller")];
  for (const [i, party] of parties.entries()) {
    const owner = others[i];
    if (owner) files.push(await write(owner, party, `seller-${i + 2}`));
  }
  line();
  const each = sellers > 1 ? "each seller's agent at a URL, in a terminal of its own" : undefined;
  line(strong(`Put ${each ?? "the seller's agent at a URL, and send the buyer's agent to it"}:`));
  const ports = files.map((_, i) => 8787 + i);
  for (const [i, file] of files.entries()) {
    line(`  ${ME} serve --seat ${file}${i > 0 ? ` --port ${ports[i]}` : ""}`);
  }
  if (sellers > 1) {
    line();
    line(strong("Send the buyer's agent to all of them. It takes the best offer:"));
  }
  const urls = ports.map((port) => `http://localhost:${port}`).join(" ");
  line(`  ${ME} haggle ${urls} --seat ${buyer}`);
  line();
  line(strong("Or give your own assistant the buyer's seat:"));
  line(`  ${ME_ALONE} mcp --seat ${buyer}`);
}
