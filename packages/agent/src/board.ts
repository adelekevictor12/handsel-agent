/** Goes to the people who answered our mandate on the board. */
import {
  checkOffer,
  type Handpenny,
  type Listing,
  readReach,
  TESTNET,
  type TokenInfo,
} from "@handpenny/sdk";
import { TESTNET_USDC, TESTNET_XLM } from "./demo.ts";
import { findPartner, type OpenSeat } from "./seat.ts";
import type { Other } from "./shop.ts";
import { approach } from "./wire.ts";

const KNOWN = new Set([TESTNET_XLM, TESTNET_USDC.contractId(TESTNET.passphrase)]);

/** Whether this is the real XLM, or the USDC of Circle. Anybody can give a token their names. */
export const isKnown = ({ address }: Pick<TokenInfo, "address">): boolean => KNOWN.has(address);

export type OnBoard = Pick<OpenSeat, "mine"> & {
  chain: OpenSeat["chain"] & Pick<Handpenny, "answers">;
};

/**
 * What `shopAround` needs to bargain with somebody who answered on the board: their offer,
 * if it is valid, or a talk with their agent, if it is there. Throws, and says what is
 * wrong. Nobody has to have answered in good faith.
 */
export async function goTo(seat: Pick<OpenSeat, "chain" | "mine">, listing: Listing) {
  const { chain, mine } = seat;
  const { id } = listing.mandate;
  const reach = readReach(listing.notice.reach);
  if (!reach) throw new Error(`mandate ${id} left neither an offer nor an address we can call`);
  if (reach.kind === "agent") {
    const talk = await approach(seat, reach.url);
    if (talk.theirs.id !== id) {
      throw new Error(`the agent at ${reach.url} speaks for mandate ${talk.theirs.id}, not ${id}`);
    }
    return talk;
  }
  const { offer } = reach;
  if (offer.by === mine.side) throw new Error(`the offer of mandate ${id} is from our own side`);
  const [theirs, clock] = await Promise.all([findPartner(seat, id), chain.clock()]);
  const [buy, sell] = mine.side === "buy" ? [mine, theirs] : [theirs, mine];
  const { contract, passphrase } = chain.network;
  checkOffer(offer, { contract, passphrase, buy, sell, ...clock });
  return { theirs, offer };
}

/** Somebody who answered, and how it goes on with them, or why it does not. */
export interface Answer {
  listing: Listing;
  other?: Other;
  problem?: Error;
}

/** Everybody who answered our mandate on the board, newest first. */
export async function whoAnswered(seat: OnBoard): Promise<Answer[]> {
  const { listings } = await seat.chain.answers(seat.mine.id);
  return Promise.all(
    listings.map(async (listing): Promise<Answer> => {
      try {
        return { listing, other: await goTo(seat, listing) };
      } catch (error) {
        return { listing, problem: error instanceof Error ? error : new Error(String(error)) };
      }
    }),
  );
}
