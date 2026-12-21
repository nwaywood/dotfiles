import {
  copyToClipboard,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("branch", {
    description: "Copy a command that forks this session in another terminal",
    handler: async (_args, ctx) => {
      if (!ctx.sessionManager.isPersisted()) {
        ctx.ui.notify(
          "Cannot branch an ephemeral session. Start Pi without --no-session and try again.",
          "warning",
        );
        return;
      }

      const sessionId = ctx.sessionManager.getSessionId();
      const command = `cd ${shellQuote(ctx.cwd)} && pi --fork ${shellQuote(sessionId)}`;

      try {
        await copyToClipboard(command);
        ctx.ui.notify(`Branch command copied to clipboard:\n${command}`, "info");
      } catch {
        ctx.ui.notify(
          `Could not access the clipboard. Copy this branch command manually:\n${command}`,
          "warning",
        );
      }
    },
  });
}
