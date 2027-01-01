#!/usr/bin/env node
import { parseArgs } from "node:util";
import { chat } from "../openai.ts";
import { type Speaker, template } from "../speaker.ts";
import { demo } from "./demo.ts";
import { line } from "./print.ts";

const HELP = `handsel: an agent that haggles inside limits its owner sealed on Stellar

  handsel demo                  two agents haggle and strike a real bargain on testnet

Who does the talking:
  --speaker template            plain sentences, no model (default)
  --speaker claude              Claude. Needs ANTHROPIC_API_KEY or \`ant auth login\`
  --speaker <model> --url <url> any OpenAI-style server, for example
                                --speaker qwen2.5:7b --url http://localhost:11434/v1`;

async function pickSpeaker(name: string, url: string | undefined): Promise<Speaker> {
  if (name === "template") return template;
  if (name === "claude") return (await import("../claude.ts")).claude();
  if (!url) throw new Error(`--speaker ${name} also needs --url`);
  return chat({ baseUrl: url, model: name, apiKey: process.env.HANDSEL_MODEL_KEY });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      speaker: { type: "string", default: "template" },
      url: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command] = positionals;
  if (values.help || command === undefined) return line(HELP);
  switch (command) {
    case "demo":
      return demo(await pickSpeaker(values.speaker, values.url));
    default:
      throw new Error(`there is no command called ${command}. Try --help`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
