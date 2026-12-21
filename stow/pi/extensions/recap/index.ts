import { uuidv7 } from '@earendil-works/pi-ai';
import {
  getAgentDir,
  getMarkdownTheme,
  type ExtensionAPI,
  type ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Box, Markdown, Text, truncateToWidth, type Component } from '@earendil-works/pi-tui';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Auto-recap: after N idle minutes, inject a dimmed recap card into the transcript.

type Config = { idleMinutes: number; model?: { provider: string; id: string } };

const DEFAULT_CONFIG: Config = { idleMinutes: 3 };
// Resolved per call, not at module load: `getAgentDir()` honours the agent-dir
// env var, so hardcoding ~/.pi/agent would read (and write) the wrong file for
// anyone running a non-default agent dir. Per-call also means a config written
// by `saveConfig` is visible to the next read.
function configPath(): string {
  return path.join(getAgentDir(), 'configs', 'recap.json');
}
const ENTRY_TYPE = 'recap';
const TICK_MS = 30_000;
const MIN_BRANCH_LEN = 4;
const MAX_CARD_LINES = 5;

let lastActivity = Date.now();
let firedThisIdle = false;
let timer: ReturnType<typeof setInterval> | null = null;
let piRef: ExtensionAPI | null = null;
let lastModel: ExtensionContext['model'] = undefined;

function readConfig(): Config {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return {
      idleMinutes: typeof parsed.idleMinutes === 'number' ? parsed.idleMinutes : DEFAULT_CONFIG.idleMinutes,
      model: parsed.model && typeof parsed.model === 'object' ? parsed.model : undefined,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function writeConfig(c: Config) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(c, null, 2));
}

type Entry = { type: string; message?: { role?: string; content?: unknown } };
type Block = { type?: string; text?: string; name?: string; arguments?: Record<string, unknown> };

function textParts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content
    .filter((p): p is Block => !!p && typeof p === 'object')
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string);
}

function toolLines(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((p): p is Block => !!p && typeof p === 'object')
    .filter((b) => b.type === 'toolCall' && typeof b.name === 'string')
    .map((b) => `Tool ${b.name} called with ${JSON.stringify(b.arguments ?? {})}`);
}

function buildConversation(entries: Entry[]): string {
  const sections: string[] = [];
  for (const e of entries) {
    if (e.type !== 'message' || !e.message?.role) continue;
    const role = e.message.role;
    if (role !== 'user' && role !== 'assistant') continue;
    const lines: string[] = [];
    const tp = textParts(e.message.content);
    const t = tp.join('\n').trim();
    if (t) lines.push(`${role === 'user' ? 'User' : 'Assistant'}: ${t}`);
    if (role === 'assistant') lines.push(...toolLines(e.message.content));
    if (lines.length) sections.push(lines.join('\n'));
  }
  return sections.join('\n\n');
}

export function summaryPrompt(conversation: string): string {
  return [
    'Summarize this conversation so far as a concise recap.',
    'Return exactly three compact, nonblank Markdown lines in this format:',
    '**Goal**: …',
    '**Progress**: …',
    '**Findings**: …',
    'Do not use Markdown headings, lists, blank lines, a preamble, or any other sections.',
    'Keep each line concise enough for a small transcript card.',
    '',
    '<conversation>',
    conversation,
    '</conversation>',
  ].join('\n');
}

export function capRenderedLines(lines: string[], width: number, max: number): string[] {
  if (lines.length <= max) return lines;
  const capped = lines.slice(0, max);
  capped[max - 1] = truncateToWidth(`${capped[max - 1] ?? ''} …`, width, ' …');
  return capped;
}

class CappedMarkdown implements Component {
  private markdown: Markdown;

  constructor(text: string, private maxLines: number) {
    this.markdown = new Markdown(text, 0, 0, getMarkdownTheme());
  }

  render(width: number): string[] {
    return capRenderedLines(this.markdown.render(width), width, this.maxLines);
  }

