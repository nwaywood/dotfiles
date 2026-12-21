/**
 * Recall prompts from every Pi session created in the current working directory.
 *
 * Up/Down retain Pi's normal cursor-navigation behavior within a multi-line
 * draft. At the first/last line they browse the combined prompt history.
 */

import {
	CustomEditor,
	SessionManager,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";

interface PromptRecord {
	id: string;
	text: string;
	timestamp: number;
}

function promptFromEntry(entry: ReturnType<SessionManager["getEntries"]>[number]): PromptRecord | undefined {
	if (entry.type !== "message" || entry.message.role !== "user") return;

	const text =
		typeof entry.message.content === "string"
			? entry.message.content
			: entry.message.content
					.filter((block): block is { type: "text"; text: string } => block.type === "text")
					.map((block) => block.text)
					.join("");

	if (!text.trim()) return;
	return {
		id: entry.id,
		text,
		timestamp: entry.message.timestamp ?? Date.parse(entry.timestamp),
	};
}

async function loadPrompts(ctx: ExtensionContext): Promise<{
	prompts: string[];
	currentPrompts: string[];
}> {
	const currentFile = ctx.sessionManager.getSessionFile();
	const currentPrompts = ctx.sessionManager
		.getEntries()
		.map(promptFromEntry)
		.filter((prompt): prompt is PromptRecord => prompt !== undefined);
	const seenEntryIds = new Set(currentPrompts.map((prompt) => prompt.id));
	const prompts = [...currentPrompts];

	try {
		const sessions = await SessionManager.list(ctx.cwd, ctx.sessionManager.getSessionDir());
		for (const session of sessions) {
			if (session.path === currentFile) continue;

			for (const entry of SessionManager.open(session.path).getEntries()) {
				const prompt = promptFromEntry(entry);
				// Forked and cloned sessions retain original entry IDs. Only show those
				// prompts once rather than adding a copied conversation repeatedly.
				if (!prompt || seenEntryIds.has(prompt.id)) continue;
				seenEntryIds.add(prompt.id);
				prompts.push(prompt);
			}
		}
	} catch {
		// A corrupt or inaccessible old session must not prevent Pi from starting.
		// The current session's prompts remain available.
	}

	prompts.sort((a, b) => a.timestamp - b.timestamp);
	return { prompts: prompts.map((prompt) => prompt.text), currentPrompts: currentPrompts.map((prompt) => prompt.text) };
}

class CrossSessionHistoryEditor extends CustomEditor {
	private readonly keybindings: KeybindingsManager;
	private readonly promptHistory: string[];
	private readonly pendingCurrentSessionSeeds: string[];
	// Deliberately NOT named historyIndex/historyDraft: Editor has private fields
	// with those names, and base methods like setText() call this.exitHistoryBrowsing(),
	// which would clobber our navigation state through virtual dispatch.
	private combinedHistoryIndex: number | undefined;
	private combinedHistoryDraft: string | undefined;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		promptHistory: string[],
		currentPrompts: string[],
	) {
		super(tui, theme, keybindings);
		this.keybindings = keybindings;
		this.promptHistory = [...promptHistory];
		this.pendingCurrentSessionSeeds = [...currentPrompts];
	}

	override addToHistory(text: string): void {
		super.addToHistory(text);
		this.exitCombinedHistoryBrowsing();
		if (!text.trim()) return;

		// Pi populates the editor from the active session after session_start.
		// Those prompts were already loaded above, so avoid inserting them twice.
		if (this.pendingCurrentSessionSeeds[0] === text) {
			this.pendingCurrentSessionSeeds.shift();
			return;
		}
		this.promptHistory.push(text);
	}

	override handleInput(data: string): void {
		const previous =
			this.keybindings.matches(data, "tui.editor.cursorUp") ||
			this.keybindings.matches(data, "tui.editor.historyPrevious");
		const next =
			this.keybindings.matches(data, "tui.editor.cursorDown") ||
			this.keybindings.matches(data, "tui.editor.historyNext");
		const explicitHistory =
			this.keybindings.matches(data, "tui.editor.historyPrevious") ||
			this.keybindings.matches(data, "tui.editor.historyNext");

		if (previous && (explicitHistory || this.isAtFirstVisualLine()) && this.navigateHistory(-1)) return;
		if (next && (explicitHistory || this.isAtLastVisualLine()) && this.navigateHistory(1))
			return;

		const before = this.getText();
		super.handleInput(data);
		if (this.getText() !== before) this.exitCombinedHistoryBrowsing();
	}

	private isAtFirstVisualLine(): boolean {
		// Editor keeps the rendered width and visual-line map private. Reuse its
		// runtime predicate so soft wraps, resizing, padding, and grapheme widths
		// stay in sync with Pi's own vertical cursor navigation.
		return (this as unknown as { isOnFirstVisualLine(): boolean }).isOnFirstVisualLine();
	}

	private isAtLastVisualLine(): boolean {
		return (this as unknown as { isOnLastVisualLine(): boolean }).isOnLastVisualLine();
	}

	private navigateHistory(direction: -1 | 1): boolean {
		if (this.promptHistory.length === 0) return false;

		if (direction === -1) {
			// (Re)enter browsing unless we are already sitting on the entry being
			// displayed. The text comparison also recovers if something reset the
			// editor content programmatically while we were browsing.
			if (
				this.combinedHistoryIndex === undefined ||
				this.promptHistory[this.combinedHistoryIndex] !== this.getText()
			) {
				this.combinedHistoryDraft = this.getText();
				this.combinedHistoryIndex = this.promptHistory.length - 1;
			} else {
				this.combinedHistoryIndex = Math.max(0, this.combinedHistoryIndex - 1);
			}
			this.setText(this.promptHistory[this.combinedHistoryIndex]!);
			return true;
		}

		if (this.combinedHistoryIndex === undefined) return false;
		if (this.combinedHistoryIndex < this.promptHistory.length - 1) {
			this.combinedHistoryIndex++;
			this.setText(this.promptHistory[this.combinedHistoryIndex]!);
		} else {
			this.setText(this.combinedHistoryDraft ?? "");
			this.exitCombinedHistoryBrowsing();
		}
		return true;
	}

	private exitCombinedHistoryBrowsing(): void {
		this.combinedHistoryIndex = undefined;
		this.combinedHistoryDraft = undefined;
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;

		const { prompts, currentPrompts } = await loadPrompts(ctx);
		ctx.ui.setEditorComponent(
			(tui, theme, keybindings) =>
				new CrossSessionHistoryEditor(tui, theme, keybindings, prompts, currentPrompts),
		);
	});
}
