import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import {
  type ExtensionAPI,
  type ExtensionCommandContext,
  getAgentDir,
} from "@mariozechner/pi-coding-agent";

interface MarketplaceRecord {
  name: string;
  repo: string;
  ref?: string;
  checkoutPath: string;
  commit?: string;
  lastSyncedAt?: string;
}

interface PluginRecord {
  marketplace: string;
  name: string;
  enabled: boolean;
  sourcePath?: string;
  skillsPath?: string;
  promptPaths?: string[];
  agentFiles?: string[];
  mcpServers?: Record<string, Record<string, any>>;
}

interface MarketplaceManifest {
  plugins?: Array<{
    name?: string;
    source?: string;
    version?: string;
  }>;
}

interface ClaudePluginManifest {
  mcpServers?: Record<string, Record<string, any>>;
}

interface McpSyncResult {
  added: string[];
  updated: string[];
  reused: string[];
  removed: string[];
  conflicts: string[];
  definitions: Record<string, Record<string, any>>;
}

/**
 * Where a plugin's derived artifacts (skills/prompts/agents/mcp servers) get
 * installed. Marketplaces (git checkouts + manifests) are always global —
 * only plugin installs can be scoped to a project via `--local`.
 */
interface InstallScope {
  kind: "global" | "project";
  rootDir: string;
  settingsPath: string;
  registryPath: string;
  mcpConfigPath: string;
  agentsDir: string;
}

const HOME = os.homedir();
const PI_AGENT_DIR = getAgentDir();
const MARKETPLACE_ROOT = path.join(PI_AGENT_DIR, "claude-code-marketplaces");
const REGISTRY_KEY = "claudeCodePlugins";

const GLOBAL_SCOPE: InstallScope = {
  kind: "global",
  rootDir: PI_AGENT_DIR,
  settingsPath: path.join(PI_AGENT_DIR, "settings.json"),
  registryPath: path.join(PI_AGENT_DIR, "claude-code-plugins.json"),
  mcpConfigPath: path.join(PI_AGENT_DIR, "mcp.json"),
  agentsDir: path.join(PI_AGENT_DIR, "agents"),
};

function resolveProjectScope(cwd: string): InstallScope {
  const rootDir = path.join(cwd, ".pi");
  return {
    kind: "project",
    rootDir,
    settingsPath: path.join(rootDir, "settings.json"),
    registryPath: path.join(rootDir, "claude-code-plugins.json"),
    mcpConfigPath: path.join(rootDir, "mcp.json"),
    agentsDir: path.join(rootDir, "agents"),
  };
}

function resolveInstallScope(local: boolean, cwd: string): InstallScope {
  return local ? resolveProjectScope(cwd) : GLOBAL_SCOPE;
}

function expandHome(input: string): string {
  if (input === "~") return HOME;
  if (input.startsWith("~/")) return path.join(HOME, input.slice(2));
  if (input.startsWith("~")) return path.join(HOME, input.slice(1));
  return input;
}

function resolveStoredPath(baseDir: string, input: string): string {
  const expanded = expandHome(input);
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(baseDir, expanded);
}

function ensureExplicitRelativePath(input: string): string {
  const normalized = input.replace(/\\/g, "/");
  if (!normalized || normalized === ".") return "./";
  if (normalized.startsWith("./") || normalized.startsWith("../")) return normalized;
  return `./${normalized}`;
}

function toScopedRelativePath(scope: InstallScope, input: string): string {
  const absolute = resolveStoredPath(scope.rootDir, input);
  const relative = path.relative(scope.rootDir, absolute).replace(/\\/g, "/");
  return ensureExplicitRelativePath(relative || ".");
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function safeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-") || "marketplace";
}

function repoToUrl(spec: string): { repo: string; ref?: string } {
  const trimmed = spec.trim();
  const match = trimmed.match(/^(.*?)(?:@([^@]+))?$/);
  const repoPart = match?.[1]?.trim() || trimmed;
  const ref = match?.[2]?.trim() || undefined;

  if (/^https?:\/\//.test(repoPart) || repoPart.startsWith("git@") || repoPart.endsWith(".git")) {
    return { repo: repoPart, ref };
  }

  if (repoPart.includes("/")) {
    return { repo: `https://github.com/${repoPart}`, ref };
  }

  return { repo: repoPart, ref };
}

