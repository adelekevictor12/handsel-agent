/**
 * The board: where owners who want to bargain find each other. What is on it was
 * written by strangers, so this file is also where we decide what to believe.
 * The contract is described in contracts/board/SPEC.md in handpenny-contracts.
 */
import { xdr } from "@stellar/stellar-sdk";
import { Spec } from "@stellar/stellar-sdk/contract";
import { BOARD_SPEC_ENTRIES } from "./board.generated.ts";
import type { Mandate } from "./contract.ts";
import { decodeOffer, type Offer } from "./offer.ts";
import { sameBytes } from "./seal.ts";
import { hashText } from "./text.ts";

/** What the agent of one mandate put on the board. */
export interface Notice {
  mandate: number;
  /** The mandate it answers. Left out if it is for everybody. */
  answers?: number | undefined;
  /** What the mandate is about. Empty in an answer, because the other side knows. */
  words: string;
  /** How to go on, in the writer's own words. Use `readReach` to make sense of it. */
  reach: string;
  /** Where it is on its list. Counts up from 1. */
  place: number;
  /** Unix seconds. When it was last changed. */
  postedAt: number;
}

/** A notice, and the mandate behind it. */
export interface Listing {
  notice: Notice;
  mandate: Mandate;
}

/** A part of a list, newest first. */
export interface Listings {
  listings: Listing[];
  /** Ask for the ones before this place to see more. Left out if there are none. */
  before?: number;
}

/** Most bytes of a description, and of an address or an offer. */
export const MAX_TEXT = 1_000;

/** Two ways to go on: haggle with an agent, or take an offer that it signed. */
export type Reach = { kind: "agent"; url: string } | { kind: "offer"; offer: Offer };

/**
 * Make sense of what somebody wrote on the board. Gives nothing for anything that
 * is neither an offer nor the address of an agent on the public internet. The offer
 * has not been checked yet. See `Handpenny.check`.
 */
export function readReach(text: string): Reach | undefined {
  if (/^https:/i.test(text)) {
    const url = publicAddress(text);
    return url === undefined ? undefined : { kind: "agent", url };
  }
  try {
    return { kind: "offer", offer: decodeOffer(text) };
  } catch {
    return undefined;
  }
}

/** Names that only mean something inside somebody's own network. */
const INSIDE = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/;

/**
 * An https address by name, without anything we do not need. Nothing for addresses
 * inside a network: a stranger must not be able to send us to our own router.
 */
function publicAddress(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  const { protocol, hostname, username, password, origin, pathname } = url;
  const name = hostname.replace(/\.$/, "");
  const number = /^[\d.]+$/.test(name) || name.startsWith("[");
  if (protocol !== "https:" || username || password) return undefined;
  if (number || !name.includes(".") || INSIDE.test(name)) return undefined;
  return `${origin}${pathname}`.replace(/\/+$/, "");
}

/** Whether this is still worth showing. Anybody can post, and notices outlive their mandates. */
export function isLive({ notice, mandate }: Listing, now: number): boolean {
  if (mandate.state.kind !== "open" || mandate.expiresAt <= now) return false;
  // The contract checks the bytes. We also need words that hash the same for whoever
  // types or pastes them, or nobody could sit down at the same table.
  return notice.answers !== undefined || sameBytes(hashText(notice.words), mandate.table.brief);
}

// ---- ledger values ----

const spec = new Spec(BOARD_SPEC_ENTRIES);
const NOTICE = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Notice" }));

interface RawNotice {
  mandate: number;
  answers?: number | null;
  words: string | Uint8Array;
  reach: string | Uint8Array;
  place: number;
  posted_at: bigint;
}

const text = (value: string | Uint8Array) =>
  typeof value === "string" ? value : new TextDecoder().decode(value);

export function readNotice(value: xdr.ScVal): Notice {
  const raw = spec.scValToNative<RawNotice>(value, NOTICE);
  return {
    mandate: raw.mandate,
    answers: raw.answers ?? undefined,
    words: text(raw.words),
    reach: text(raw.reach),
    place: raw.place,
    postedAt: Number(raw.posted_at),
  };
}

/** Arguments for each of the board's functions. */
export const boardArgs = {
  post: (id: number, words: string, reach: string) =>
    spec.funcArgsToScVals("post", { id, words, reach }),
  answer: (id: number, to: number, reach: string) =>
    spec.funcArgsToScVals("answer", { id, to, reach }),
};

/** The board's storage keys. They are a part of its interface. */
export const boardKey = (kind: "Place" | "Answer" | "Notice", ...numbers: number[]) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), ...numbers.map((n) => xdr.ScVal.scvU32(n))]);

/** Names of the functions on the board, for a sanity check in tests. */
export const boardFunctions = (): string[] => spec.funcs().map((f) => f.name.toString());

/** Names and codes of the board's errors, as compiled. */
export const boardErrors = (): { code: number; name: string }[] =>
  spec.errorCases().map((c) => ({ code: c.value, name: c.name.toString() }));
