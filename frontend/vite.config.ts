import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import viteCompression from "vite-plugin-compression";

const viteCompressionFilter = /\.(js|mjs|json|css|html|svg)$/i;

// The frontend served by the backend at /
export default defineConfig({
    root: "./frontend",
    base: "/",
    server: {
        port: 5002,
    },
    build: {
        outDir: "../frontend-dist",
        emptyOutDir: true,
    },
    plugins: [
        vue(),
        viteCompression({
            algorithm: "gzip",
            filter: viteCompressionFilter,
        }),
        viteCompression({
            algorithm: "brotliCompress",
            filter: viteCompressionFilter,
        }),
    ],
});
