/* Keep PDF.js's worker at a stable path that both Next and Electron can load. */
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const source = path.join(projectRoot, "node_modules", "pdf-parse", "dist", "pdf-parse", "esm", "pdf.worker.mjs");
const destination = path.join(projectRoot, "public", "pdf.worker.mjs");

if (!fs.existsSync(source)) {
  throw new Error(`PDF worker source is missing: ${source}`);
}

fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.copyFileSync(source, destination);
console.log("Synced PDF worker asset.");