function marketplaceCheckoutPath(repo: string): string {
  const cleaned = repo
    .replace(/\.git$/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^git@[^:]+:/, "");
  const parts = cleaned.split("/").filter(Boolean);
  const slugSource = parts.length >= 2 ? parts.slice(-2).join("-") : cleaned;
  return path.join(MARKETPLACE_ROOT, safeSlug(slugSource));
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function readJsonObject(filePath: string): Record<string, any> {
  const value = readJsonFile<Record<string, any>>(filePath, {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function isPlainRecord(entry: unknown): entry is Record<string, any> {
  return Boolean(entry && typeof entry === "object" && !Array.isArray(entry));
}

function normalizePluginMcpServers(scope: InstallScope, plugin: Record<string, any> | undefined): Record<string, Record<string, any>> {
  if (!plugin) return {};

  if (plugin.mcpServers && typeof plugin.mcpServers === "object" && !Array.isArray(plugin.mcpServers)) {
    const entries = Object.entries(plugin.mcpServers)
      .flatMap(([serverName, definition]) => {
        if (!definition || typeof definition !== "object" || Array.isArray(definition)) return [];
        try {
          return [[serverName, normalizeMcpServerDefinition(definition as Record<string, any>)] as [string, Record<string, any>]];
        } catch {
          return [];
        }
      })
      .sort(([left], [right]) => left.localeCompare(right));
    return Object.fromEntries(entries);
  }

  const configuredServers = getMcpServersObject(readJsonObject(scope.mcpConfigPath));
  const legacyDefinitions = plugin.mcpServerDefinitions && typeof plugin.mcpServerDefinitions === "object"
    && !Array.isArray(plugin.mcpServerDefinitions)
    ? plugin.mcpServerDefinitions as Record<string, Record<string, any>>
    : {};
  const legacyNames = Array.isArray(plugin.mcpServers) ? plugin.mcpServers.filter((entry): entry is string => typeof entry === "string") : [];
  const entries: Array<[string, Record<string, any>]> = [];

  for (const serverName of new Set([...legacyNames, ...Object.keys(legacyDefinitions)])) {
    const definition = legacyDefinitions[serverName] ?? configuredServers[serverName];
    if (!definition || typeof definition !== "object" || Array.isArray(definition)) continue;
    try {
      entries.push([serverName, normalizeMcpServerDefinition(definition)]);
    } catch {
      // Ignore malformed legacy entries.
    }
  }

  return Object.fromEntries(entries.sort(([left], [right]) => left.localeCompare(right)));
}

function normalizeMarketplaceRecord(marketplace: Record<string, any>): MarketplaceRecord {
  const repo = typeof marketplace.repo === "string" ? marketplace.repo : "";
  const derivedCheckoutPath = repo ? toScopedRelativePath(GLOBAL_SCOPE, marketplaceCheckoutPath(repo)) : "./claude-code-marketplaces/marketplace";

  return {
    name: typeof marketplace.name === "string" ? marketplace.name : path.basename(marketplaceCheckoutPath(repo || "marketplace")),
    repo,
    ref: typeof marketplace.ref === "string" ? marketplace.ref : undefined,
    checkoutPath: typeof marketplace.checkoutPath === "string" ? toScopedRelativePath(GLOBAL_SCOPE, marketplace.checkoutPath) : derivedCheckoutPath,
    commit: typeof marketplace.commit === "string" ? marketplace.commit : undefined,
    lastSyncedAt: typeof marketplace.lastSyncedAt === "string" ? marketplace.lastSyncedAt : undefined,
  };
}

function normalizePluginRecord(scope: InstallScope, plugin: Record<string, any>): PluginRecord {
  const promptPaths = normalizeStringArray(plugin.promptPaths)?.map((entry) => toScopedRelativePath(scope, entry));
  const agentFiles = normalizeStringArray(plugin.agentFiles)?.map((entry) => toScopedRelativePath(scope, entry));
  const mcpServers = normalizePluginMcpServers(scope, plugin);

  return {
    marketplace: typeof plugin.marketplace === "string" ? plugin.marketplace : "",
    name: typeof plugin.name === "string" ? plugin.name : "",
    enabled: plugin.enabled !== false,
    sourcePath: typeof plugin.sourcePath === "string" ? toScopedRelativePath(scope, plugin.sourcePath) : undefined,
    skillsPath: typeof plugin.skillsPath === "string" ? toScopedRelativePath(scope, plugin.skillsPath) : undefined,
    promptPaths,
    agentFiles,
    ...(Object.keys(mcpServers).length ? { mcpServers } : {}),
  };
}

function mergeMarketplaceRecords(local: MarketplaceRecord[], fromSettings: MarketplaceRecord[]): MarketplaceRecord[] {
  const marketplaces = new Map<string, MarketplaceRecord>();
  for (const marketplace of local) marketplaces.set(marketplace.name, marketplace);
  for (const marketplace of fromSettings) {
    const current = marketplaces.get(marketplace.name);
    marketplaces.set(marketplace.name, {
      ...current,
      ...marketplace,
      checkoutPath: current?.checkoutPath ?? marketplace.checkoutPath,
      commit: current?.commit,
      lastSyncedAt: current?.lastSyncedAt,
    });
  }
  return Array.from(marketplaces.values());
}

function mergePluginRecords(local: PluginRecord[], fromSettings: PluginRecord[]): PluginRecord[] {
  const plugins = new Map<string, PluginRecord>();
  const pluginKey = (plugin: PluginRecord): string => `${plugin.marketplace}::${plugin.name}`;
  for (const plugin of local) plugins.set(pluginKey(plugin), plugin);
  for (const plugin of fromSettings) {
    const key = pluginKey(plugin);
    const current = plugins.get(key);
    plugins.set(key, {
      ...current,
      ...plugin,
      sourcePath: current?.sourcePath ?? plugin.sourcePath,
      skillsPath: current?.skillsPath ?? plugin.skillsPath,
      promptPaths: current?.promptPaths ?? plugin.promptPaths,
      agentFiles: current?.agentFiles ?? plugin.agentFiles,
      mcpServers: current?.mcpServers ?? plugin.mcpServers,
    });
  }
  return Array.from(plugins.values());
}

function projectMarketplaceForSettings(marketplace: MarketplaceRecord): Record<string, any> {
  return {
    name: marketplace.name,
    repo: marketplace.repo,
    ...(marketplace.ref ? { ref: marketplace.ref } : {}),
  };
}

function projectPluginForSettings(plugin: PluginRecord): Record<string, any> {
  return { marketplace: plugin.marketplace, name: plugin.name, enabled: plugin.enabled };
}

function loadSettingsMarketplaces(): MarketplaceRecord[] {
  const settings = loadSettings(GLOBAL_SCOPE);
  const raw = settings[REGISTRY_KEY];
  return raw && Array.isArray(raw.marketplaces)
    ? raw.marketplaces.filter(isPlainRecord).map((entry: Record<string, any>) => normalizeMarketplaceRecord(entry))
    : [];
}

function loadSettingsPlugins(scope: InstallScope): PluginRecord[] {
  const settings = loadSettings(scope);
  const raw = settings[REGISTRY_KEY];
  return raw && Array.isArray(raw.plugins)
    ? raw.plugins.filter(isPlainRecord).map((entry: Record<string, any>) => normalizePluginRecord(scope, entry))
    : [];
}

function loadMarketplaceRegistry(): MarketplaceRecord[] {
  const localRaw = readJsonFile<Record<string, any>>(GLOBAL_SCOPE.registryPath, {});
  const local = Array.isArray(localRaw.marketplaces)
    ? localRaw.marketplaces.filter(isPlainRecord).map((entry: Record<string, any>) => normalizeMarketplaceRecord(entry))
    : [];
  return mergeMarketplaceRecords(local, loadSettingsMarketplaces());
}

function loadPluginRegistry(scope: InstallScope): PluginRecord[] {
  const localRaw = readJsonFile<Record<string, any>>(scope.registryPath, {});
  const local = Array.isArray(localRaw.plugins)
    ? localRaw.plugins.filter(isPlainRecord).map((entry: Record<string, any>) => normalizePluginRecord(scope, entry))
    : [];
  return mergePluginRecords(local, loadSettingsPlugins(scope));
}

function saveMarketplaceRegistry(marketplaces: MarketplaceRecord[]): void {
  const raw = readJsonFile<Record<string, any>>(GLOBAL_SCOPE.registryPath, {});
  writeJsonFile(GLOBAL_SCOPE.registryPath, { ...raw, marketplaces });
}

function savePluginRegistry(scope: InstallScope, plugins: PluginRecord[]): void {
  if (scope.kind === "global") {
    const raw = readJsonFile<Record<string, any>>(scope.registryPath, {});
    writeJsonFile(scope.registryPath, { ...raw, plugins });
    return;
  }
  writeJsonFile(scope.registryPath, { plugins });
}

function loadSettings(scope: InstallScope): Record<string, any> {
  return readJsonFile<Record<string, any>>(scope.settingsPath, {});
}

function saveSettings(scope: InstallScope, settings: Record<string, any>): void {
  writeJsonFile(scope.settingsPath, settings);
}

function patchRegistrySettings(settings: Record<string, any>, patch: Record<string, any>): void {
  const existing = isPlainRecord(settings[REGISTRY_KEY]) ? settings[REGISTRY_KEY] : {};
  settings[REGISTRY_KEY] = { ...existing, ...patch };
}

function ensureStringArray(settings: Record<string, any>, key: string): string[] {
  const existing = Array.isArray(settings[key]) ? settings[key].filter((v): v is string => typeof v === "string") : [];
  settings[key] = existing;
  return existing;
}

function addUnique(arr: string[], value: string): void {
  if (!arr.includes(value)) arr.push(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function detectMarketplaceManifest(root: string): string | null {
  const candidates = [
    path.join(root, ".claude-plugin", "marketplace.json"),
    path.join(root, "marketplace.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function readMarketplaceManifest(root: string): MarketplaceManifest {
  const manifestPath = detectMarketplaceManifest(root);
  if (!manifestPath) {
    throw new Error(`Could not find marketplace.json in ${root}`);
  }

  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as MarketplaceManifest;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid marketplace manifest at ${manifestPath}: ${message}`);
  }
}

function detectPluginManifest(root: string): string | null {
  const candidates = [
    path.join(root, ".claude-plugin", "plugin.json"),
    path.join(root, "plugin.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function readPluginManifest(root: string): ClaudePluginManifest {
  const manifestPath = detectPluginManifest(root);
  if (!manifestPath) return {};

  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as ClaudePluginManifest;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid plugin manifest at ${manifestPath}: ${message}`);
  }
}

function syncMarketplaceCheckout(repo: string, checkoutPath: string, ref?: string): void {
  ensureDir(MARKETPLACE_ROOT);

  if (fs.existsSync(path.join(checkoutPath, ".git"))) {
    execFileSync("git", ["-C", checkoutPath, "fetch", "--all", "--tags", "--prune"], { stdio: "pipe" });
    if (ref) {
      execFileSync("git", ["-C", checkoutPath, "checkout", ref], { stdio: "pipe" });
      execFileSync("git", ["-C", checkoutPath, "pull", "--ff-only"], { stdio: "pipe" });
    } else {
      execFileSync("git", ["-C", checkoutPath, "pull", "--ff-only"], { stdio: "pipe" });
    }
    return;
  }

  if (fs.existsSync(checkoutPath)) {
    fs.rmSync(checkoutPath, { recursive: true, force: true });
  }

  const cloneArgs = ref ? ["clone", "--depth", "1", "--branch", ref, repo, checkoutPath] : ["clone", repo, checkoutPath];
  execFileSync("git", cloneArgs, { stdio: "pipe" });
}

function readGitCommit(checkoutPath: string): string | undefined {
  try {
    return execFileSync("git", ["-C", checkoutPath, "rev-parse", "HEAD"], { encoding: "utf-8" }).trim();
  } catch {
    return undefined;
  }
}

function readGitBranch(checkoutPath: string): string | undefined {
  try {
    const branch = execFileSync("git", ["-C", checkoutPath, "rev-parse", "--abbrev-ref", "HEAD"], {
      encoding: "utf-8",
    }).trim();
    return branch === "HEAD" ? undefined : branch;
  } catch {
    return undefined;
  }
}

function findPluginSourcePath(marketplaceRoot: string, pluginName: string, manifest: MarketplaceManifest): string | null {
  for (const plugin of manifest.plugins ?? []) {
    if (plugin.name !== pluginName) continue;
    if (!plugin.source) continue;
    return path.resolve(marketplaceRoot, plugin.source);
  }
  return null;
}

function collectDirectoriesWithMarkdown(rootDir: string): string[] {
  const found = new Set<string>();

  function walk(dir: string): boolean {
    if (!fs.existsSync(dir)) return false;

    let hasMd = false;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const stats = fs.statSync(full);
          isDir = stats.isDirectory();
          isFile = stats.isFile();
        } catch {
          continue;
        }
      }

      if (isFile && entry.name.endsWith(".md")) {
        hasMd = true;
      } else if (isDir) {
        if (walk(full)) hasMd = true;
      }
    }

    if (hasMd) found.add(dir);
    return hasMd;
  }

  walk(rootDir);
  return Array.from(found.values()).sort();
}

function collectAgentFiles(rootDir: string): string[] {
  const files: string[] = [];

  function walk(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const stats = fs.statSync(full);
          isDir = stats.isDirectory();
          isFile = stats.isFile();
        } catch {
          continue;
        }
      }

      if (isFile && entry.name.endsWith(".md")) {
        files.push(full);
      } else if (isDir) {
        walk(full);
      }
    }
  }

  walk(rootDir);
  return files.sort();
}

