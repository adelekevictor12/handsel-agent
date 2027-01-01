/** Where the contract lives. */
import { Networks } from "@stellar/stellar-sdk";

export interface Network {
  name: string;
  passphrase: string;
  rpcUrl: string;
  /** The Handpenny contract on this network. */
  contract: string;
  /** Block explorer, without a trailing slash. */
  explorer: string;
}

/** From `deployments/testnet.json` in handpenny-contracts. Not audited. Test money only. */
export const TESTNET: Network = {
  name: "testnet",
  passphrase: Networks.TESTNET,
  rpcUrl: "https://soroban-testnet.stellar.org",
  contract: "CCSCUVQEPUNKKOGD7CQ4FZY7WLVAZZBL7CDADJMDEHTH4DPRPIQ2WG3Y",
  explorer: "https://stellar.expert/explorer/testnet",
};

/** A page about a transaction, contract or account on the block explorer. */
export function explorerLink(
  network: Network,
  kind: "tx" | "contract" | "account",
  id: string,
): string {
  return `${network.explorer}/${kind}/${id}`;
}
