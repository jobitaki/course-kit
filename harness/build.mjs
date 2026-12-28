// Builds a page the way a course is built, for a check that has no build yet.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { courseConfig } from "../vite.mjs";

/** Builds the page in `root` (a folder with an index.html) into a folder of its own. */
export async function buildPage(root) {
  const dist = mkdtempSync(join(tmpdir(), "course-page-"));
  const own = courseConfig();
  await build({ ...own, configFile: false, root, logLevel: "error", build: { ...own.build, outDir: dist, emptyOutDir: true } });
  return { dist, remove: () => rmSync(dist, { recursive: true, force: true }) };
}