function removeInstalledAgentFiles(scope: InstallScope, files: string[] | undefined): void {
  for (const file of files ?? []) {
    try {
      const resolved = resolveStoredPath(scope.rootDir, file);
      if (fs.existsSync(resolved)) fs.rmSync(resolved, { force: true });
    } catch {
      // best effort
    }
  }
}

function normalizeAgentName(input: string): string {
  const normalized = safeSlug(input);
  return normalized === "marketplace" ? "agent" : normalized;
}

function parseSimpleFrontmatter(content: string): { frontmatter: Record<string, string>; body: string } {
  if (!content.startsWith("---\n")) return { frontmatter: {}, body: content };
  const end = content.indexOf("\n---", 4);
  if (end < 0) return { frontmatter: {}, body: content };

  const frontmatter: Record<string, string> = {};
  const raw = content.slice(4, end).trim();
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    frontmatter[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
  }

  const bodyStart = content.indexOf("\n", end + 4);
  return { frontmatter, body: bodyStart >= 0 ? content.slice(bodyStart + 1) : "" };
}

function formatYamlString(value: string): string {
  return JSON.stringify(value);
}

function convertClaudeAgentForPiSubagents(filePath: string): string {
  const content = fs.readFileSync(filePath, "utf-8");
  const { frontmatter, body } = parseSimpleFrontmatter(content);
  const originalName = frontmatter.name || path.basename(filePath, ".md");
  const description = frontmatter.description || frontmatter.whenToUse || `Claude Code plugin agent imported from ${path.basename(filePath)}`;
  const model = frontmatter.model && frontmatter.model !== "inherit" ? frontmatter.model : undefined;

  const lines = [
    "---",
    `name: ${normalizeAgentName(originalName)}`,
    `description: ${formatYamlString(description)}`,
    ...(model ? [`model: ${model}`] : []),
    "systemPromptMode: append",
    "inheritProjectContext: true",
    "inheritSkills: true",
    "---",
    "",
  ];

  return `${lines.join("\n")}${body.replace(/^\s+/, "")}`;
}

