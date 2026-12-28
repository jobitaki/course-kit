// The Vite settings a course needs: one HTML file with everything in it, and
// the kit read as the TypeScript it is. Plain JavaScript, because a config is
// read by Node itself, which takes no TypeScript from node_modules.
//   import { courseConfig } from "@jobitaki/course-kit/vite";
//   export default defineConfig(courseConfig());
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

const KIT = "@jobitaki/course-kit";

/**
 * KaTeX's stylesheet lists each font as woff2, woff and ttf. Every browser that
 * can open an artifact reads woff2, so drop the other two before they are
 * inlined. The families no lesson uses (calligraphic, fraktur, sans serif and
 * script: \textsf is drawn in the page's own typeface) are dropped whole:
 * 11 embedded KaTeX fonts instead of 60. A course's browser check should render
 * every lesson and fail if any math asks for one of the dropped families.
 */
export function katexWoff2Only() {
  return {
    name: "katex-woff2-only",
    enforce: "pre",
    transform(code, id) {
      if (!/katex(\.min)?\.css/.test(id)) return null;
      return code
        .replace(/@font-face\{[^}]*KaTeX_(?:Caligraphic|Fraktur|SansSerif|Script)[^}]*\}/g, "")
        .replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("[^"]*"\)/g, "");
    },
  };
}

/** `test` is for Vitest: a file that installs the course (`installCourse`) goes into its `setupFiles`. */
export const courseConfig = ({ test = {}, ...more } = {}) => ({
  plugins: [katexWoff2Only(), react(), viteSingleFile()],
  build: { assetsInlineLimit: 100_000_000, cssCodeSplit: false },
  // Installed as a package, the kit is still source: it goes through Vite, and there is one copy of it.
  optimizeDeps: { exclude: [KIT] },
  ssr: { noExternal: [KIT] },
  // One core robustness test needs about five seconds by itself; leave room for a busy machine.
  // Vitest empties every stylesheet; one read as text (`?raw`, for `kitFiles`) is wanted as it is.
  test: { environment: "node", css: { include: [/\.css\?raw/] }, testTimeout: 30_000, server: { deps: { inline: [KIT] } }, ...test },
  ...more,
});
