// The kit stands alone: it imports nothing from outside itself but packages, its centre knows no
// plug-in and no engine, and no course is named in it.
import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import { importsOf, kitFiles, outsideImports } from "../testing/boundary";

const files = kitFiles();
const names = Object.keys(files);
const packages = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.devDependencies)];

describe("the boundary of the kit", () => {
  it("is read whole", () => {
    expect(names.length).toBeGreaterThan(150);
    for (const f of ["src/mount.tsx", "src/app/App.tsx", "src/core/logic/check.ts", "src/styles.css", "harness/pool.mjs", "fixture/index.html", "vite.mjs"]) expect(files[f]?.length, f).toBeGreaterThan(100);
  });

  it("finds an import that leaves the kit", () => {
    const at = (text: string) => outsideImports({ "src/app/x.ts": text }, ["katex"]);
    expect(at('import { a } from "../../../../src/content/units";')).toHaveLength(1);
    expect(at('import "../../../x.css";')).toHaveLength(1);
    expect(at(`const a = await import(${'"lodash"'});`)).toHaveLength(1);
    expect(at('export * from "@jobitaki/course-kit";')).toHaveLength(1);
    expect(at('import type {\n  A,\n} from "somewhere";')).toHaveLength(1);
    expect(at('import katex from "katex"; import "katex/dist/katex.min.css"; import { b } from "../course/lookup"; import fs from "node:fs";')).toEqual([]);
  });

  it("imports nothing from outside but packages it declares", () => {
    expect(outsideImports(files, packages)).toEqual([]);
  });

  it("has a centre without a plug-in or an engine, and plug-ins that do not know each other", () => {
    const into = (from: RegExp, to: RegExp) => names.filter((f) => from.test(f)).flatMap((f) => importsOf(f, files[f]!).filter((i) => to.test(i.path)).map((i) => `${f} -> ${i.path}`));
    expect(into(/^src\/(app|course|professor|platform)\/|^src\/(index|mount)\.tsx?$/, /^src\/(core|logic|calculi)\//)).toEqual([]);
    expect(into(/^src\/logic\//, /^src\/calculi\//)).toEqual([]);
    expect(into(/^src\/calculi\//, /^src\/(logic|core\/logic)\//)).toEqual([]);
    expect(into(/^src\/core\//, /^src\/(app|course|professor|platform|logic|calculi)\//)).toEqual([]);
    expect(into(/^src\//, /^(testing|tests|fixture|harness)\//)).toEqual([]);
  });

  it("names no course that uses it", () => {
    // Put together here, so that this file can be read like any other.
    const course = new RegExp(["TA" + "PL", "ta" + "pl", "Pier" + "ce", "\\bUnit [UP]\\d", "[\"'`]([up]\\d)(\\.[a-z0-9.-]+)?[\"'`]"].join("|"));
    const found = names.flatMap((f) => files[f]!.split("\n").flatMap((line, i) => (course.test(line) ? [`${f}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])));
    expect(found).toEqual([]);
  });
});
