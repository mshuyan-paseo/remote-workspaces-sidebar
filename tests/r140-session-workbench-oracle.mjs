/**
 * R140 r2 — load the REAL session-workbench v0.7.4 choices contract as a
 * cross-repo oracle, without adding any dependency or writing into that repo.
 *
 * Resolution: the oracle file keeps its real `zod` / `@getpaseo/plugin`
 * imports; while importing it we temporarily redirect ONLY those bare
 * specifiers to this repo's installed devDependencies (zod 4.6.7 and
 * @getpaseo/plugin 0.22.4). No file is copied or modified, and the hook is
 * deregistered immediately after the module graph is loaded.
 *
 * A real checkout is located through SESSION_WORKBENCH_ROOT /
 * SESSION_WORKBENCH_DIR (or a `../session-workbench` sibling). Callers must
 * still run every deterministic contract counterexample when it is absent;
 * this module returns `available: false` instead of failing or skipping.
 */
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO_PACKAGE_URL = pathToFileURL(join(REPO_ROOT, "package.json")).href;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function candidateRoots() {
  const roots = [];
  for (const value of [process.env.SESSION_WORKBENCH_ROOT, process.env.SESSION_WORKBENCH_DIR]) {
    if (typeof value === "string" && value.trim().length > 0) roots.push(resolve(value.trim()));
  }
  roots.push(resolve(REPO_ROOT, "../session-workbench"));
  roots.push(resolve(REPO_ROOT, "../_refs/session-workbench"));
  return [...new Set(roots)];
}

async function load() {
  const zodPkg = readJson(join(REPO_ROOT, "node_modules", "zod", "package.json"));
  if (zodPkg?.version !== "4.6.7") {
    return { available: false, reason: `local zod is ${String(zodPkg?.version)}, expected 4.6.7` };
  }
  let lastReason = "no session-workbench checkout configured (set SESSION_WORKBENCH_ROOT)";
  for (const root of candidateRoots()) {
    const choicesPath = join(root, "shared", "choices.ts");
    if (!existsSync(choicesPath)) {
      lastReason = `choices.ts not found under ${root}`;
      continue;
    }
    const pkg = readJson(join(root, "package.json"));
    if (pkg?.version !== "0.7.4") {
      lastReason = `found ${root} but package version is ${String(pkg?.version)}, expected 0.7.4`;
      continue;
    }
    let hook;
    try {
      hook = registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === "zod" || specifier === "@getpaseo/plugin" || specifier.startsWith("@getpaseo/plugin/")) {
            return nextResolve(specifier, { ...context, parentURL: REPO_PACKAGE_URL });
          }
          return nextResolve(specifier, context);
        },
      });
      const mod = await import(pathToFileURL(choicesPath).href);
      if (typeof mod.choicesDocSchema?.safeParse !== "function"
        || typeof mod.summarizePendingChoices !== "function"
        || typeof mod.listActiveChoiceCardIds !== "function") {
        lastReason = `choices.ts under ${root} did not export the expected v0.7.4 contract functions`;
        continue;
      }
      return {
        available: true,
        root,
        version: pkg.version,
        zodVersion: zodPkg.version,
        choicesDocSchema: mod.choicesDocSchema,
        storedChoiceCardSchema: mod.storedChoiceCardSchema,
        summarizePendingChoices: mod.summarizePendingChoices,
        listActiveChoiceCardIds: mod.listActiveChoiceCardIds,
      };
    } catch (error) {
      lastReason = `failed to load ${choicesPath}: ${error?.message ?? String(error)}`;
    } finally {
      hook?.deregister?.();
      hook?.stop?.();
    }
  }
  return { available: false, reason: lastReason };
}

export const SESSION_WORKBENCH_ORACLE = await load();