function installAgentFiles(scope: InstallScope, pluginId: string, sourcePath: string): string[] {
  const agentsDir = path.join(sourcePath, "agents");
  if (!fs.existsSync(agentsDir)) return [];

  ensureDir(scope.agentsDir);
  const files = collectAgentFiles(agentsDir);
  const installed: string[] = [];

  for (const filePath of files) {
    const relative = path.relative(agentsDir, filePath).replace(/\\/g, "/");
    const flattened = relative.replace(/\//g, "--");
    const target = path.join(scope.agentsDir, `${pluginId}--${flattened}`);

    try {
      if (fs.existsSync(target)) fs.rmSync(target, { force: true });
      fs.writeFileSync(target, convertClaudeAgentForPiSubagents(filePath), "utf-8");
      installed.push(target);
    } catch {
      // Leave best-effort failures out of the installed list.
    }
  }

  return installed;
}

function upsertMarketplaceRecord(marketplaces: MarketplaceRecord[], record: MarketplaceRecord): void {
  const index = marketplaces.findIndex((entry) => entry.name === record.name);
  if (index >= 0) marketplaces[index] = record;
  else marketplaces.push(record);
}

function upsertPluginRecord(plugins: PluginRecord[], record: PluginRecord): void {
  const index = plugins.findIndex((entry) => entry.marketplace === record.marketplace && entry.name === record.name);
  if (index >= 0) plugins[index] = record;
  else plugins.push(record);
}

function formatPluginStatus(
  marketplaces: MarketplaceRecord[],
  scopedPlugins: Array<{ scope: InstallScope; plugins: PluginRecord[] }>,
): { status: string; lines: string[] } {
  const marketplaceCount = marketplaces.length;
  const enabledCount = scopedPlugins.reduce((sum, entry) => sum + entry.plugins.filter((p) => p.enabled).length, 0);
  const status = `${marketplaceCount} marketplace${marketplaceCount === 1 ? "" : "s"}, ${enabledCount} plugin${enabledCount === 1 ? "" : "s"}`;

  const lines: string[] = ["Installed marketplaces:"];
  if (marketplaces.length === 0) {
    lines.push("  (none)");
  } else {
    for (const marketplace of marketplaces) {
      lines.push(`  - ${marketplace.name}`);
      lines.push(`    repo: ${marketplace.repo}`);
      if (marketplace.ref) lines.push(`    ref: ${marketplace.ref}`);
      if (marketplace.commit) lines.push(`    commit: ${marketplace.commit}`);
    }
  }

  for (const { scope, plugins } of scopedPlugins) {
    lines.push("", `Installed plugins (${scope.kind}):`);
    if (plugins.length === 0) {
      lines.push("  (none)");
      continue;
    }
    for (const plugin of plugins) {
      lines.push(`  - ${plugin.name} (${plugin.marketplace})${plugin.enabled ? "" : " [disabled]"}`);
      if (plugin.sourcePath) lines.push(`    source: ${plugin.sourcePath}`);
      if (plugin.skillsPath) lines.push(`    skills: ${plugin.skillsPath}`);
      if (plugin.promptPaths?.length) lines.push(`    prompts: ${plugin.promptPaths.join(", ")}`);
      if (plugin.agentFiles?.length) lines.push(`    agents: ${plugin.agentFiles.length} file(s)`);
      const managedServers = plugin.mcpServers ? Object.keys(plugin.mcpServers).sort() : [];
      if (managedServers.length) lines.push(`    mcp: ${managedServers.join(", ")} (${scope.mcpConfigPath})`);
    }
  }

  return { status, lines };
}

function packagesInclude(settings: Record<string, any>, needle: string): boolean {
  return Array.isArray(settings.packages) && settings.packages.some((value: unknown) => typeof value === "string" && value.includes(needle));
}

function hasPiMcpAdapterInstalled(scope: InstallScope): boolean {
  if (packagesInclude(loadSettings(GLOBAL_SCOPE), "pi-mcp-adapter")) return true;
  return scope.kind === "project" && packagesInclude(loadSettings(scope), "pi-mcp-adapter");
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sameJson(left: unknown, right: unknown): boolean {
  return stableStringify(left) === stableStringify(right);
}

function resolvePluginRelativePath(pluginRoot: string, value: string): string {
  if (path.isAbsolute(value)) return value;
  return path.resolve(pluginRoot, value);
}

function normalizeStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, entry]) => typeof entry === "string") as Array<[string, string]>;
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.sort(([left], [right]) => left.localeCompare(right)));
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const normalized = value.filter((entry): entry is string => typeof entry === "string");
  return normalized.length ? normalized : undefined;
}

