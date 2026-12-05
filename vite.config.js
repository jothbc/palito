import { defineConfig } from "vite";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  server: {
    watch: {
      // Large MediaPipe binaries lock/crash chokidar on Windows.
      ignored: ["**/public/mediapipe/**"]
    }
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(rootDir, "index.html"),
        obs: resolve(rootDir, "obs.html")
      }
    }
  }
});
