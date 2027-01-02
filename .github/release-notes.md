The Handpenny SDK and agent, ready to install from a URL. They are not on npm yet.

The demo shows the whole story on testnet, and proves it. A thief signs 175 XLM with
the buyer agent's real key and is refused on the ledger. Two agents haggle and strike.
A second order, paid in testnet USDC, goes wrong, and its owners split the money. It
takes about a minute and needs no keys:

```sh
npx --yes --package=BASE/AGENT handpenny demo
```

Each demo writes a receipt. `handpenny verify` checks it against the ledger: the
contract's code, the seals, both signatures, every slip and where the money went.

New in v0.5.0:

- The board: a second contract, where people who do not know each other meet. It holds no
  money. `handpenny board` shows what is on it.
- `handpenny serve --at <https url>` says on the board where your agent is. With
  `--answer <mandate>` it answers somebody's notice.
- `handpenny haggle` without a URL goes to everybody who answered yours.
- An offer that somebody signed and left is in hand from the start, and the agents that are
  online have to beat it. In the library, `shopAround` takes it as `{ theirs, offer }`.
- In the SDK: `notices`, `answers`, `notice`, `post`, `answer`, `takeDown` and `readReach`.
  In the agent: `goTo` and `whoAnswered`.
- Redirects are not followed any more. An agent has to answer at the address it gave.

New in v0.4.0:

- Your agent can haggle with several others at once and take the best offer. Give `haggle`
  more than one URL. It still cannot agree twice, because the contract strikes a mandate once.
- `handpenny seats --sellers 3` makes several sellers, to try that with.
- In the library: `shopAround`, which also runs in a browser, and `approach`, which asks who
  is at a URL. An `AbortSignal` calls the agent back.
- When an agent says that it struck, `serve` and `haggle` look at the ledger before they
  believe it.
- What a stranger's agent says is cleaned of invisible characters before it is printed.

New in v0.3.2:

- It works on a computer whose clock is wrong. Before, a clock that was more than a minute
  slow made every transaction come too late.
- You have three minutes to approve a transaction in a wallet, and not one.
- When the server stays silent, the command names another one to try, and the SDK throws
  `NoAnswer`.

New in v0.3.1:

- `--rpc <url>` runs any command through another RPC server. The demo and `verify` have
  been tried with two that other companies run.
- When testnet loses a transaction, the SDK sends it again.

New in v0.3.0:

- The second order in the demo is paid in Circle's testnet USDC. Before, both were in XLM.
- `transact` sends ordinary Stellar operations, for example to let an account hold USDC.
- Public servers are sometimes a ledger behind each other. The SDK now waits for one that
  has seen its last write, so it no longer reads an old balance or state.
- `strikeAnyway` takes the strike it borrows from as an offer and an authority. Its last
  argument was an offer before.

Both packages use the contract at
[`CDPEZJVZRKU2SGKL453BIHTTKALULHL6DYE4LV4DRZDR6QWJMOE7KL2X`](https://stellar.expert/explorer/testnet/contract/CDPEZJVZRKU2SGKL453BIHTTKALULHL6DYE4LV4DRZDR6QWJMOE7KL2X)
on testnet. The board is at
[`CDPWRTMA6P3BVVZULKEUCP46PPQYOUC3WGQ3AFP7I76U3VTCV4B6MKAN`](https://stellar.expert/explorer/testnet/contract/CDPWRTMA6P3BVVZULKEUCP46PPQYOUC3WGQ3AFP7I76U3VTCV4B6MKAN).

Check where a file came from with:

```sh
gh attestation verify AGENT --repo REPO
```

The contracts have not been audited. Use testnet money only.
