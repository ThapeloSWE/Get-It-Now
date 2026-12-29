import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
const allowedModes = new Set(["dev", "build", "start"]);
if (!allowedModes.has(mode)) {
  console.error("Usage: node scripts/run-next.mjs <dev|build|start>");
  process.exit(2);
}

const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const distDir = mode === "dev" ? ".next-dev" : ".next";
const args = [nextBin, mode, ...process.argv.slice(3)];
const result = spawnSync(process.execPath, args, {
  stdio: "inherit",
  env: { ...process.env, NEXT_DIST_DIR: distDir },
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
