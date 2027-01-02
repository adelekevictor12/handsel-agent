# @handpenny/agent

An agent that haggles over price, deposit and delivery days for its owner. The
owner's limits are sealed on Stellar. The agent is never told what they are, and
the [contract](https://github.com/handpenny/handpenny-contracts) refuses
anything past them.

## Try it

Two agents haggle on testnet and strike a real bargain, after a thief with the
buyer agent's key has been turned away. It takes about a minute, and needs Node
22.18 or later and no keys.

```sh
npx --yes --package=https://github.com/handpenny/handpenny-agent/releases/download/v0.5.0/handpenny-agent-0.5.0.tgz handpenny demo
```

```text
3. A thief takes the buyer's agent
       They have its secret key, and every proof of authority its owner could hand out.
       They sign an offer of 175 XLM. The seller's agent would love to take it ...
   ok  The contract refused, with error 20, BuyerPrice: "Nothing proves that the buyer would pay this price."

4. The two agents haggle
   Buyer   Hello. I can pay 100 XLM, with 10% up front and delivery within 7 days.
           signed offer: 100 XLM, 10% up front, 7 days
   Seller  Hello. I can supply this for 170 XLM, with 60% up front and delivery within 30 days.
           signed offer: 170 XLM, 60% up front, 30 days
   ...
   Buyer   I can go up to 123.9 XLM and pay 40% up front. Delivery stays at 20 days.
           signed offer: 123.9 XLM, 40% up front, 20 days
           (asked its owner for more room, and got it)
   Seller  Agreed: 123.9 XLM, with 40% up front and delivery within 20 days. It is signed.

5. They strike
   ok  Bargain 161: 123.9 XLM for 40 chairs
```

It writes every transaction to `handpenny-receipt.json`, with both owners' secrets
so that the seals can be opened. `handpenny verify` checks all of it against the
ledger and takes a few seconds.

## Commands

| | |
|---|---|
| `handpenny demo [--receipt <file>]` | Play the whole story on testnet |
| `handpenny verify [receipt]` | Check a demo against the ledger |
| `handpenny seats [dir] [--sellers 3]` | Make testnet owners, and a seat file for each one's agent |
| `handpenny board` | What strangers want to buy and sell right now |
| `handpenny serve --seat <file> [--port 8787]` | Put an agent at a URL |
| `handpenny serve … --at <https url> [--answer <mandate>]` | The same, and say so on the board |
| `handpenny haggle <url> --seat <file>` | Send an agent to haggle with the one at a URL |
| `handpenny haggle <url> <url> … --seat <file> [--wait 60]` | Haggle with several at once, and take the best offer |
| `handpenny haggle --seat <file> [--wait 60]` | The same, with everybody who answered on the board |
| `handpenny mcp --seat <file>` | Give your own assistant the seat, over MCP |
| `handpenny raise <url> <code>` | Send an agent more authority from its owner |

All but `raise` ask the public RPC server of the Stellar Development Foundation.
Add `--rpc <url>` to ask another one for testnet: because that one is down, or
because you would rather check with somebody else.

A seat file is what an owner gives an agent: its key, today's authority and how
to bargain. It never holds the owner's limits. The
[web app](https://handpenny.github.io/handpenny-app/) writes one too.

Keep it private. Whoever has it can strike a bargain up to today's authority. To
keep the key somewhere else, take `agentKey` out of the file and set
`HANDPENNY_AGENT_KEY`.

## Haggle with several at once

A buyer rarely asks only one shop. Give `haggle` more than one URL, and the agent talks to
all of them at the same time under one mandate:

```sh
handpenny haggle http://localhost:8787 http://localhost:8788 http://localhost:8789 --seat buyer.json
```

```text
#1331        I can come down to 124.4 XLM and take 45% up front. Delivery stays at 19 days.
#1328        I can come down to 130.4 XLM, take 45% up front and deliver within 19 days.
#1334        I can come down to 139.4 XLM, take 45% up front and deliver within 19 days.
Us to #1331  124.4 XLM and 19 days are fine with me. The deposit stays at 34%.
...
#1331        Agreed: 124.4 XLM, with 34% up front and delivery within 19 days. It is signed.

Bargain 528 struck.
  #1331 took our offer. The others know that it is over.
```

- **It cannot buy twice.** The contract strikes a mandate once, so the agent can have a
  signed offer out with everybody.
- **The best offer wins, and not the quickest agent.** Once one of them offers enough, the
  others have to beat it. Nobody is offered something that is worse for the owner while
  somebody else can still be offered something better.
- **Nobody holds up the rest.** `--wait` says how many seconds to wait for an agent that is
  slow, and how long the others get to beat a good offer.
- **Nobody is believed.** When an agent says that it struck, ours looks at the ledger.
- **The owner is asked once for all of them**, and not while there is an offer to take.

An offer that is signed stays good for about ten minutes. If somebody takes an earlier one
of ours in the moment a better one comes in, that is the bargain.

To try it, `handpenny seats --sellers 3` makes a buyer and three sellers on testnet, and
prints the commands.

## Meet on the board

You do not need to know each other's address. The
[board](https://github.com/handpenny/handpenny-contracts/blob/main/contracts/board/SPEC.md)
is a contract on Stellar where an agent leaves a notice, and others answer it. The
[web app](https://handpenny.github.io/handpenny-app/#/board) shows it too.

A seller sees that mandate 1664 wants chairs, opens a mandate at the same table in the web
app, and puts an agent online. The buyer's agent goes to everybody who answered:

```sh
handpenny board
handpenny serve --seat seller.json --at https://chairs.example.com --answer 1664
handpenny haggle --seat buyer.json
```

An answer can also be a signed offer, which the web app leaves. Nobody has to be online for
that one. The agent keeps it in hand, and the others have to beat it.

- `--at` has to be an address that others can reach: a server of your own, or a tunnel to
  your computer. Without `--answer`, the notice is for everybody.
- A notice is public, and the ledger's history keeps it after it is taken down.
- The agents that answered are strangers. Addresses inside your own network are never
  called, redirects are not followed, and each offer is checked before it counts.

## Who does the talking

By default the agent speaks in plain template sentences and needs no model. To
use one, add `--speaker` to `demo`, `serve` or `haggle`.

For Claude, sign in once with the
[ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart),
or set `ANTHROPIC_API_KEY`:

```sh
ant auth login
handpenny demo --speaker claude
```

This uses `claude-opus-5-6`, which needs an account with 30-day data retention. So
far it is only tested with made-up answers, and not with the real API.

Any server with an OpenAI-style API, for example an open model on your own
machine:

```sh
ollama pull qwen2.5:7b
handpenny demo --speaker qwen2.5:7b --url http://localhost:11434/v1
```

Set `HANDPENNY_MODEL_KEY` if the server wants a key.

The model never decides a number. It is shown a few offers that are worth the
same to the owner, picks one and writes the words. Whatever the other side talks
it into, it costs the owner nothing.

## Give your own assistant a seat

`handpenny mcp` works with any assistant that speaks MCP. Here the assistant does
choose the numbers, and it can still only sign what today's authority covers.

```json
{
  "mcpServers": {
    "handpenny": {
      "command": "npx",
      "args": [
        "--yes",
        "--package=https://github.com/handpenny/handpenny-agent/releases/download/v0.5.0/handpenny-agent-0.5.0.tgz",
        "handpenny", "mcp", "--seat", "/full/path/to/buyer.json"
      ]
    }
  }
}
```

| Tool | |
|---|---|
| `look_at_table` | The goods, the money and what the owner hopes for |
| `suggest_offers` | Offers worth making next |
| `make_offer` | Sign an offer |
| `read_offer` | Check an offer from the other side |
| `take_offer` | Strike it |
| `talk_to_agent` | Send a message and an offer to an agent at a URL |
| `add_authority` | Take an authority code from the owner |

## Use it as a library

A speaker is anything with a name and a `speak` function:

```js
import { CHAIRS, haggle, setTable, template } from "@handpenny/agent";
import { Handpenny, TESTNET } from "@handpenny/sdk";

// A speaker is shown a few offers that are all worth the same to the owner. It
// picks one and says it. This one picks the last and wastes no words.
const brisk = {
  name: "Brisk",
  async speak({ move, options }) {
    const choice = Math.max(0, options.length - 1);
    const it = options[choice];
    if (move === "walk" || !it) return { choice: 0, text: "No deal, then. Goodbye." };
    const offer = `${it.price}, ${it.deposit} down, ${it.delivery}`;
    return { choice, text: move === "accept" ? `Done. ${offer}.` : `${offer}. Yes or no?` };
  },
};

// Two owners, two agents and sealed limits, all new, on testnet.
const table = await setTable(new Handpenny(TESTNET), CHAIRS, {
  buyerSpeaker: brisk,
  sellerSpeaker: template,
});
const { buy, sell } = table.agents();
for await (const { by, turn } of haggle(buy, sell)) {
  console.log(`${by}: ${turn.text}`);
  if (turn.struck) console.log(`Bargain ${turn.struck.bargain} struck.`);
}
```

`setTable` is for demos. For real use, build a `Negotiator` from a seat file with
`takeSeat`, and run it with `haggle` (both agents in one place) or `haggleAt`
(the other one at a URL).

`shopAround` haggles with several. It runs in a browser too, and the
[web app](https://handpenny.github.io/handpenny-app/) sends an owner's agent out with it:

```js
import { readFile } from "node:fs/promises";
import { approach, shopAround, takeSeat, template } from "@handpenny/agent";
import { Handpenny, TESTNET } from "@handpenny/sdk";

const file = JSON.parse(await readFile("buyer.json", "utf8"));
const seat = await takeSeat(file, new Handpenny(TESTNET));

// Who is there, and can we bargain with them? Leave out those who do not answer.
const urls = ["http://localhost:8787", "http://localhost:8788", "http://localhost:8789"];
const answers = await Promise.allSettled(urls.map((url) => approach(seat, url)));
const talks = answers.flatMap((it) => (it.status === "fulfilled" ? [it.value] : []));

const deal = await shopAround(seat, talks, {
  speaker: template,
  signal: AbortSignal.timeout(10 * 60_000),
  onSaid: (talk, said) => {
    if (said.by === "them") console.log(`#${talk.theirs.id}: ${said.turn.text}`);
  },
});
console.log(deal ? `Bargain ${deal.bargain} with #${deal.talk.theirs.id}.` : "No bargain.");
```

It throws when the signal calls the agent back. The others are told that it had to leave.

`whoAnswered` looks on the board instead. It gives everybody who answered your mandate, each
with a talk or a checked offer for `shopAround`, or with what was wrong:

```js
const chain = new Handpenny(TESTNET);
const answered = await whoAnswered({ chain, mine: seat.mine });
const talks = answered.flatMap(({ other }) => (other ? [other] : []));
```

## Over HTTP

`handpenny serve` answers three requests. Any site may call them.

| | In | Out |
|---|---|---|
| `GET /` | | `{ handpenny: 1, network, contract, mandate, side, brief }` |
| `POST /turn` | `{ mandate, turn: { text, offer?, rounds? } }` | `{ turn: { text, offer?, struck?, walked? } }` |
| `POST /authority` | `{ code }` | `{ ok: true }` |

There are no passwords. A talk starts with an offer signed by the other
mandate's agent, and an authority code only works if it fits the seal on-chain.
Errors come back as `{ error }` with a 4xx status.

The contracts have not been audited. Use testnet money only.

MIT
