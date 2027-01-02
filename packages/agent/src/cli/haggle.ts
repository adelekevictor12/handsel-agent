/** `handpenny serve`, `haggle`, `board` and `mcp`: one agent, with the other side elsewhere. */
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import {
  decodeAuthority,
  decodeOffer,
  explorerLink,
  type Handpenny,
  type Numbers,
  readReach,
} from "@handpenny/sdk";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isKnown, whoAnswered } from "../board.ts";
import { clean } from "../guard.ts";
import { mcpServer } from "../mcp.ts";
import type { Inside, Turn } from "../negotiator.ts";
import type { Request } from "../owner.ts";
import { fate, type OpenSeat, takeSeat } from "../seat.ts";
import { haggleServer } from "../server.ts";
import { type Other, shopAround } from "../shop.ts";
import { inWords, type Speaker } from "../speaker.ts";
import { approach } from "../wire.ts";
import { dim, line, strong } from "./print.ts";

async function sit(handpenny: Handpenny, path: string): Promise<OpenSeat> {
  const file: unknown = JSON.parse(await readFile(path, "utf8"));
  return takeSeat(file, handpenny, process.env.HANDPENNY_AGENT_KEY);
}

const words = ({ mine, token }: OpenSeat, numbers: Numbers) => {
  const { price, deposit, delivery } = inWords(numbers, mine.table.step, token);
  return `${price}, ${deposit} up front, ${delivery}`;
};

/** Print one turn, and what our own agent was thinking if it is ours. */
function show(seat: OpenSeat, who: string, turn: Turn, inside?: Inside): void {
  const name = who.padEnd(6);
  const indent = " ".repeat(name.length + 2);
  // A stranger's words could hold codes that the terminal obeys.
  print(`${strong(name)}  ${clean(turn.text)}`);
  if (turn.offer) print(dim(`${indent}signed offer: ${offered(seat, turn.offer)}`));
  if (inside?.replaced) print(dim(`${indent}(the guard replaced its words: ${inside.replaced})`));
}

function offered(seat: OpenSeat, offer: string): string {
  try {
    return words(seat, decodeOffer(offer).terms);
  } catch (error) {
    return `none, because ${(error as Error).message}`;
  }
}

/** Lines that wait while the owner is being asked, so that they do not run into the question. */
let waiting: string[] | undefined;
function print(text = ""): void {
  if (waiting) waiting.push(text);
  else line(text);
}

function struck(seat: OpenSeat, bargain: number, hash?: string): void {
  print();
  print(strong(`Bargain ${bargain} struck.`));
  if (hash) print(`  ${explorerLink(seat.chain.network, "tx", hash)}`);
}

/** What to put on the board about an agent: where it is, and whom it answers. */
export interface Announcement {
  at: string;
  /** The mandate it answers. Left out if it is there for everybody. */
  answers?: number | undefined;
}

/** Say on the board where our agent is. */
async function announce(
  handpenny: Handpenny,
  { mine, signer, brief }: OpenSeat,
  { at, answers }: Announcement,
): Promise<void> {
  if (answers !== undefined) {
    await handpenny.answer(signer, mine.id, answers, at);
    return line(dim(`The owner of mandate ${answers} finds it on the board.`));
  }
  if (mine.onlyWith) {
    throw new Error("this mandate is for one owner only. Say which one with --answer <mandate>");
  }
  if (brief === undefined) throw new Error("the seat file has no brief to put on the board");
  await handpenny.post(signer, mine.id, { words: brief, reach: at });
  line(dim("Everybody finds it on the board, and can read what it is about."));
}

export async function serve(
  handpenny: Handpenny,
  path: string,
  port: number,
  speaker: Speaker,
  announcement?: Announcement,
): Promise<void> {
  if (announcement && readReach(announcement.at)?.kind !== "agent") {
    throw new Error("--at takes the https:// address where others can reach this agent");
  }
  const seat = await sit(handpenny, path);
  const onError = (error: unknown) => print(dim(`(something broke: ${(error as Error).message})`));
  const server = haggleServer({
    seat,
    speaker,
    onError,
    onStep(partner, { turn, inside }) {
      show(seat, inside ? "Us" : `#${partner}`, turn, inside);
      if (!turn.struck) return;
      if (inside) return struck(seat, turn.struck.bargain, turn.struck.hash);
      // They took our offer, they say.
      fate(seat.chain, seat.mine.id).then((state) => {
        if (state.kind === "struck") struck(seat, state.bargain);
        else print(dim("(the ledger does not say so)"));
      }, onError);
    },
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(port, resolve);
  });
  line(strong(`The agent for mandate ${seat.mine.id} is at http://localhost:${port}`));
  line(dim(`It ${seat.mine.side}s, and speaks with ${speaker.name}. Press Ctrl+C to stop.`));
  if (announcement) {
    try {
      await announce(handpenny, seat, announcement);
    } catch (error) {
      server.close();
      throw error;
    }
  }
  line();
}

/** Let the person at the keyboard answer for the owner. */
const askAtKeyboard =
  (seat: OpenSeat) =>
  async ({ theirs, edge, left }: Request, { name }: Stall) => {
    waiting = [];
    line();
    line(strong("Your agent needs more room."));
    line(`  ${`${name} wants:`.padEnd(13)} ${words(seat, theirs)}`);
    line(`  It may go to: ${words(seat, edge)}`);
    line(
      left > 0 ? `  Offers left:  ${left}` : "  That is an offer on the board. It does not move.",
    );
    const keyboard = createInterface({ input: process.stdin, output: process.stdout });
    try {
      for (;;) {
        const code = (await keyboard.question("  Authority code, or Enter to say no: ")).trim();
        if (code === "") return undefined;
        try {
          return decodeAuthority(code, seat.mine.seals);
        } catch (error) {
          line(`  ${(error as Error).message}`);
        }
      }
    } finally {
      keyboard.close();
      const missed = waiting;
      waiting = undefined;
      line();
      for (const text of missed) line(text);
    }
  };

