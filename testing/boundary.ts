// The kit's own files as text, and what they import: for the test that the kit
// stands alone, and for a course's test that none of its ids are in the kit.

/** Every text file of the kit, by its path inside it. */
export function kitFiles(): Record<string, string> {
  const raw = import.meta.glob<string>(
    ["../*.{ts,mts,mjs,json,md}", "../{src,testing,tests,harness,fixture}/**/*.{ts,tsx,mjs,css,html}"],
    { query: "?raw", import: "default", eager: true },
  );
  // A path in this folder comes as "./x".
  return Object.fromEntries(Object.entries(raw).map(([path, text]) => [path.startsWith("./") ? `testing/${path.slice(2)}` : path.replace(/^\.\.\//, ""), text]));
}

export interface Import {
  /** As written. */
  from: string;
  /** Where a relative import leads, inside the kit ("../x" when it leaves it); otherwise as written. */
  path: string;
}

const IMPORT = /(?:^|[;\n]\s*)(?:import|export)\s(?:[^"'`;]*?\sfrom\s*)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']|@import\s+(?:url\()?["']([^"']+)["']/g;

/** What one file imports. */
export function importsOf(file: string, text: string): Import[] {
  return [...text.matchAll(IMPORT)].map((m) => {
    const from = (m[1] ?? m[2] ?? m[3])!;
    if (!from.startsWith(".")) return { from, path: from };
    const parts = file.split("/").slice(0, -1);
    for (const p of from.split("/")) {
      if (p === "..") parts.length && parts.at(-1) !== ".." ? parts.pop() : parts.push("..");
      else if (p !== ".") parts.push(p);
    }
    return { from, path: parts.join("/") };
  });
}

/** The imports that lead out of the kit to something that is not one of `packages` (or of Node). */
export function outsideImports(files: Readonly<Record<string, string>>, packages: readonly string[]): string[] {
  return Object.entries(files).flatMap(([file, text]) =>
    /\.(ts|tsx|mts|mjs|css)$/.test(file)
      ? importsOf(file, text)
          .filter(({ from, path }) => (from.startsWith(".") ? path.startsWith("..") : !from.startsWith("node:") && !packages.some((p) => from === p || from.startsWith(`${p}/`))))
          .map(({ from }) => `${file}: ${from}`)
      : [],
  );
}
