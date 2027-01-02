/**
 * One agent that haggles with several others at the same time and takes the best offer.
 *
 * All the talks are about one mandate, and the contract strikes a mandate once. So the
 * agent can have a signed offer out with everybody and still never agrees twice.
 *
 * Two rules make the best offer win, and not the quickest agent:
 * - Their first offer that is good enough is kept in hand, and the others have to beat it.
 * - Ours go out in order. Nobody is offered something that is worse for our owner while
 *   somebody else can still be offered something better.
 */
import { type Authority, type Mandate, type Numbers, type Offer, readOffer } from "@handpenny/sdk";
import { ELSEWHERE, Negotiator, type Step, type Turn } from "./negotiator.ts";
import type { Request } from "./owner.ts";
import { fate, type OpenSeat } from "./seat.ts";
import type { Speaker } from "./speaker.ts";
import { within, worth } from "./strategy.ts";

/** Another agent, and how to reach it. */
export interface Talk {
  /** The mandate it speaks for. `findPartner` checks that one against ours. */
  theirs: Mandate;
  say(turn: Turn, signal: AbortSignal): Promise<Turn>;
}

/** A bargain, read from the chain. */
export interface Deal<T extends Talk = Talk> {
  bargain: number;
  talk: T;
  /** Who took whose offer. */
  by: "us" | "them";
  /** The transaction. Theirs is what they say it is. */
  hash?: string;
}

export interface ShopOptions<T extends Talk> {
  speaker: Speaker;
  /** Asked once for all the talks. Not asked while there is an offer in hand. */
  askOwner?: (request: Request, talk: T) => Promise<Authority | undefined>;
  /**
   * How long everybody waits for an agent that is slow, and how long the others get to
   * beat the first good offer, unless it runs out sooner. A minute if left out.
   */
  waitMs?: number;
  /** Calls our agent back. The others are told, and our signed offers run out by themselves. */
  signal?: AbortSignal;
  onSaid?: (talk: T, said: { by: "us"; step: Step } | { by: "them"; turn: Turn }) => void;
  /** A talk ended without a bargain. With an error if something went wrong in it. */
  onEnd?: (talk: T, problem?: Error) => void;
}

/** Offers that are worth about the same go out together. Worth runs from 1 down to 0. */
const SAME = 0.02;
/** About how long the network takes for a ledger. */
const LEDGER_MS = 5_000;
/** Time to keep for striking, in case ledgers close faster, or the first try fails. */
const STRIKE_MS = 60_000;
/** How long to wait for somebody to take note that it is over. */
const GOODBYE_MS = 5_000;
const LEAVING = "I have to stop here. Thank you for your time.";

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

/**
 * Haggle in all the talks at once. Resolves to the one bargain, or to nothing when
 * every talk ended without one. Throws if our own mandate was closed meanwhile, or if
 * the signal says to stop.
 */
