import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type PendingClearSettings = {
  provider: string;
  modelId: string;
  thinkingLevel: ReturnType<ExtensionAPI["getThinkingLevel"]>;
};

// A new session reloads this extension, so retain settings outside an individual
// extension instance long enough for the replacement instance to consume them.
const HANDOFF_PROPERTY = "__piClearCommandPendingSettings__";
const processState = globalThis as typeof globalThis & {
  [HANDOFF_PROPERTY]?: PendingClearSettings;
};

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (event, ctx) => {
    if (event.reason !== "new") return;

    const settings = processState[HANDOFF_PROPERTY];
    if (!settings) return;
    delete processState[HANDOFF_PROPERTY];

    const model = ctx.modelRegistry.find(settings.provider, settings.modelId);
    try {
      if (!model || !(await pi.setModel(model))) {
        ctx.ui.notify(
          `Could not restore ${settings.provider}/${settings.modelId}; using the default model instead.`,
          "warning",
        );
        return;
      }

      pi.setThinkingLevel(settings.thinkingLevel);
    } catch {
      ctx.ui.notify(
        `Could not restore ${settings.provider}/${settings.modelId}; using the default model instead.`,
        "warning",
      );
    }
  });

  pi.registerCommand("clear", {
    description: "Start a new session while preserving the current model and thinking level",
    handler: async (_args, ctx) => {
      if (!ctx.model) {
        await ctx.newSession();
        return;
      }

      const settings: PendingClearSettings = {
        provider: ctx.model.provider,
        modelId: ctx.model.id,
        thinkingLevel: pi.getThinkingLevel(),
      };
      processState[HANDOFF_PROPERTY] = settings;

      try {
        await ctx.newSession();
      } finally {
        // Clear a handoff that was not consumed because session creation was cancelled or failed.
        if (processState[HANDOFF_PROPERTY] === settings) {
          delete processState[HANDOFF_PROPERTY];
        }
      }
    },
  });
}
