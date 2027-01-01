The Handpenny SDK and agent, ready to install from a URL. They are not on npm yet.

Watch two agents haggle and strike a real bargain on testnet. It takes about half
a minute and needs no keys:

```sh
npx --yes --package=BASE/AGENT handpenny demo
```

Both packages use the contract at
[`CCSCUVQEPUNKKOGD7CQ4FZY7WLVAZZBL7CDADJMDEHTH4DPRPIQ2WG3Y`](https://stellar.expert/explorer/testnet/contract/CCSCUVQEPUNKKOGD7CQ4FZY7WLVAZZBL7CDADJMDEHTH4DPRPIQ2WG3Y)
on testnet.

Check where a file came from with:

```sh
gh attestation verify AGENT --repo REPO
```

The contract has not been audited. Use testnet money only.
