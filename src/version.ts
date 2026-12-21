import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

declare const __dirname: string | undefined;

export const FALLBACK_VERSION = "0.29.1";

function moduleDirectory(importMetaUrl?: string): string {
  if (typeof importMetaUrl === "string" && importMetaUrl.trim()) {
    try {
      return path.dirname(fileURLToPath(importMetaUrl));
    } catch {
      // Bundled entrypoints can have a non-file module URL.
    }
  }
  return typeof __dirname === "string" && __dirname ? __dirname : process.cwd();
}

function* ancestors(startDir: string) {
  let dir = startDir;
  for (let depth = 0; depth < 10; depth++) {
    yield dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

export function resolvePackageVersion(importMetaUrl?: string): string {
  const injected =
    typeof process !== "undefined" && typeof process.env.SUMMARIZE_VERSION === "string"
      ? process.env.SUMMARIZE_VERSION.trim()
      : "";
  if (injected.length > 0) return injected;

  const startDir = moduleDirectory(importMetaUrl);
  for (const dir of ancestors(startDir)) {
    const candidate = path.join(dir, "package.json");
    try {
      const raw = fs.readFileSync(candidate, "utf8");
      const json = JSON.parse(raw) as { version?: unknown } | null;
      if (json && typeof json.version === "string" && json.version.trim().length > 0) {
        return json.version.trim();
      }
    } catch {
      // Continue past missing or malformed manifests.
    }
  }

  return FALLBACK_VERSION;
}

function truncateSha(sha: string): string {
  return sha.trim().slice(0, 8);
}

function readShortSha(filePath: string): string | null {
  try {
    const sha = truncateSha(fs.readFileSync(filePath, "utf8"));
    return sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

function resolveGitCommonDir(gitDir: string): string {
  try {
    const raw = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
    if (raw) return path.isAbsolute(raw) ? raw : path.resolve(gitDir, raw);
  } catch {
    // A normal checkout stores refs directly under its Git directory.
  }

  return gitDir;
}

function resolveGitRef(gitDir: string, ref: string): string | null {
  const directSha = readShortSha(path.join(gitDir, ref));
  if (directSha) return directSha;

  const commonDir = resolveGitCommonDir(gitDir);
  if (commonDir !== gitDir) {
    const commonSha = readShortSha(path.join(commonDir, ref));
    if (commonSha) return commonSha;
  }

  const packedRefsPaths =
    commonDir === gitDir
      ? [path.join(gitDir, "packed-refs")]
      : [path.join(gitDir, "packed-refs"), path.join(commonDir, "packed-refs")];
  for (const packedRefsPath of packedRefsPaths) {
    try {
      const packed = fs.readFileSync(packedRefsPath, "utf8");
      const lines = packed.split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith("#") || line.startsWith("^")) continue;
        const [shaRaw, refName] = line.split(" ");
        if (refName?.trim() === ref) {
          const sha = truncateSha(shaRaw ?? "");
          if (sha.length > 0) return sha;
        }
      }
    } catch {
      // A worktree can have packed refs only in the common directory.
    }
  }

  return null;
}

function resolveGitShaFromGitDir(gitDir: string): string | null {
  const headPath = path.join(gitDir, "HEAD");
  let head = "";
  try {
    head = fs.readFileSync(headPath, "utf8").trim();
  } catch {
    return null;
  }

  if (!head) return null;
  if (!head.startsWith("ref:")) {
    return truncateSha(head);
  }

  const ref = head.replace(/^ref:\s*/i, "").trim();
  if (!ref) return null;
  return resolveGitRef(gitDir, ref);
}

function statIfReadable(file: string) {
  try {
    return fs.statSync(file, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

export function resolveGitSha(importMetaUrl?: string): string | null {
  const injected =
    typeof process !== "undefined" && typeof process.env.SUMMARIZE_GIT_SHA === "string"
      ? process.env.SUMMARIZE_GIT_SHA.trim()
      : "";
  if (injected.length > 0) return truncateSha(injected);

  const startDir = moduleDirectory(importMetaUrl);

  for (const dir of ancestors(startDir)) {
    const dotGit = path.join(dir, ".git");
    const stat = statIfReadable(dotGit);
    if (stat?.isDirectory()) {
      const sha = resolveGitShaFromGitDir(dotGit);
      if (sha) return sha;
    } else if (stat?.isFile()) {
      try {
        const pointer = fs
          .readFileSync(dotGit, "utf8")
          .match(/gitdir:\s*(.+)\s*$/i)?.[1]
          ?.trim();
        if (pointer) {
          const sha = resolveGitShaFromGitDir(path.resolve(dir, pointer));
          if (sha) return sha;
        }
      } catch {
        // An unreadable worktree pointer cannot supply a SHA.
      }
    }

    // A dependency must never report the Git SHA of its enclosing project.
    if (
      typeof importMetaUrl === "string" &&
      statIfReadable(path.join(dir, "package.json"))?.isFile()
    )
      break;
  }

  return null;
}

export function formatVersionLine(importMetaUrl?: string): string {
  const version = resolvePackageVersion(importMetaUrl);
  const sha = resolveGitSha(importMetaUrl);
  return sha ? `${version} (${sha})` : version;
}
