// Packs both packages, installs them in an empty folder and uses them from
// there. Catches files and dependencies that were left out.
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const away = mkdtempSync(join(tmpdir(), "handsel-"));
const run = (command, cwd = away) =>
  execSync(command, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

try {
  const packed = JSON.parse(run(`npm pack --json --workspaces --pack-destination "${away}"`, root));
  const files = packed.map(({ filename }) => `./${filename}`);
  writeFileSync(join(away, "package.json"), '{"private":true,"type":"module"}');
  run(`npm install --no-audit --no-fund ${files.join(" ")}`);

  writeFileSync(
    join(away, "use.mjs"),
    `import { Authority, sealLimits, TESTNET } from "@handsel/sdk";
import { decide, template } from "@handsel/agent";
import { claude } from "@handsel/agent/claude";
const { secret } = sealLimits("buy", { price: 1500, deposit: 40, days: 30 });
const authority = Authority.grant(secret, { price: 1200, deposit: 20, days: 14 });
if (!authority.covers({ price: 1200, deposit: 20, days: 14 })) throw new Error("no");
if (typeof decide !== "function" || typeof claude !== "function") throw new Error("no");
console.log("loaded", template.name, TESTNET.contract);
`,
  );
  console.log(run("node use.mjs").trim());
  const help = run("npm exec -- handsel --help");
  if (!help.includes("handsel demo")) throw new Error("the command does not start");
  console.log("the handsel command starts");
} finally {
  rmSync(away, { recursive: true, force: true });
}
