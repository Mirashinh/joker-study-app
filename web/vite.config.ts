import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// JOKER_PORT: Python server to use; JOKER_DEV: port of this development interface.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const server = `http://127.0.0.1:${env.JOKER_PORT ?? 5055}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(env.JOKER_DEV ?? 5173),
    strictPort: true,
    proxy: { "/api": server, "/theme": server },
  },
  optimizeDeps: { include: ["@blocknote/core", "@blocknote/react", "@blocknote/mantine", "@dnd-kit/core", "@dnd-kit/sortable"] },
  build: { chunkSizeWarningLimit: 2500 },
});
