#!/usr/bin/env node
import { parseArgs } from "node:util";
import type { Handpenny } from "@handpenny/sdk";
import { chat } from "../openai.ts";
import { type Speaker, template } from "../speaker.ts";
import { sendAuthority } from "../wire.ts";
import { line } from "./print.ts";

const HELP = `handpenny: an agent that haggles inside limits its owner sealed on Stellar

  handpenny demo                     two agents haggle and strike a real bargain on testnet,
                                   and a thief is turned away. Takes about a minute
  handpenny verify [receipt]         check a demo against the ledger
  handpenny seats [dir]              make two testnet owners and write a seat file for each agent.
                                   --sellers <n> makes up to 5 sellers to choose from
  handpenny board                    what strangers want to buy and sell right now
  handpenny serve --seat <file>      put an agent at a URL (--port, default 8787).
                                   --at <https url> says on the board where others reach it,
                                   and --answer <mandate> tells only the owner of that one
  handpenny haggle [<url> ...] --seat <file>
                                   send an agent to haggle with the one at a URL, or with
                                   several at once. Without a URL it goes to everybody who
                                   answered on the board. It takes the best offer. The others
                                   get a minute to beat a good one, or --wait <seconds>
  handpenny mcp --seat <file>        give your own assistant the seat, over MCP
  handpenny raise <url> <code>       send an agent more authority from its owner

Who does the talking, for demo, serve and haggle:
  --speaker template               plain sentences, no model (default)
  --speaker claude                 Claude. Needs ANTHROPIC_API_KEY or \`ant auth login\`
  --speaker <model> --url <url>    any OpenAI-style server, for example
                                   --speaker qwen2.5:7b --url http://localhost:11434/v1

A demo writes its transactions to handpenny-receipt.json, or to --receipt <file>.
A seat file without an agentKey takes the key from HANDPENNY_AGENT_KEY.
All but raise ask the RPC server of the Stellar Development Foundation, or another
one for testnet with --rpc <url>.`;

/** A testnet server that is not run by the Stellar Development Foundation. */
const OTHER_RPC = "https://soroban-rpc.testnet.stellar.gateway.fm";

async function pickSpeaker(name: string, url: string | undefined): Promise<Speaker> {
  if (name === "template") return template;
  if (name === "claude") return (await import("../claude.ts")).claude();
  if (!url) throw new Error(`--speaker ${name} also needs --url`);
  return chat({ baseUrl: url, model: name, apiKey: process.env.HANDPENNY_MODEL_KEY });
}

async function connect(rpcUrl: string | undefined): Promise<Handpenny> {
  const { Handpenny, TESTNET } = await import("@handpenny/sdk");
  return new Handpenny(rpcUrl ? { ...TESTNET, rpcUrl } : TESTNET);
}

/** What `serve` has to put on the board, if anything. */
function announcement(at: string | undefined, answer: string | undefined) {
  if (at === undefined && answer === undefined) return undefined;
  if (at === undefined) throw new Error("--answer also needs --at, the address of the agent");
  if (answer === undefined) return { at };
  if (!/^[1-9]\d{0,9}$/.test(answer)) throw new Error("--answer takes the number of a mandate");
  return { at, answers: Number(answer) };
}

/** Something the command cannot do without. */
function need(value: string | undefined, what: string): string {
  if (value === undefined) throw new Error(`this command needs ${what}. Try --help`);
  return value;
}

function howMany(sellers: string): number {
  if (!/^[1-5]$/.test(sellers)) throw new Error("--sellers takes a number from 1 to 5");
  return Number(sellers);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seat: { type: "string" },
      port: { type: "string", default: "8787" },
      at: { type: "string" },
      answer: { type: "string" },
      sellers: { type: "string", default: "1" },
      wait: { type: "string", default: "60" },
      speaker: { type: "string", default: "template" },
      url: { type: "string" },
      rpc: { type: "string" },
      receipt: { type: "string", default: "handpenny-receipt.json" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  const [first, second] = rest;
  if (values.help || command === undefined) return line(HELP);
  const seat = () => need(values.seat, "--seat <file>");
  const speaker = () => pickSpeaker(values.speaker, values.url);
  const chain = () => connect(values.rpc);
  switch (command) {
    case "demo":
      return (await import("./demo.ts")).demo(await chain(), await speaker(), values.receipt);
    case "verify":
      return (await import("./verify.ts")).verify(await chain(), first ?? values.receipt);
    case "seats":
      return (await import("./seats.ts")).seats(
        await chain(),
        first ?? ".handpenny",
        howMany(values.sellers),
      );
    case "board":
      return (await import("./haggle.ts")).board(await chain());
    case "serve": {
      const { serve } = await import("./haggle.ts");
      const told = announcement(values.at, values.answer);
      return serve(await chain(), seat(), Number(values.port), await speaker(), told);
    }
    case "haggle": {
      const { haggle } = await import("./haggle.ts");
      const wait = Number(values.wait);
      if (!(wait >= 0)) throw new Error("--wait takes a number of seconds");
      return haggle(await chain(), seat(), rest, await speaker(), wait * 1000);
    }
    case "mcp":
      return (await import("./haggle.ts")).mcp(await chain(), seat());
    case "raise":
      await sendAuthority(need(first, "a URL"), need(second, "an authority code"));
      return line("It can go further now.");
    default:
      throw new Error(`there is no command called ${command}. Try --help`);
  }
}

main().catch((error: unknown) => {
  const { name, message } = error instanceof Error ? error : { name: "", message: String(error) };
  process.stderr.write(`${message}\n`);
  // By its name, so that a typing mistake does not load the whole Stellar SDK.
  if (name === "NoAnswer") {
    process.stderr.write(`Try again in a minute, or ask somebody else: --rpc ${OTHER_RPC}\n`);
  }
  process.exitCode = 1;
});
