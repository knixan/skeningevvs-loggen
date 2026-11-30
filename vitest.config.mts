import { defineConfig } from "vitest/config";

// Enhetstester för ren logik (beräkningar, fakturadata). Ingen databas och
// inga React-komponenter – därför räcker Node-miljön.
export default defineConfig({
  resolve: {
    // Samma "@/…"-sökvägar som i tsconfig.json
    tsconfigPaths: true,
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
