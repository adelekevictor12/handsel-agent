import {
  Authority,
  decodeOffer,
  encodeOffer,
  explorerLink,
  Handsel,
  hashText,
  keypairSigner,
  sealLimits,
  TESTNET,
} from "@handsel/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const handsel = new Handsel(TESTNET);
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

// Two owners, each with an agent. Friendbot gives every account test XLM.
const people = Array.from({ length: 4 }, () => keypairSigner(Keypair.random()));
const [ada, adasAgent, ben, bensAgent] = people;
await Promise.all(people.map(({ address }) => handsel.fund(address)));

// What is for sale. Both owners have to open on exactly the same table.
const table = {
  brief: hashText("40 stacking chairs, delivered to Yaba, Lagos"),
  token: XLM,
  step: 1_000_000n, // prices move in steps of 0.1 XLM
  inspectSecs: 3600, // time to object after delivery
};
const clock = await handsel.clock();
const expiresAt = clock.now + 3600;

// Each owner seals a walk-away point. Only the seals go on-chain.
const buying = sealLimits("buy", { price: 1500, deposit: 40, days: 30 });
const selling = sealLimits("sell", { price: 1200, deposit: 20, days: 7 });
await handsel.approve(ada, XLM, 200_0000000n, { ...clock, expiresAt });
const buy = await handsel.open(ada, {
  side: "buy",
  agent: adasAgent.address,
  seals: buying.seals,
  table,
  expiresAt,
});
const sell = await handsel.open(ben, {
  side: "sell",
  agent: bensAgent.address,
  seals: selling.seals,
  table,
  expiresAt,
});

// Each owner lets their agent go part of the way.
const adasReach = Authority.grant(buying.secret, { price: 1350, deposit: 30, days: 21 });
const bensReach = Authority.grant(selling.secret, { price: 1300, deposit: 25, days: 14 });

// Ada's agent signs an offer. It is one line of text, so any channel can carry it.
const terms = { buy: buy.id, sell: sell.id, price: 1340, deposit: 30, days: 18 };
const line = encodeOffer(await handsel.offer(adasAgent, terms, adasReach, clock.ledger + 120));

// Ben's agent reads it, checks it against both mandates and takes it.
const offer = decodeOffer(line);
await handsel.check(offer);
const { id, hash } = await handsel.strike(bensAgent, offer, bensReach);
console.log(`Bargain ${id}: ${explorerLink(TESTNET, "tx", hash)}`);