export async function shopAround<T extends Talk>(
  seat: OpenSeat,
  talks: readonly T[],
  { speaker, askOwner, waitMs = 60_000, signal, onSaid, onEnd }: ShopOptions<T>,
): Promise<Deal<T> | undefined> {
  const { chain, mine, plan } = seat;
  let { authority } = seat;
  if (new Set(talks.map(({ theirs }) => theirs.id)).size < talks.length) {
    throw new Error("two of these talks are with the same mandate");
  }
  const negotiators: Negotiator[] = [];
  /** Talks that have not ended, and those of them that may still bring a better offer. */
  const open = new Set(talks);
  const moving = new Set(talks);
  /** Offers that are good enough to take, in the order they came. */
  const hand = new Map<T, InHand<T>>();
  /** Offers of ours that wait for their turn. */
  const queue = new Map<T, { numbers: Numbers; go: () => void }>();
  /** Agents that nobody waits for any more, until they answer. */
  const slow = new Set<T>();
  const patience = new Map<T, ReturnType<typeof setTimeout>>();
  let striking: T | undefined;
  /** Talks whose offer we tried to strike. */
  const tried = new Set<T>();
  let late = false;
  const timers: ReturnType<typeof setTimeout>[] = [];

  let over = false;
  const stop = new AbortController();
  let finish: (deal: Deal<T>) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const finished = new Promise<Deal<T>>((resolve, reject) => {
    finish = (deal) => {
      over = true;
      resolve(deal);
    };
    fail = (error) => {
      over = true;
      reject(error);
    };
  });

  const value = (numbers: Numbers) => worth(mine.side, plan, authority.numbers, numbers);
  /** The best offer in hand, leaving out one of the talks. The first of them if two are as good. */
  function best(except?: T): InHand<T> | undefined {
    let found: InHand<T> | undefined;
    for (const offer of hand.values()) {
      if (offer.talk === except) continue;
      if (!found || value(offer.numbers) > value(found.numbers)) found = offer;
    }
    return found;
  }

  /** Let the best of our offers go, once everybody is ready with theirs. */
  function flow(): void {
    if (over || queue.size === 0) return;
    if ([...moving].some((talk) => !queue.has(talk) && !slow.has(talk))) return;
    const top = Math.max(...[...queue.values()].map(({ numbers }) => value(numbers)));
    for (const [talk, { numbers, go }] of queue) {
      if (value(numbers) < top - SAME) continue;
      queue.delete(talk);
      go();
      const giveUp = () => {
        slow.add(talk);
        flow();
      };
      patience.set(talk, setTimeout(giveUp, waitMs));
    }
  }

  /** It answered, and we know what to do next. */
  function awake(talk: T): void {
    clearTimeout(patience.get(talk));
    slow.delete(talk);
  }

  const turn = (talk: T, numbers: Numbers) =>
    new Promise<void>((go) => {
      if (over) return go();
      awake(talk);
      queue.set(talk, { numbers, go });
      flow();
    });

  /** Strike the best offer, once nobody can beat it any more or time is up. */
  function choose(): void {
    const choice = best();
    if (over || striking || !choice || (moving.size > 0 && !late)) return;
    striking = choice.talk;
    tried.add(striking);
    choice.settle(true);
  }

  /** The others get a while to beat an offer, but not so long that it runs out. */
  async function limit(offer: Offer): Promise<void> {
    const left = await chain.clock().then(
      ({ ledger }) => (readOffer(offer, chain.network).expiresLedger - ledger) * LEDGER_MS,
      () => 0,
    );
    if (over) return;
    const timeIsUp = () => {
      late = true;
      choose();
    };
    timers.push(setTimeout(timeIsUp, Math.max(0, Math.min(waitMs, left - STRIKE_MS))));
  }

  const keep = (talk: T, offer: Offer) =>
    new Promise<boolean>((settle) => {
      if (over) return settle(false);
      const { price, deposit, days } = offer.terms;
      hand.set(talk, { talk, numbers: { price, deposit, days }, settle });
      moving.delete(talk);
      awake(talk);
      choose();
      flow();
      if (moving.size > 0) void limit(offer);
    });

  /** The bargain that our mandate led to, from the chain. Nothing while it is open. */
  async function outcome(looks?: number): Promise<Deal<T> | undefined> {
    const state = await fate(chain, mine.id, looks);
    if (state.kind === "open") return undefined;
    if (state.kind !== "struck") throw new Closed(`mandate ${mine.id} is ${state.kind}`);
    const { bargain } = state;
    for (const talk of talks) {
      const theirs = (await chain.mandate(talk.theirs.id))?.state;
      if (theirs?.kind !== "struck" || theirs.bargain !== bargain) continue;
      // A strike can go through and its answer get lost on the way.
      return { bargain, talk, by: tried.has(talk) ? "us" : "them" };
    }
    throw new Closed(`mandate ${mine.id} was struck with somebody else, in bargain ${bargain}`);
  }

  /** Talks wait here for the owner, one behind the other. */
  let line: Promise<unknown> = Promise.resolve();
  const refused: Numbers[] = [];
  function ask(request: Request, talk: T): Promise<Authority | undefined> {
    const { price, deposit, days } = request.edge;
    const answer = line.then(async () => {
      const now = authority.numbers;
      // The owner gave more while we stood in line. See how far that gets us first.
      if (now.price !== price || now.deposit !== deposit || now.days !== days) return authority;
      const saidNo = refused.some((numbers) => within(mine.side, request.theirs, numbers));
      if (over || saidNo || hand.size > 0) return undefined;
      const more = await askOwner?.(request, talk);
      if (!more) {
        refused.push(request.theirs);
        return undefined;
      }
      authority = authority.raise(more);
      for (const negotiator of negotiators) negotiator.raise(authority);
      return authority;
    });
    line = answer.catch(() => undefined);
    return answer;
  }

  async function haggle(talk: T): Promise<void> {
    const negotiator = new Negotiator({
      ...seat,
      authority,
      theirs: talk.theirs,
      speaker,
      ...(askOwner ? { askOwner: (request: Request) => ask(request, talk) } : {}),
      rivals: {
        best: () => best(talk)?.numbers,
        turn: (numbers) => turn(talk, numbers),
        isBest: (offer) => keep(talk, offer),
      },
    });
    negotiators.push(negotiator);
    let heard: Turn | undefined;
    for (;;) {
      const step = await negotiator.next(heard);
      if (over) return;
      onSaid?.(talk, { by: "us", step });
      const { struck } = step.turn;
      if (struck) {
        finish({ ...struck, talk, by: "us" });
        return goodbye(talk, step.turn);
      }
      if (striking === talk) {
        // It did not go through. Perhaps somebody has just taken an offer of ours.
        striking = undefined;
        hand.delete(talk);
        if (!negotiator.over) moving.add(talk);
        const deal = await outcome(1);
        if (deal) return finish(deal);
        choose();
      }
      heard = await talk.say(step.turn, stop.signal);
      if (over || negotiator.over) return;
      onSaid?.(talk, { by: "them", turn: heard });
      if (heard.struck) {
        const { hash } = heard.struck;
        const deal = await outcome();
        if (!deal) throw new Error("it says that it struck a bargain, and the ledger says no");
        // Ours went through a moment before, and is about to be reported.
        if (deal.talk === striking) return;
        return finish(deal.talk === talk ? { ...deal, hash } : deal);
      }
      if (heard.walked) return negotiator.close();
    }
  }

  const callBack = () => fail(asError(signal?.reason));
  if (signal?.aborted) throw asError(signal.reason);
  signal?.addEventListener("abort", callBack);

  const ends = talks.map(async (talk) => {
    let problem: Error | undefined;
    try {
      await haggle(talk);
    } catch (error) {
      if (error instanceof Closed) fail(error);
      problem = asError(error);
    }
    if (over) return;
    open.delete(talk);
    moving.delete(talk);
    hand.delete(talk);
    if (striking === talk) striking = undefined;
    onEnd?.(talk, problem);
    choose();
    flow();
  });

  let deal: Deal<T> | undefined;
  try {
    deal = await Promise.race([finished, Promise.all(ends).then(() => undefined)]);
    return deal;
  } finally {
    signal?.removeEventListener("abort", callBack);
    stop.abort();
    for (const timer of [...timers, ...patience.values()]) clearTimeout(timer);
    for (const { settle } of hand.values()) settle(false);
    for (const { go } of queue.values()) go();
    const text = deal ? ELSEWHERE : LEAVING;
    const others = [...open].filter((talk) => talk !== deal?.talk);
    await Promise.all(others.map((talk) => goodbye(talk, { text, walked: true })));
  }
}

/** An offer that is good enough to take, and how to tell its talk what becomes of it. */
interface InHand<T> {
  talk: T;
  numbers: Numbers;
  settle: (best: boolean) => void;
}

/** The last thing we say. What they make of it changes nothing. */
async function goodbye(talk: Talk, turn: Turn): Promise<void> {
  await talk.say(turn, AbortSignal.timeout(GOODBYE_MS)).catch(() => undefined);
}

/** Our own mandate is no longer open, so there is nothing left to talk about. */
class Closed extends Error {}
