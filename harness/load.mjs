// The course as data, for a browser check that reads from the content what to click. The content is TypeScript, and so is the kit, which
// Node by itself does not read from node_modules: the build tool reads both.
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const CURRENT = fileURLToPath(new URL("../src/course/current.ts", import.meta.url));

/**
 * Starts the project's own Vite without a page. `load(path)` reads any module as Vite does: a file of the project ("/tests/fixtures/unit.ts", from its
 * root) or an entry of a package ("@jobitaki/course-kit/testing/samples"). What it gives is the module itself, functions and all. `close()` when done.
 */
export async function loadSource(config = {}) {
  const server = await createServer({ server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true }, ...config });
  return { load: (path) => server.ssrLoadModule(path), close: () => server.close() };
}

/** The same with the course installed that `entry` exports as `name`, so that the kit's functions can be asked about it. `units`: its units as plain data. */
export async function loadCourse({ entry = "/src/course.tsx", name = "course", ...config } = {}) {
  const { load, close } = await loadSource(config);
  const course = (await load(entry))[name];
  const { installCourse } = await load(CURRENT);
  installCourse(course);
  return { course, units: JSON.parse(JSON.stringify(course.units)), load, close };
}
