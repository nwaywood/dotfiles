import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const execFileAsync = promisify(execFile);

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function paneIdFromSplit(output: string): string | undefined {
  try {
    const response = JSON.parse(output) as {
      result?: { pane?: { pane_id?: unknown } };
    };
    const paneId = response.result?.pane?.pane_id;
    return typeof paneId === "string" && paneId.length > 0 ? paneId : undefined;
  } catch {
    return undefined;
  }
}

function formatError(error: unknown): string {
  if (error && typeof error === "object") {
    const stderr = "stderr" in error ? String(error.stderr).trim() : "";
    if (stderr) return stderr;
    if ("message" in error) return String(error.message);
  }
  return String(error);
}

async function runHerdr(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("herdr", args, {
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
  });
  return stdout;
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("duplicate", {
    description: "Fork this session into a new Herdr pane",
    handler: async (_args, ctx) => {
      if (process.env.HERDR_ENV !== "1" || !process.env.HERDR_PANE_ID) {
        ctx.ui.notify("Cannot duplicate: this Pi session is not running inside Herdr.", "warning");
        return;
      }

      await ctx.waitForIdle();

      const sessionFile = ctx.sessionManager.getSessionFile();
      if (!ctx.sessionManager.isPersisted() || !sessionFile) {
        ctx.ui.notify(
          "Cannot duplicate an unsaved session. Start Pi without --no-session and send at least one message first.",
          "warning",
        );
        return;
      }

      let paneId: string | undefined;
      try {
        const splitOutput = await runHerdr([
          "pane",
          "split",
          "--current",
          "--direction",
          "right",
          "--cwd",
          ctx.cwd,
          "--focus",
        ]);
        paneId = paneIdFromSplit(splitOutput);
        if (!paneId) throw new Error("Herdr returned no pane ID after splitting the current pane.");

        const piBinary = process.env.PI_BIN?.trim() || "pi";
        const command = `${shellQuote(piBinary)} --fork ${shellQuote(sessionFile)}`;
        await runHerdr(["pane", "run", paneId, command]);

        ctx.ui.notify(`Duplicated this session in Herdr pane ${paneId}.`, "info");
      } catch (error) {
        if (paneId) {
          try {
            await runHerdr(["pane", "close", paneId]);
          } catch {
            // Preserve the original launch failure.
          }
        }
        ctx.ui.notify(`Could not duplicate this session: ${formatError(error)}`, "error");
      }
    },
  });
}
