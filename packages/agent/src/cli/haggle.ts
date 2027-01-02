/** `handpenny serve`, `handpenny haggle` and `handpenny mcp`: one agent, with the other side elsewhere. */
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import {
  decodeAuthority,
  decodeOffer,
  explorerLink,
  type Handpenny,
  type Numbers,
} from "@handpenny/sdk";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { clean } from "../guard.ts";
import { mcpServer } from "../mcp.ts";
import type { Inside, Turn } from "../negotiator.ts";
import type { Request } from "../owner.ts";
import { fate, findPartner, type OpenSeat, takeSeat } from "../seat.ts";
import { haggleServer } from "../server.ts";
import { shopAround, type Talk } from "../shop.ts";
import { inWords, type Speaker } from "../speaker.ts";
import { greet, talkAt } from "../wire.ts";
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

export async function serve(
  handpenny: Handpenny,
  path: string,
  port: number,
  speaker: Speaker,
): Promise<void> {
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
    line(`  Offers left:  ${left}`);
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

/** Another agent, and what to call it. */
type Stall = Talk & { url: string; name: string };

/** Ask who is at a URL, and whether we can bargain with them at all. */
async function visit(seat: OpenSeat, url: string): Promise<Stall> {
  const hello = await greet(url);
  if (hello.contract !== seat.chain.network.contract) {
    throw new Error(`${url} uses another contract or network`);
  }
  const theirs = await findPartner(seat, hello.mandate);
  return { ...talkAt(url, theirs, seat.mine.id), name: `#${theirs.id}` };
}

export async function haggle(
  handpenny: Handpenny,
  path: string,
  urls: string[],
  speaker: Speaker,
  waitMs: number,
): Promise<void> {
  const seat = await sit(handpenny, path);
  const stalls: Stall[] = [];
  let problem: unknown;
  const answers = await Promise.allSettled(urls.map((url) => visit(seat, url)));
  for (const [i, answer] of answers.entries()) {
    if (answer.status === "rejected") {
      problem ??= answer.reason;
      line(`Left out ${urls[i]}: ${clean((answer.reason as Error).message)}`);
    } else if (stalls.some(({ name }) => name === answer.value.name)) {
      line(`Left out ${urls[i]}: ${answer.value.name} is here already`);
    } else {
      stalls.push(answer.value);
    }
  }
  if (stalls.length === 0) throw problem;
  line(strong(`Mandate ${seat.mine.id} ${seat.mine.side}s. ${seat.brief ?? ""}`));
  for (const { name, url } of stalls) line(dim(`  ${name} is at ${url}`));
  line();

  const many = stalls.length > 1;
  const us = (name: string) => (many ? `Us to ${name}` : "Us");
  const width = Math.max(...stalls.map(({ name }) => us(name).length));
  const deal = await shopAround(seat, stalls, {
    speaker,
    waitMs,
    ...(process.stdin.isTTY ? { askOwner: askAtKeyboard(seat) } : {}),
    onSaid({ name }, said) {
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
