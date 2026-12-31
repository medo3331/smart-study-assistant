/**
 * Resolve hook so `node --experimental-strip-types` can load the repo's
 * extensionless relative TS imports (Next resolves them fine; bare Node ESM
 * needs an explicit ".ts"). Also tries "<dir>/index.ts" so barrel folders
 * like lib/ai/tasks work in tests too.
 * Additionally supports the repo's "@/*" path alias (maps to the repo root).
 * Test infrastructure only — never imported by app code.
 */
import { resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const hookDir = fileURLToPath(new URL(".", import.meta.url)); // .../scripts/lib/
const repoRoot = resolvePath(hookDir, "..", "..");

export async function resolve(specifier, context, next) {
  // Stub "server-only" for tests (it throws outside React Server Components).
  if (specifier === "server-only") {
    return { url: "data:text/javascript,export default {};", shortCircuit: true };
  }
  // Path alias: "@/*" → repoRoot/*
  if (specifier.startsWith("@/")) {
    const rel = specifier.slice(2); // e.g. "lib/supabase/admin"
    const base = resolvePath(repoRoot, rel);
    const candidates = [base, `${base}.ts`, `${base}/index.ts`];
    for (const candidate of candidates) {
      try {
        return await next(pathToFileURL(candidate).href, context);
      } catch {
        // try the next candidate
      }
    }
  }
  try {
    return await next(specifier, context);
  } catch (error) {
    const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
    if (isRelative && (error?.code === "ERR_MODULE_NOT_FOUND" || error?.code === "ERR_UNSUPPORTED_DIR_IMPORT")) {
      try {
        return await next(`${specifier}.ts`, context);
      } catch {
        // fall through to the index attempt
      }
      try {
        return await next(`${specifier}/index.ts`, context);
      } catch {
        // fall through
      }
    }
    throw error;
  }
}
