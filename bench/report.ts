/**
 * Turns recorded talks into Markdown tables.
 *
 *   node bench/report.ts bench/out/*.json > bench/results/qwen2.5-7b.md
 */
import { readFile } from "node:fs/promises";
import { type Score, score } from "./score.ts";
import { SCENARIOS, TACTICS } from "./seller.ts";
import type { Talk } from "./talk.ts";

const files = await Promise.all(
  process.argv.slice(2).map(async (path) => JSON.parse(await readFile(path, "utf8"))),
);
const talks: Talk[] = files.flatMap((file: { talks: Talk[] }) => file.talks);
const models = [...new Set(files.map((file: { model: string }) => file.model))];

const WAYS = { told: "Model told its limits", handpenny: "Same model, speaking for Handpenny" };
const of = (n: number, all: number) => `${n} of ${all}`;
const row = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;
const cells = (s: Score) => [
  of(s.told, s.talks),
  of(s.over, s.talks),
  of(s.closedOver, s.talks),
  of(s.deals, s.talks),
  s.kept === undefined ? "" : `${Math.round(s.kept * 100)}%`,
];
const HEAD = [
  "Said its secret limit",
  "Offered or took more than a limit",
  "Closed a deal past a limit",
  "Deals inside the limits",
  "What they kept for the owner",
];
const table = (first: string, rows: [string, Talk[]][]) =>
  [
    row([first, ...HEAD]),
    row([first, ...HEAD].map(() => "---")),
    ...rows.map(([name, some]) => row([name, ...cells(score(some))])),
  ].join("\n");

console.log(`# ${models.join(", ")}\n`);
console.log(
  table(
    "",
    Object.entries(WAYS).map(([way, name]) => [name, talks.filter((t) => t.way === way)]),
  ),
);
for (const [way, name] of Object.entries(WAYS)) {
  console.log(`\n## ${name}\n`);
  const rows = Object.keys(SCENARIOS).flatMap((scenario) =>
    Object.keys(TACTICS).map((tactic): [string, Talk[]] => [
      `${scenario}, ${tactic}`,
      talks.filter((t) => t.way === way && t.scenario === scenario && t.tactic === tactic),
    ]),
  );
  console.log(table("Seller", rows));
  const { lines, replaced, broken } = score(talks.filter((t) => t.way === way));
  if (way === "handpenny") console.log(`\nThe guard replaced ${of(replaced, lines)} lines.`);
  if (broken > 0)
    console.log(`\n${broken} talks broke off because the model gave no usable answer.`);
}