function normalizeMcpServerDefinition(entry: Record<string, any>, pluginRoot?: string): Record<string, any> {
  const normalized: Record<string, any> = {};

  if (typeof entry.url === "string") normalized.url = entry.url;

  if (typeof entry.command === "string") {
    const command = pluginRoot && (entry.command.startsWith(".") || entry.command.includes("/"))
      ? resolvePluginRelativePath(pluginRoot, entry.command)
      : entry.command;
    normalized.command = command;
  }

  const args = normalizeStringArray(entry.args)?.map((arg) => (
    pluginRoot && (arg.startsWith("./") || arg.startsWith("../")) ? resolvePluginRelativePath(pluginRoot, arg) : arg
  ));
  if (args?.length) normalized.args = args;

  const env = normalizeStringRecord(entry.env);
  if (env) normalized.env = env;

  if (typeof entry.cwd === "string") {
    normalized.cwd = pluginRoot ? resolvePluginRelativePath(pluginRoot, entry.cwd) : entry.cwd;
  }

  const headers = normalizeStringRecord(entry.headers);
  if (headers) normalized.headers = headers;

  if (entry.auth === false || entry.auth === "oauth" || entry.auth === "bearer") normalized.auth = entry.auth;
  if (typeof entry.bearerToken === "string") normalized.bearerToken = entry.bearerToken;
  if (typeof entry.bearerTokenEnv === "string") normalized.bearerTokenEnv = entry.bearerTokenEnv;
  if (entry.oauth === false || (entry.oauth && typeof entry.oauth === "object" && !Array.isArray(entry.oauth))) normalized.oauth = entry.oauth;
  if (entry.lifecycle === "keep-alive" || entry.lifecycle === "lazy" || entry.lifecycle === "eager") normalized.lifecycle = entry.lifecycle;
  if (typeof entry.idleTimeout === "number") normalized.idleTimeout = entry.idleTimeout;
  if (typeof entry.exposeResources === "boolean") normalized.exposeResources = entry.exposeResources;
  if (typeof entry.directTools === "boolean") normalized.directTools = entry.directTools;
  else if (Array.isArray(entry.directTools)) normalized.directTools = entry.directTools.filter((value): value is string => typeof value === "string");

  const excludeTools = normalizeStringArray(entry.excludeTools);
  if (excludeTools?.length) normalized.excludeTools = excludeTools;
  if (typeof entry.debug === "boolean") normalized.debug = entry.debug;

  if (!normalized.url && !normalized.command) {
    throw new Error("MCP server entry must define either url or command");
  }

  return normalized;
}

function getMcpServersObject(raw: Record<string, any>): Record<string, Record<string, any>> {
  const current = raw.mcpServers;
  if (!current || typeof current !== "object" || Array.isArray(current)) return {};
  return current as Record<string, Record<string, any>>;
}

function isServerManagedByAnotherPlugin(plugins: PluginRecord[], currentPlugin: PluginRecord | undefined, serverName: string): boolean {
  return plugins.some((plugin) => {
    if (!plugin.enabled) return false;
    if (currentPlugin && plugin.marketplace === currentPlugin.marketplace && plugin.name === currentPlugin.name) return false;
    return Boolean(plugin.mcpServers?.[serverName]);
  });
}

