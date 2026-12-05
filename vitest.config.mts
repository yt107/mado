import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "jsdom",
    // e2e/ は Playwright のテスト（npm run test:e2e）なので、Vitest では動かさない
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
});
