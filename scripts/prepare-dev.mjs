import { rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const devCache = fileURLToPath(new URL("../.next-dev/", import.meta.url));

function findListeningPid() {
  if (process.platform !== "win32") return null;
  const result = spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
  if (result.status !== 0) return null;

  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.includes("LISTENING")) continue;
    const columns = line.trim().split(/\s+/);
    const address = columns[1];
    const pid = Number(columns[4]);
    if ((address === "127.0.0.1:3000" || address === "[::]:3000" || address === "0.0.0.0:3000")
      && Number.isInteger(pid) && pid > 0) {
      return pid;
    }
  }
  return null;
}

const pid = findListeningPid();
if (pid) {
  process.kill(pid, "SIGTERM");
}

rmSync(devCache, { recursive: true, force: true });
