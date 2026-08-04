const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const targets = [
  path.join(projectRoot, "release"),
  path.join(projectRoot, ".next", "standalone"),
];

for (const target of targets) {
  const relative = path.relative(projectRoot, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to clean path outside the TractionSpec project: ${target}`);
  }
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`Cleaned generated desktop path: ${relative}`);
}

