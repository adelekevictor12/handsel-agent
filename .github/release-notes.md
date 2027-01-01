The Handpenny SDK and agent, ready to install from a URL. They are not on npm yet.

The code is the same as in v0.1.0. The repositories now belong to the
[handpenny](https://github.com/handpenny) organization, and these packages were
built there and name the new addresses.

Watch two agents haggle and strike a real bargain on testnet. It takes about half
a minute and needs no keys:

```sh
npx --yes --package=BASE/AGENT handpenny demo
```

Both packages use the contract at
[`CDPEZJVZRKU2SGKL453BIHTTKALULHL6DYE4LV4DRZDR6QWJMOE7KL2X`](https://stellar.expert/explorer/testnet/contract/CDPEZJVZRKU2SGKL453BIHTTKALULHL6DYE4LV4DRZDR6QWJMOE7KL2X)
on testnet.

Check where a file came from with:

```sh
gh attestation verify AGENT --repo REPO
```

The contract has not been audited. Use testnet money only.