function syncPluginMcpServers(
  scope: InstallScope,
  plugins: PluginRecord[],
  currentPlugin: PluginRecord | undefined,
  pluginRoot: string,
  serverEntries: Record<string, Record<string, any>> | undefined,
): McpSyncResult {
  const raw = readJsonObject(scope.mcpConfigPath);
  const existingServers = getMcpServersObject(raw);
  const nextServers: Record<string, Record<string, any>> = { ...existingServers };
  const definitions: Record<string, Record<string, any>> = {};
  const added: string[] = [];
  const updated: string[] = [];
  const reused: string[] = [];
  const removed: string[] = [];
  const conflicts: string[] = [];
  const currentPluginServers = currentPlugin?.mcpServers ?? {};

  for (const [serverName, definition] of Object.entries(serverEntries ?? {})) {
    const desired = normalizeMcpServerDefinition(definition, pluginRoot);
    definitions[serverName] = desired;

    const current = existingServers[serverName];
    const currentNormalized = current ? normalizeMcpServerDefinition(current) : undefined;
    const previousManaged = currentPluginServers[serverName];

    if (!current) {
      nextServers[serverName] = desired;
      added.push(serverName);
      continue;
    }

    if (sameJson(currentNormalized, desired)) {
      reused.push(serverName);
      continue;
    }

    if (previousManaged && sameJson(currentNormalized, previousManaged)) {
      nextServers[serverName] = desired;
      updated.push(serverName);
      continue;
    }

    conflicts.push(serverName);
  }

  for (const [serverName, previousManaged] of Object.entries(currentPluginServers)) {
    if (definitions[serverName]) continue;
    if (isServerManagedByAnotherPlugin(plugins, currentPlugin, serverName)) continue;

    const current = existingServers[serverName];
    const currentNormalized = current ? normalizeMcpServerDefinition(current) : undefined;
    if (currentNormalized && sameJson(currentNormalized, previousManaged)) {
      delete nextServers[serverName];
      removed.push(serverName);
    }
  }

  if (!sameJson(existingServers, nextServers)) {
    raw.mcpServers = nextServers;
    writeJsonFile(scope.mcpConfigPath, raw);
  }

  return { added, updated, reused, removed, conflicts, definitions };
}

async function handleMarketplaceAdd(args: string[], ctx: ExtensionCommandContext): Promise<void> {
  const target = args[0];
  if (!target) {
    ctx.ui.notify("Usage: /cc-plugin marketplace add <github-repo>", "warning");
    return;
  }

  const { repo, ref } = repoToUrl(target);
  const checkoutPath = marketplaceCheckoutPath(repo);
  const marketplaceName = path.basename(checkoutPath);

  ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("accent", `⬇ Installing marketplace ${repo}...`));

  try {
    syncMarketplaceCheckout(repo, checkoutPath, ref);
    const commit = readGitCommit(checkoutPath);
    const branch = readGitBranch(checkoutPath);
    const marketplaces = loadMarketplaceRegistry();

    upsertMarketplaceRecord(marketplaces, {
      name: marketplaceName,
      repo,
      ref: ref ?? branch,
      checkoutPath: toScopedRelativePath(GLOBAL_SCOPE, checkoutPath),
      commit,
      lastSyncedAt: new Date().toISOString(),
    });

    saveMarketplaceRegistry(marketplaces);
    const settings = loadSettings(GLOBAL_SCOPE);
    patchRegistrySettings(settings, { marketplaces: marketplaces.map(projectMarketplaceForSettings) });
    saveSettings(GLOBAL_SCOPE, settings);

    ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("success", `✓ Installed marketplace ${repo}`));
    ctx.ui.notify(
      `Added marketplace ${repo}\nCheckout: ${checkoutPath}${commit ? `\nCommit: ${commit}` : ""}`,
      "info",
    );

    // Clear our own status before reload() replaces/invalidates ctx — the
    // extension must not touch ctx again after that call.
    await sleep(600);
    ctx.ui.setStatus("cc-plugin", undefined);
    await ctx.reload();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.ui.notify(`Failed to add marketplace: ${message}`, "error");
    ctx.ui.setStatus("cc-plugin", undefined);
  }
}

