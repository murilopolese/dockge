import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import viteCompression from "vite-plugin-compression";

const viteCompressionFilter = /\.(js|mjs|json|css|html|svg)$/i;

// Alternative frontend served by the backend at /next
export default defineConfig({
    root: "./frontend-new",
    base: "/next/",
    server: {
        port: 5002,
    },
    build: {
        outDir: "../frontend-new-dist",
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