/** Somebody to bargain with, and what to call them. */
type Stall = Other & { name: string };

/** Go to these addresses. Throws what was wrong if there is nobody at any of them. */
async function visit(seat: OpenSeat, urls: string[]): Promise<Stall[]> {
  const stalls: Stall[] = [];
  let problem: unknown;
  const answers = await Promise.allSettled(urls.map((url) => approach(seat, url)));
  for (const [i, answer] of answers.entries()) {
    if (answer.status === "rejected") {
      problem ??= answer.reason;
      line(`Left out ${urls[i]}: ${clean((answer.reason as Error).message)}`);
      continue;
    }
    const name = `#${answer.value.theirs.id}`;
    if (stalls.some((stall) => stall.name === name)) {
      line(`Left out ${urls[i]}: ${name} is here already`);
    } else {
      stalls.push({ ...answer.value, name });
    }
  }
  if (stalls.length === 0) throw problem;
  return stalls;
}

/** Go to everybody who answered on the board. */
async function visitBoard(handpenny: Handpenny, { mine }: OpenSeat): Promise<Stall[]> {
  const stalls: Stall[] = [];
  for (const { listing, other, problem } of await whoAnswered({ chain: handpenny, mine })) {
    const name = `#${listing.mandate.id}`;
    if (other) stalls.push({ ...other, name });
    else line(`Left out ${name}: ${clean(problem?.message ?? "")}`);
  }
  if (stalls.length === 0) {
    throw new Error(`nobody that we can bargain with has answered mandate ${mine.id} on the board`);
  }
  return stalls;
}

/** Haggle with the agents at these addresses, or with whoever answered on the board. */
export async function haggle(
  handpenny: Handpenny,
  path: string,
  urls: string[],
  speaker: Speaker,
  waitMs: number,
): Promise<void> {
  const seat = await sit(handpenny, path);
  const stalls = await (urls.length > 0 ? visit(seat, urls) : visitBoard(handpenny, seat));
  let problem: unknown;
  line(strong(`Mandate ${seat.mine.id} ${seat.mine.side}s. ${seat.brief ?? ""}`));
  for (const stall of stalls) {
    const { name } = stall;
    if ("url" in stall) line(dim(`  ${name} is at ${stall.url}`));
    else if ("offer" in stall) line(dim(`  ${name} offers ${words(seat, stall.offer.terms)}`));
  }
  line();

  const many = stalls.length > 1;
  const us = (name: string) => (many ? `Us to ${name}` : "Us");
  const width = Math.max(...stalls.map(({ name }) => us(name).length));
  const deal = await shopAround(seat, stalls, {
    speaker,
    waitMs,
    ...(process.stdin.isTTY ? { askOwner: askAtKeyboard(seat) } : {}),
    onSaid(stall, said) {
      // An offer from the board is in the list above already.
      if ("offer" in stall) return;
      const { name } = stall;
      if (said.by === "them") return show(seat, name.padEnd(width), said.turn);
      show(seat, us(name).padEnd(width), said.step.turn, said.step.inside);
    },
    onEnd({ name }, error) {
      problem ??= error;
      if (error) print(dim(`(${name} is out: ${clean(error.message)})`));
    },
  });
  if (!deal) {
    if (problem) throw new Error("No bargain.");
    return print("\nNo bargain.");
  }
  struck(seat, deal.bargain, deal.hash);
  const { name } = deal.talk;
  const how = deal.by === "us" ? `We took the offer of ${name}` : `${name} took our offer`;
  if (many) print(`  ${how}. The others know that it is over.`);
}

/** Nothing may be printed here: standard output carries the protocol. */
export async function mcp(handpenny: Handpenny, path: string): Promise<void> {
  await mcpServer(await sit(handpenny, path)).connect(new StdioServerTransport());
}

/** Where somebody without an agent of their own can answer. */
const SITE = "https://handpenny.github.io/handpenny-app/";

/** What owners are looking for right now. */
export async function board(handpenny: Handpenny): Promise<void> {
  const { listings, before } = await handpenny.notices();
  if (listings.length === 0) return line("There is nothing on the board right now.");
  const { now } = await handpenny.clock();
  for (const { notice, mandate } of listings) {
    // One broken token must not hide what the others have put up.
    const token = await handpenny.token(mandate.table.token).catch(() => undefined);
    if (!token) continue;
    const paid = isKnown(token)
      ? token.symbol
      : `a token that calls itself "${token.symbol}" (${token.address})`;
    const hours = Math.max(1, Math.round((mandate.expiresAt - now) / 3600));
    const left = hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
    line(`${strong(`#${mandate.id}`)} ${mandate.side}s: ${clean(notice.words)}`);
    line(dim(`  Paid in ${paid}. Open for ${left}. Answer it: ${SITE}#/join/${mandate.id}`));
    const reach = readReach(notice.reach);
    if (reach?.kind === "agent") line(dim(`  Its agent is at ${reach.url}`));
  }
  if (before !== undefined) line(dim("There are more. The site shows all of them."));
}
