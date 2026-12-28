// What a course gets when it installs the kit from GitHub, and what the public may read here.
import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import { kitFiles } from "../testing/boundary";

// testing/boundary.ts is asked for here: a file does not find itself.
const files: Record<string, string> = {
  ...kitFiles(),
  ...Object.fromEntries(
    Object.entries(import.meta.glob<string>(["../docs/**/*", "../.github/**/*", "../.gitignore", "../LICENSE", "../package-lock.json", "../testing/boundary.ts"], { query: "?raw", import: "default", eager: true })).map(([path, text]) => [path.slice(3), text]),
  ),
};

const shipped = (path: string) => path === "package.json" || pkg.files.some((f) => path === f || path.startsWith(`${f}/`));

describe("the package", () => {
  const targets = Object.values(pkg.exports).flatMap((x) => (typeof x === "string" ? [x] : Object.values(x))).map((x) => x.replace(/^\.\//, ""));

  it("has every entry point it names, and ships it", () => {
    expect(targets.length).toBeGreaterThan(10);
    expect(targets.filter((t) => !(t in files))).toEqual([]);
    expect(targets.filter((t) => !shipped(t))).toEqual([]);
  });
  it("ships whatever a shipped file imports", () => {
    const missing = Object.entries(files).flatMap(([file, text]) =>
      shipped(file) && /\.(ts|tsx|mjs)$/.test(file) ? [...text.matchAll(/from "(\.\.?\/[^"]+)"/g)].map((m) => new URL(m[1]!, `file:///${file}`).pathname.slice(1)).filter((p) => p !== "" && !shipped(p)).map((p) => `${file}: ${p}`) : [],
    );
    expect(missing).toEqual([]);
  });
  it("has no script that npm would run on an install from git", () => {
    // With one of these npm first installs all devDependencies in a temporary clone, in every course.
    expect(Object.keys(pkg.scripts).filter((s) => ["build", "prepare", "prepack", "preinstall", "install", "postinstall"].includes(s))).toEqual([]);
  });
});

describe("how a course gets the kit", () => {
  const readme = files["README.md"]!;
  const follow = files["docs/follow-kit.yml"]!;
  it("starts from a commit of main, not from a tag or a moving branch", () => {
    const installs = readme.split("\n").filter((l) => /npm install .*github:jobitaki\/course-kit/.test(l));
    expect(installs).toHaveLength(1);
    expect(installs[0]).toContain("#$(git ls-remote https://github.com/jobitaki/course-kit refs/heads/main | cut -f1)");
  });
  it("ships the workflow that the README has a course copy", () => {
    expect(shipped("docs/follow-kit.yml")).toBe(true);
    for (const page of ["README.md", "docs/updating-courses.md"]) expect(files[page], page).toContain("cp node_modules/@jobitaki/course-kit/docs/follow-kit.yml .github/workflows/");
    // The browser check at its end is the one of the README.
    expect(follow).toContain("node scripts/e2e.mjs\n");
    expect(readme).toContain("`scripts/e2e.mjs`:");
  });
  it("is told by the event that the course's workflow listens for", () => {
    expect(follow).toContain("types: [course-kit-updated]");
    expect(files[".github/workflows/notify-courses.yml"]).toContain("event_type=course-kit-updated");
  });
  it("is checked whole on every push, since every push goes on to the courses", () => {
    expect(files[".github/workflows/ci.yml"]).toContain("run: npm run check\n");
  });
});

describe("what is public", () => {
  // Put together from pieces where a pattern would find itself.
  const PRIVATE: Record<string, RegExp> = {
    "an email address": /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|edu|io|dev|gov|co)\b/i,
    "a path on someone's machine": new RegExp(["/ho" + "me/[a-z]", "/ro" + "ot/", "/Us" + "ers/[A-Za-z]", "C:\\\\+Us" + "ers", "/t" + "mp/[a-z]"].join("|")),
    "a key or a token": new RegExp(["sk-" + "[a-z]+-[\\w-]{8}", "gh[pousr]_" + "\\w{16}", "github_" + "pat_\\w", "AK" + "IA[0-9A-Z]{12}", "AI" + "za[\\w-]{20}", "xox" + "[abprs]-\\w", "npm_" + "\\w{30}", "-----BE" + "GIN", "eyJ" + "[\\w-]{20,}\\.eyJ"].join("|")),
    "a private session or page": new RegExp("claude\\.ai/(?:co" + "de/|cha" + "t/|public/|share/|artifacts?/)\\w"),
    "a note from the course it grew out of": new RegExp("PLAN" + "\\.md|EXTRACT" + "ING|\\bmile" + "stone \\d|\\bpackages/" + "kit\\b"),
  };
  it.each(Object.keys(PRIVATE))("has not %s in it", (what) => {
    const found = Object.entries(files).flatMap(([file, text]) => text.split("\n").flatMap((line, i) => (PRIVATE[what]!.test(line) ? [`${file}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])));
    expect(found).toEqual([]);
  });
  it("is looked at whole", () => {
    for (const f of ["README.md", "LICENSE", "package-lock.json", ".github/workflows/ci.yml", ".github/workflows/notify-courses.yml", "docs/updating-courses.md", "docs/follow-kit.yml", "tests/package.test.ts"]) expect(Object.keys(files)).toContain(f);
  });
});
