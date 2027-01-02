/** What agents send each other over HTTP, and the caller's end of the line. */
import type { Mandate } from "@handpenny/sdk";
import { z } from "zod";
import type { Negotiator, Step, Turn } from "./negotiator.ts";
import { findPartner, type OpenSeat } from "./seat.ts";

/** A turn from a stranger. Anything that is not in this shape is dropped. */
export const turnSchema: z.ZodType<Turn> = z.object({
  text: z.string().max(4000),
  offer: z.string().max(4000).optional(),
  rounds: z.number().int().optional(),
  struck: z.object({ bargain: z.number().int(), hash: z.string().max(100) }).optional(),
  walked: z.literal(true).optional(),
}) as z.ZodType<Turn>;

const greeting = z.object({
  handpenny: z.literal(1),
  contract: z.string(),
  mandate: z.number().int().positive(),
  side: z.enum(["buy", "sell"]),
  brief: z.string().optional(),
});
const reply = z.object({ turn: turnSchema });

/** How long to wait for an answer. Striking a bargain takes a few ledgers. */
const PATIENCE_MS = 120_000;

async function ask<T>(
  url: string,
  schema: z.ZodType<T>,
  payload?: object,
  stop?: AbortSignal,
): Promise<T> {
  const post = payload && {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  };
  const patience = AbortSignal.timeout(PATIENCE_MS);
  const signal = stop ? AbortSignal.any([stop, patience]) : patience;
  // A stranger's address must not be able to send us on to a place in our own network.
  const redirect = "manual";
  const response = await fetch(url, { ...post, signal, redirect }).catch((error: unknown) => {
    if (stop?.aborted) throw error;
    throw new Error(
      patience.aborted ? `${url} took too long to answer` : `nobody answers at ${url}`,
    );
  });
  // Browsers hide where it goes, and give a status of 0.
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error(`${url} sends us on to another address. Use that one`);
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const { error } = (body ?? {}) as { error?: unknown };
    throw new Error(`${url} said: ${typeof error === "string" ? error : response.status}`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(`${url} did not answer like a Handpenny agent`);
  return parsed.data;
}

const at = (url: string, path: string) => `${url.replace(/\/+$/, "")}/${path}`;

/** Ask the agent at a URL who it speaks for. */
export const greet = (url: string) => ask(at(url, ""), greeting);

/** Say one thing to the agent at a URL. `mandate` is our own. */
export const say = async (
  url: string,
  mandate: number,
  turn: Turn,
  stop?: AbortSignal,
): Promise<Turn> => (await ask(at(url, "turn"), reply, { mandate, turn }, stop)).turn;

/** A talk with the agent at a URL, for `shopAround`. `mandate` is our own. */
export const talkAt = (url: string, theirs: Mandate, mandate: number) => ({
  url,
  theirs,
  say: (turn: Turn, stop?: AbortSignal) => say(url, mandate, turn, stop),
});

/** Ask who is at a URL, and whether we can bargain with them at all. Says why not. */
export async function approach(seat: Pick<OpenSeat, "chain" | "mine">, url: string) {
  const { contract, mandate } = await greet(url);
  if (contract !== seat.chain.network.contract) {
    throw new Error(`${url} uses another contract or network`);
  }
  return talkAt(url, await findPartner(seat, mandate), seat.mine.id);
}

/** Give the agent at a URL more room. Only its owner can make a code that works. */
export const sendAuthority = async (url: string, code: string): Promise<void> => {
  await ask(at(url, "authority"), z.object({ ok: z.literal(true) }), { code });
};

/** Haggle with the agent at a URL. Yields our steps, with what we were thinking, and their turns. */
export async function* haggleAt(
  url: string,
  negotiator: Negotiator,
  mandate: number,
): AsyncGenerator<{ by: "us"; step: Step } | { by: "them"; turn: Turn }> {
  let heard: Turn | undefined;
  for (;;) {
    const step = await negotiator.next(heard);
    yield { by: "us", step };
    heard = await say(url, mandate, step.turn);
    if (negotiator.over) return;
    yield { by: "them", turn: heard };
    if (heard.struck || heard.walked) return negotiator.close();
  }
}
