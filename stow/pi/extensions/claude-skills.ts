import { existsSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Adds Claude Code skill locations to Pi's normal resource discovery.
 *
 * Mirrors Pi's project `.agents/skills` behavior: scan the current directory
 * and ancestors, stopping at the Git worktree root (or filesystem root for a
 * non-Git directory). The `resources_discover` lifecycle event runs only
 * after Pi resolves project trust, so untrusted project skills remain gated.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function projectClaudeSkillPaths(cwd: string): string[] {
  const paths: string[] = [];
  let directory = resolve(cwd);

  while (true) {
    const skillsDirectory = join(directory, ".claude", "skills");
    if (isDirectory(skillsDirectory)) paths.push(skillsDirectory);

    // A worktree can represent its Git metadata as either a directory or file.
    if (existsSync(join(directory, ".git"))) break;

    const parent = dirname(directory);
    if (parent === directory || directory === parse(directory).root) break;
    directory = parent;
  }

  return paths;
}

export default function (pi: ExtensionAPI): void {
  pi.on("resources_discover", (event) => {
    const skillPaths = [join(homedir(), ".claude", "skills"), ...projectClaudeSkillPaths(event.cwd)]
      .filter(isDirectory);

    return { skillPaths: [...new Set(skillPaths)] };
  });
}
