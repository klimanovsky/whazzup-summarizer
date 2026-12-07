import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "src/core/**/*.ts",
        "src/app/**/*.ts",
        "src/store/**/*.ts",
        "src/mail/**/*.ts",
        "src/notify/**/*.ts",
        "src/wa/connection.ts",
      ],
      exclude: ["**/*.test.ts"],
      thresholds: { lines: 85, functions: 85, branches: 85, statements: 85 },
    },
  },
});
