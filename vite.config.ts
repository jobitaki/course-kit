// The kit's own tests. They know no course but the ones in fixture/.
import { defineConfig } from "vitest/config";
import { courseConfig } from "./vite.mjs";

export default defineConfig(courseConfig({ test: { name: "kit", include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"] } }));