  invalidate(): void {
    this.markdown.invalidate();
  }
}

async function generateSummary(ctx: ExtensionContext): Promise<string> {
  const cfg = readConfig();
  const configuredModel =
    cfg.model && typeof cfg.model.provider === 'string' && typeof cfg.model.id === 'string'
      ? ctx.modelRegistry.find(cfg.model.provider, cfg.model.id)
      : undefined;
  const model = configuredModel ?? ctx.model ?? lastModel;
  if (!model) {
    ctx.ui.notify('recap: no model available', 'warning');
    return '';
  }
  const conversation = buildConversation(ctx.sessionManager.getBranch());
  if (!conversation.trim()) return '';
  const response = await ctx.modelRegistry.complete(
    model,
    {
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: summaryPrompt(conversation) }],
          timestamp: Date.now(),
        },
      ],
    },
    {
      reasoningEffort: 'low',
      cacheRetention: 'none',
      sessionId: uuidv7(),
    },
  );
  return response.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}

async function injectRecap(ctx: ExtensionContext) {
  const summary = await generateSummary(ctx);
  if (!summary) return;
  piRef?.appendEntry(ENTRY_TYPE, { summary, ts: Date.now() });
}

async function maybeFire(ctx: ExtensionContext) {
  if (!ctx.isIdle() || firedThisIdle) return;
  const cfg = readConfig();
  if (Date.now() - lastActivity < cfg.idleMinutes * 60_000) return;
  if (ctx.sessionManager.getBranch().length < MIN_BRANCH_LEN) return;
  firedThisIdle = true;
  await injectRecap(ctx);
}

export default function (pi: ExtensionAPI) {
  piRef = pi;

  pi.on('session_start', async (_e, ctx) => {
    if (ctx.mode !== 'tui') return;
    lastActivity = Date.now();
    firedThisIdle = false;

    pi.registerEntryRenderer(ENTRY_TYPE, (entry, _opts, theme) => {
      const data = entry.data as { summary: string; ts: number };
      const dim = (s: string) => theme.fg('dim', s);
      // Theme-aware bg: same token pi's own summary cards (compaction, branch)
      // use, so the card stands out appropriately in every theme.
      const bg = (s: string) => theme.bg('customMessageBg', s);
      const box = new Box(1, 0, (s) => bg(dim(s)));
      box.addChild(new Text(dim(theme.bold('Recap')) + dim(` · ${new Date(data.ts).toLocaleTimeString()}`), 0, 0));
      box.addChild(new CappedMarkdown(data.summary, MAX_CARD_LINES));
      return box;
    });

    timer = setInterval(() => {
      void maybeFire(ctx).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`recap: ${message}`, 'warning');
      });
    }, TICK_MS);
  });

  pi.on('before_agent_start', async (_e, ctx) => {
    lastActivity = Date.now();
    firedThisIdle = false;
    lastModel = ctx.model ?? lastModel;
  });

  pi.on('agent_settled', async (_e, ctx) => {
    lastActivity = Date.now();
    lastModel = ctx.model ?? lastModel;
  });

  pi.on('session_shutdown', async (_e, ctx) => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    void ctx;
  });

  pi.registerCommand('recap', {
    description: 'Inject a conversation recap into the transcript (generates if needed)',
    handler: async (_args, ctx) => {
      ctx.ui.notify('Generating recap...', 'info');
      await injectRecap(ctx);
    },
  });

  pi.registerCommand('recap-idle', {
    description: 'Set recap idle threshold in minutes',
    handler: async (args, ctx) => {
      const n = Number(args.trim());
      if (!Number.isFinite(n) || n <= 0) {
        ctx.ui.notify('usage: /recap-idle <minutes>', 'warning');
        return;
      }
      writeConfig({ ...readConfig(), idleMinutes: n });
      ctx.ui.notify(`recap idle → ${n}m`, 'info');
    },
  });
}
