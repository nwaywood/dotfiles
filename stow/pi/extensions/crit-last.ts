import { spawn, execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const execFileAsync = promisify(execFile);
const STATE_TYPE = "crit-last-review";

type ReviewState = { slug: string; status: "open" | "closed" };
type CritComment = { body?: string; [key: string]: unknown };

type AssistantSnapshot = { id: string; text: string };

export function lastAssistantMessage(ctx: ExtensionCommandContext): AssistantSnapshot | undefined {
  // getBranch() follows the active conversation branch, not orphaned messages
  // left behind by /tree or a fork.
  for (const entry of ctx.sessionManager.getBranch().reverse()) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = entry.message.content
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (text) return { id: entry.id, text };
  }
}

export function reviewSlug(cwd: string, sessionId: string, entryId: string): string {
  const hash = createHash("sha256").update([cwd, sessionId, entryId].join("\0")).digest("hex").slice(0, 24);
  return `crit-last-${hash}`;
}

function currentReview(ctx: ExtensionCommandContext): ReviewState | undefined {
  for (const entry of ctx.sessionManager.getBranch().reverse()) {
    if (entry.type !== "custom" || entry.customType !== STATE_TYPE) continue;
    const data = entry.data as Partial<ReviewState> | undefined;
    if (typeof data?.slug === "string" && (data.status === "open" || data.status === "closed")) {
      return { slug: data.slug, status: data.status };
    }
  }
}

// crit plan snapshots stdin to its own plan-version store and blocks until Finish Review.
// Ignore its stock plan-specific stdout prompt; we read structured comments instead.
function openReview(ctx: ExtensionCommandContext, slug: string, text: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn("crit", ["plan", "--name", slug], {
      cwd: ctx.cwd,
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    let notifiedUrl = false;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-16_384);
      if (!notifiedUrl) {
        const url = stderr.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+[^\s]*/)?.[0];
        if (url) {
          notifiedUrl = true;
          ctx.ui.notify(`Crit review: ${url}`, "info");
        }
      }
    });
    // If crit exits early, EPIPE is reported in the close handler instead.
    child.stdin.on("error", () => {});
    child.stdin.end(text);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`crit plan exited ${code}: ${stderr.trim()}`));
      const match = stderr.match(/approved: (true|false)/);
      if (!match) return reject(new Error(`Crit finished without an approval status: ${stderr.trim()}`));
      resolve(match[1] === "true");
    });
  });
}

async function unresolvedComments(cwd: string, slug: string): Promise<CritComment[]> {
  const { stdout } = await execFileAsync("crit", ["comments", "--plan", slug, "--json"], {
    cwd,
    maxBuffer: 8 * 1024 * 1024,
  });
  const parsed: unknown = JSON.parse(stdout);
  if (!Array.isArray(parsed) || !parsed.every((item) => item && typeof item === "object" && typeof item.body === "string")) {
    throw new Error("Crit returned unexpected comments JSON");
  }
  return parsed as CritComment[];
}

export default function critLast(pi: ExtensionAPI) {
  let reviewing = false;

  pi.registerCommand("crit-last", {
    description: "Annotate the last assistant reply in Crit and return comments to the agent",
    handler: async (args, ctx) => {
      if (reviewing) return ctx.ui.notify("A Crit last-message review is already open.", "warning");
      if (!ctx.isIdle()) return ctx.ui.notify("Wait for the agent to finish before reviewing its reply.", "warning");
      if (args.trim() && args.trim() !== "new") {
        return ctx.ui.notify("Usage: /crit-last [new] (new starts a separate review)", "warning");
      }

      const snapshot = lastAssistantMessage(ctx);
      if (!snapshot) return ctx.ui.notify("No assistant reply with text on this branch.", "warning");

      // Keep the same Crit plan slug across revised replies until approved.
      // A branch-local state entry survives /reload and session resume.
      const previous = currentReview(ctx);
      const slug = args.trim() !== "new" && previous?.status === "open"
        ? previous.slug
        : reviewSlug(ctx.cwd, ctx.sessionManager.getSessionId(),
            args.trim() === "new" ? `${snapshot.id}:${randomUUID()}` : snapshot.id);
      const sessionId = ctx.sessionManager.getSessionId();
      pi.appendEntry(STATE_TYPE, { slug, status: "open" } satisfies ReviewState);
      reviewing = true;
      ctx.ui.notify("Opening Crit for the last assistant reply. Click Finish Review when done.", "info");
      try {
        const approved = await openReview(ctx, slug, snapshot.text);
        if (ctx.sessionManager.getSessionId() !== sessionId ||
            !ctx.sessionManager.getBranch().some((entry) => entry.id === snapshot.id)) {
          ctx.ui.notify("Review finished, but the Pi session/branch changed; feedback was not sent.", "warning");
          return;
        }
        if (approved) {
          pi.appendEntry(STATE_TYPE, { slug, status: "closed" } satisfies ReviewState);
          ctx.ui.notify("Last reply approved; no feedback sent.", "info");
          return;
        }
        const comments = await unresolvedComments(ctx.cwd, slug);
        if (comments.length === 0) throw new Error("Crit reported an unapproved review but returned no unresolved comments.");
        if (ctx.sessionManager.getSessionId() !== sessionId ||
            !ctx.sessionManager.getBranch().some((entry) => entry.id === snapshot.id)) {
          ctx.ui.notify("Pi switched sessions/branches before feedback could be sent.", "warning");
          return;
        }
        pi.sendUserMessage(
          `I reviewed your last reply in Crit. Please address these comments in your next response. ` +
          `This is feedback on an assistant message, not approval of an implementation plan. ` +
          `Preserve the intent of the comments and ask if anything is ambiguous.\n\n` +
          `Unresolved Crit comments (line numbers and quotes refer to your previous reply):\n` +
          JSON.stringify(comments, null, 2),
          { deliverAs: "followUp" },
        );
        ctx.ui.notify(`${comments.length} Crit comment(s) sent to the agent. Run /crit-last again to review its revision.`, "info");
      } catch (error) {
        ctx.ui.notify(`Crit last-message review failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      } finally {
        reviewing = false;
      }
    },
  });
}