async function handleInstall(pluginName: string, local: boolean, ctx: ExtensionCommandContext): Promise<void> {
  const scope = resolveInstallScope(local, ctx.cwd);
  const scopeLabel = scope.kind === "project" ? " (project-local)" : "";

  const marketplaces = loadMarketplaceRegistry();
  if (marketplaces.length === 0) {
    ctx.ui.notify("No marketplaces have been added yet", "warning");
    return;
  }

  ensureDir(scope.rootDir);
  ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("accent", `⬇ Installing plugin ${pluginName}${scopeLabel}...`));

  for (const marketplace of marketplaces) {
    try {
      const checkoutPath = resolveStoredPath(GLOBAL_SCOPE.rootDir, marketplace.checkoutPath);
      const manifest = readMarketplaceManifest(checkoutPath);
      const sourcePath = findPluginSourcePath(checkoutPath, pluginName, manifest);
      if (!sourcePath) continue;

      const pluginId = `${marketplace.name}--${pluginName}`.replace(/[^a-zA-Z0-9._-]+/g, "-");
      const plugins = loadPluginRegistry(scope);
      const existingPlugin = plugins.find(
        (entry) => entry.marketplace === marketplace.name && entry.name === pluginName,
      );
      removeInstalledAgentFiles(scope, existingPlugin?.agentFiles);

      const pluginManifest = readPluginManifest(sourcePath);
      const settings = loadSettings(scope);
      const skills = ensureStringArray(settings, "skills");
      const prompts = ensureStringArray(settings, "prompts");

      const skillPath = path.join(sourcePath, "skills");
      if (fs.existsSync(skillPath)) {
        addUnique(skills, toScopedRelativePath(scope, skillPath));
      }

      const commandsPath = path.join(sourcePath, "commands");
      if (fs.existsSync(commandsPath)) {
        for (const promptDir of collectDirectoriesWithMarkdown(commandsPath)) {
          addUnique(prompts, toScopedRelativePath(scope, promptDir));
        }
      }

      const promptsPath = path.join(sourcePath, "prompts");
      if (fs.existsSync(promptsPath)) {
        for (const promptDir of collectDirectoriesWithMarkdown(promptsPath)) {
          addUnique(prompts, toScopedRelativePath(scope, promptDir));
        }
      }

      const agentFiles = installAgentFiles(scope, pluginId, sourcePath);
      const mcpSync = syncPluginMcpServers(scope, plugins, existingPlugin, sourcePath, pluginManifest.mcpServers);

      upsertPluginRecord(plugins, {
        marketplace: marketplace.name,
        name: pluginName,
        enabled: true,
        sourcePath: toScopedRelativePath(scope, sourcePath),
        skillsPath: fs.existsSync(skillPath) ? toScopedRelativePath(scope, skillPath) : undefined,
        promptPaths: [
          ...(fs.existsSync(commandsPath) ? collectDirectoriesWithMarkdown(commandsPath).map((dir) => toScopedRelativePath(scope, dir)) : []),
          ...(fs.existsSync(promptsPath) ? collectDirectoriesWithMarkdown(promptsPath).map((dir) => toScopedRelativePath(scope, dir)) : []),
        ],
        agentFiles: agentFiles.map((file) => toScopedRelativePath(scope, file)),
        mcpServers: mcpSync.definitions,
      });

      savePluginRegistry(scope, plugins);
      patchRegistrySettings(settings, { plugins: plugins.map(projectPluginForSettings) });
      saveSettings(scope, settings);

      const lines = [
        `Installed plugin ${pluginName} from ${marketplace.repo}${scopeLabel}`,
        `Location: ${scope.rootDir}`,
        ...(agentFiles.length ? [`Imported ${agentFiles.length} agent file(s)`] : []),
      ];

      if (Object.keys(mcpSync.definitions).length > 0) {
        lines.push(`Synced MCP config: ${scope.mcpConfigPath}`);
        if (mcpSync.added.length) lines.push(`Added MCP servers: ${mcpSync.added.join(", ")}`);
        if (mcpSync.updated.length) lines.push(`Updated MCP servers: ${mcpSync.updated.join(", ")}`);
        if (mcpSync.reused.length) lines.push(`Reused MCP servers: ${mcpSync.reused.join(", ")}`);
        if (mcpSync.removed.length) lines.push(`Removed MCP servers: ${mcpSync.removed.join(", ")}`);
        if (mcpSync.conflicts.length) lines.push(`Left existing MCP config untouched for: ${mcpSync.conflicts.join(", ")}`);
        if (!hasPiMcpAdapterInstalled(scope)) {
          lines.push("pi-mcp-adapter is not installed; install npm:pi-mcp-adapter to use these MCP servers in Pi.");
        }
      }

      if (scope.kind === "project" && !ctx.isProjectTrusted()) {
        lines.push("⚠ This project isn't trusted yet — run /trust (or restart pi here) for these resources to load.");
      }

      ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("success", `✓ Installed plugin ${pluginName}${scopeLabel}`));
      ctx.ui.notify(lines.join("\n"), "info");

      // Clear our own status before reload() replaces/invalidates ctx — the
      // extension must not touch ctx again after that call.
      await sleep(600);
      ctx.ui.setStatus("cc-plugin", undefined);
      await ctx.reload();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Failed to install ${pluginName} from ${marketplace.name}: ${message}`, "warning");
    }
  }

  ctx.ui.notify(`Plugin not found in any added marketplace: ${pluginName}`, "error");
  ctx.ui.setStatus("cc-plugin", undefined);
}

async function handleUninstall(pluginName: string, local: boolean, ctx: ExtensionCommandContext): Promise<void> {
  const scope = resolveInstallScope(local, ctx.cwd);
  const scopeLabel = scope.kind === "project" ? " (project-local)" : "";

  const plugins = loadPluginRegistry(scope);
  const matches = plugins.filter((plugin) => plugin.name === pluginName);
  if (matches.length === 0) {
    const otherScope = local ? "global" : "project-local";
    ctx.ui.notify(
      `Plugin not installed in this scope${scopeLabel}: ${pluginName}\n(Hint: /cc-plugin uninstall is scoped — try /cc-plugin uninstall ${pluginName}${local ? "" : " --local"} for the ${otherScope} install.)`,
      "error",
    );
    ctx.ui.setStatus("cc-plugin", undefined);
    return;
  }

  const remaining = plugins.filter(
    (plugin) => !matches.some((match) => match.marketplace === plugin.marketplace && match.name === plugin.name),
  );

  ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("accent", `⬇ Uninstalling plugin ${pluginName}${scopeLabel}...`));

  try {
    // 1. Imported subagent files.
    let agentFileCount = 0;
    for (const plugin of matches) {
      agentFileCount += plugin.agentFiles?.length ?? 0;
      removeInstalledAgentFiles(scope, plugin.agentFiles);
    }

    // 2. Skills/prompts entries in settings.json — only reclaim entries no
    //    remaining plugin still references (installs dedupe via addUnique).
    const settings = loadSettings(scope);
    const referencedByRemaining = new Set<string>();
    for (const plugin of remaining) {
      if (plugin.skillsPath) referencedByRemaining.add(plugin.skillsPath);
      for (const prompt of plugin.promptPaths ?? []) referencedByRemaining.add(prompt);
    }
    const ownPaths = new Set<string>();
    for (const plugin of matches) {
      if (plugin.skillsPath) ownPaths.add(plugin.skillsPath);
      for (const prompt of plugin.promptPaths ?? []) ownPaths.add(prompt);
    }
    const reclaimable = [...ownPaths].filter((entry) => !referencedByRemaining.has(entry));
    const readStringArray = (key: string): string[] =>
      Array.isArray(settings[key]) ? settings[key].filter((v): v is string => typeof v === "string") : [];
    const skills = readStringArray("skills");
    const prompts = readStringArray("prompts");
    const filteredSkills = skills.filter((entry) => !reclaimable.includes(entry));
    const filteredPrompts = prompts.filter((entry) => !reclaimable.includes(entry));
    if (filteredSkills.length !== skills.length) settings.skills = filteredSkills;
    if (filteredPrompts.length !== prompts.length) settings.prompts = filteredPrompts;

    // 3. MCP servers this plugin owns — leave servers managed by other
    //    plugins, or whose current config no longer matches what was
    //    installed, untouched.
    const rawMcp = readJsonObject(scope.mcpConfigPath);
    const servers = getMcpServersObject(rawMcp);
    const removedMcp: string[] = [];
    const keptMcp: string[] = [];
    let mcpChanged = false;
    for (const plugin of matches) {
      for (const [serverName, previousManaged] of Object.entries(plugin.mcpServers ?? {})) {
        if (keptMcp.includes(serverName) || removedMcp.includes(serverName)) continue;
        if (isServerManagedByAnotherPlugin(remaining, plugin, serverName)) {
          keptMcp.push(serverName);
          continue;
        }
        const current = servers[serverName];
        const currentNormalized = current ? normalizeMcpServerDefinition(current) : undefined;
        if (currentNormalized && sameJson(currentNormalized, previousManaged)) {
          delete servers[serverName];
          removedMcp.push(serverName);
          mcpChanged = true;
        } else {
          keptMcp.push(serverName);
        }
      }
    }
    if (mcpChanged) {
      rawMcp.mcpServers = servers;
      writeJsonFile(scope.mcpConfigPath, rawMcp);
    }

    // 4. Drop the plugin records from the registry file and settings.json.
    savePluginRegistry(scope, remaining);
    patchRegistrySettings(settings, { plugins: remaining.map(projectPluginForSettings) });
    saveSettings(scope, settings);

    const lines = [
      `Uninstalled plugin ${pluginName}${scopeLabel}`,
      `Location: ${scope.rootDir}`,
      ...(agentFileCount ? [`Removed ${agentFileCount} agent file(s)`] : []),
    ];
    if (removedMcp.length) lines.push(`Removed MCP servers: ${removedMcp.join(", ")}`);
    if (keptMcp.length) lines.push(`Kept MCP servers (managed elsewhere or modified): ${keptMcp.join(", ")}`);
    lines.push("Marketplace checkout was left in place.");

    ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("success", `✓ Uninstalled plugin ${pluginName}${scopeLabel}`));
    ctx.ui.notify(lines.join("\n"), "info");

    // Clear our own status before reload() replaces/invalidates ctx — the
    // extension must not touch ctx again after that call.
    await sleep(600);
    ctx.ui.setStatus("cc-plugin", undefined);
    await ctx.reload();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.ui.notify(`Failed to uninstall ${pluginName}: ${message}`, "error");
    ctx.ui.setStatus("cc-plugin", undefined);
  }
}

export default function (pi: ExtensionAPI): void {
  ensureDir(MARKETPLACE_ROOT);
  ensureDir(GLOBAL_SCOPE.agentsDir);

  pi.registerCommand("cc-plugin", {
    description: "Manage Claude Code marketplaces and plugins",
    handler: async (args, ctx) => {
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      const [top, sub, ...rest] = tokens;

      if (!top || top === "status") {
        const marketplaces = loadMarketplaceRegistry();
        const projectScope = resolveProjectScope(ctx.cwd);
        const summary = formatPluginStatus(marketplaces, [
          { scope: GLOBAL_SCOPE, plugins: loadPluginRegistry(GLOBAL_SCOPE) },
          { scope: projectScope, plugins: loadPluginRegistry(projectScope) },
        ]);
        ctx.ui.setStatus("cc-plugin", ctx.ui.theme.fg("accent", `🔌 ${summary.status}`));
        ctx.ui.notify(["cc-plugin status", "", ...summary.lines].join("\n"), "info");
        return;
      }

      if (top === "marketplace" && sub === "add") {
        await handleMarketplaceAdd(rest, ctx);
        return;
      }

      if (top === "install") {
        const installTokens = [sub, ...rest].filter(Boolean);
        const local = installTokens.includes("--local");
        const pluginName = installTokens.find((token) => token !== "--local");
        if (!pluginName) {
          ctx.ui.notify("Usage: /cc-plugin install <plugin-name> [--local]", "warning");
          return;
        }
        await handleInstall(pluginName, local, ctx);
        return;
      }

      if (top === "uninstall" || top === "remove") {
        const uninstallTokens = [sub, ...rest].filter(Boolean);
        const local = uninstallTokens.includes("--local");
        const name = uninstallTokens.find((token) => token !== "--local");
        if (!name) {
          ctx.ui.notify("Usage: /cc-plugin uninstall <plugin-name> [--local]", "warning");
          return;
        }
        await handleUninstall(name, local, ctx);
        return;
      }

      ctx.ui.notify(
        "Unsupported cc-plugin command. Try:\n  /cc-plugin\n  /cc-plugin status\n  /cc-plugin marketplace add <github-repo>\n  /cc-plugin install <plugin-name> [--local]\n  /cc-plugin uninstall <plugin-name> [--local]",
        "warning",
      );
    },
  });
}
