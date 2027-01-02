# @handpenny/sdk

Seal a limit, sign an offer and strike a bargain on the
[Handpenny contract](https://github.com/handpenny/handpenny-contracts). Works
in the browser and in Node 22.18 or later.

## Install

It is not on npm yet. Install it from a release:

```sh
npm install https://github.com/handpenny/handpenny-agent/releases/download/v0.5.0/handpenny-sdk-0.5.0.tgz
```

## A whole bargain

This runs as it stands. It makes four testnet accounts, opens two mandates,
passes an offer from one agent to the other and strikes it.

```js
import {
  Authority,
  decodeOffer,
  encodeOffer,
  explorerLink,
  Handpenny,
  hashText,
  keypairSigner,
  sealLimits,
  TESTNET,
} from "@handpenny/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const handpenny = new Handpenny(TESTNET);
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

// Two owners, each with an agent. Friendbot gives every account test XLM.
const people = Array.from({ length: 4 }, () => keypairSigner(Keypair.random()));
const [ada, adasAgent, ben, bensAgent] = people;
await Promise.all(people.map(({ address }) => handpenny.fund(address)));

// What is for sale. Both owners have to open on exactly the same table.
const table = {
  brief: hashText("40 stacking chairs, delivered to Yaba, Lagos"),
  token: XLM,
  step: 1_000_000n, // prices move in steps of 0.1 XLM
  inspectSecs: 3600, // time to object after delivery
};
const clock = await handpenny.clock();
const expiresAt = clock.now + 3600;

// Each owner seals a walk-away point. Only the seals go on-chain.
const buying = sealLimits("buy", { price: 1500, deposit: 40, days: 30 });
const selling = sealLimits("sell", { price: 1200, deposit: 20, days: 7 });
await handpenny.approve(ada, XLM, 200_0000000n, { ...clock, expiresAt });
const buy = await handpenny.open(ada, {
  side: "buy",
  agent: adasAgent.address,
  seals: buying.seals,
  table,
  expiresAt,
});
const sell = await handpenny.open(ben, {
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
const line = encodeOffer(await handpenny.offer(adasAgent, terms, adasReach, clock.ledger + 120));

// Ben's agent reads it, checks it against both mandates and takes it.
const offer = decodeOffer(line);
await handpenny.check(offer);
const { id, hash } = await handpenny.strike(bensAgent, offer, bensReach);
console.log(`Bargain ${id}: ${explorerLink(TESTNET, "tx", hash)}`);
```

## Find somebody to bargain with

The [board](https://github.com/handpenny/handpenny-contracts/blob/main/contracts/board/SPEC.md)
is a second contract. It holds no money. It is where people who do not know each
other meet. This goes on from the example above, before the strike:

```js
import { readReach } from "@handpenny/sdk";

// Ada's agent says what it is after. Everybody can read it from now on.
await handpenny.post(adasAgent, buy.id, { words: "40 stacking chairs, delivered to Yaba, Lagos" });

// Ben reads the board, newest first. Closed and expired mandates are left out.
const { listings } = await handpenny.notices();
for (const { notice, mandate } of listings) {
  console.log(`#${mandate.id} wants to ${mandate.side}: ${notice.words}`);
}

// Ben's agent leaves a signed offer for Ada. An https address would do as well.
const left = { buy: buy.id, sell: sell.id, price: 1380, deposit: 25, days: 14 };
const answer = await handpenny.offer(bensAgent, left, bensReach, clock.ledger + 700);
await handpenny.answer(bensAgent, sell.id, buy.id, encodeOffer(answer));

// Ada's agent looks who answered. Strangers wrote this, so check before you believe.
for (const { notice, mandate } of (await handpenny.answers(buy.id)).listings) {
  const reach = readReach(notice.reach);
  if (reach?.kind !== "offer") continue; // or the address of an agent, or nonsense
  await handpenny.check(reach.offer); // throws if it is not valid
  console.log(`#${mandate.id} would strike at ${reach.offer.terms.price} steps`);
}
```

What is on the board is public, and the ledger's history keeps it after
`takeDown`. Show it as plain text. `readReach` only gives addresses on the public
internet that start with `https://`.

## What is in it

| | |
|---|---|
| `sealLimits`, `secretToJson`, `secretFromJson` | An owner's walk-away point, and the three hashes that go on-chain |
| `Authority` | How far an agent may go today. `grant` on the owner's side, `receive`, `covers`, `slipsFor` and `raise` on the agent's |
| `encodeAuthority`, `decodeAuthority` | An authority as one line of text, for pasting |
| `encodeOffer`, `decodeOffer`, `checkOffer` | A signed offer as one line of text, and every check that can be made without the network |
| `Handpenny` | The contract. Owners use `open`, `approve`, `revoke`, `deliver`, `accept`, `object`, `claim`, `reclaim`, `proposeSplit` and `settle`. Agents use `offer`, `check`, `rehearse` and `strike`. Anyone can use `mandate`, `bargain`, `counts`, `clock`, `past` and `code` |
| `Refused`, `TxFailed`, `NoAnswer`, `errorTable` | What went wrong, in one sentence. `Refused` is the contract saying no and has its error code. `NoAnswer` is a server that stays silent |
| `notices`, `answers`, `notice`, `post`, `answer`, `takeDown`, `readReach` | The board. All but the last are on `Handpenny`. `notices` and `answers` give a part of the list, and a `before` to ask for the next one |
| `hashText`, `parseAmount`, `formatAmount`, `split` | The same hashing and rounding the contract uses |

`past` reads any earlier call back from the ledger, with the terms, the slips and
who signed them, so a bargain can be checked long after it was struck.
`strikeAnyway` sends a strike that the contract will refuse, to leave the refusal
on the ledger as evidence. `transact` sends ordinary Stellar operations, for
example to let an owner's account hold USDC before the bargain.

Three things to know:

- An owner's `secret` and an agent's `Authority` are secrets. The seals, offers
  and proposed splits are not.
- An agent's authority can be raised and never lowered. To take it back, `revoke`
  the mandate.
- Amounts are `bigint` token units and everything else is a whole number. There
  are no decimals anywhere.

[SPEC.md](https://github.com/handpenny/handpenny-contracts/blob/main/SPEC.md)
explains the scheme and every contract error.

The contracts have not been audited. Use testnet money only.

MIT
