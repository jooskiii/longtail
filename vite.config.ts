import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          // lab.html: simulation-only packing test. execute.html: batch-approval test with a real wallet.
          input: { main: page("./index.html"), lab: page("./lab.html"), execute: page("./execute.html") },
        },
      },
    },
  },
});
