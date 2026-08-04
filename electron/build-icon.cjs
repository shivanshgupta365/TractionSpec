const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const sharp = require("sharp");

const projectRoot = path.resolve(__dirname, "..");
const buildDirectory = path.join(projectRoot, "build");
const iconsetDirectory = path.join(buildDirectory, "icon.iconset");
const icnsPath = path.join(buildDirectory, "icon.icns");

const svg = Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="surface" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#242620"/>
      <stop offset="1" stop-color="#090a08"/>
    </linearGradient>
  </defs>
  <rect x="40" y="40" width="944" height="944" rx="220" fill="url(#surface)"/>
  <rect x="58" y="58" width="908" height="908" rx="202" fill="none" stroke="#4b5043" stroke-width="8"/>
  <path d="M288 286h448v116H574v350H450V402H288z" fill="#b7ff2a"/>
  <circle cx="735" cy="736" r="54" fill="#b7ff2a"/>
</svg>`);

const entries = [
  [16, "icon_16x16.png"],
  [32, "icon_16x16@2x.png"],
  [32, "icon_32x32.png"],
  [64, "icon_32x32@2x.png"],
  [128, "icon_128x128.png"],
  [256, "icon_128x128@2x.png"],
  [256, "icon_256x256.png"],
  [512, "icon_256x256@2x.png"],
  [512, "icon_512x512.png"],
  [1024, "icon_512x512@2x.png"],
];

async function main() {
  fs.mkdirSync(buildDirectory, { recursive: true });
  fs.rmSync(iconsetDirectory, { recursive: true, force: true });
  fs.mkdirSync(iconsetDirectory, { recursive: true });
  for (const [size, name] of entries) {
    await sharp(svg).resize(size, size).png().toFile(path.join(iconsetDirectory, name));
  }
  const result = spawnSync("iconutil", ["-c", "icns", iconsetDirectory, "-o", icnsPath], {
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error("iconutil failed to create build/icon.icns");
  fs.rmSync(iconsetDirectory, { recursive: true, force: true });
  console.log(`Prepared TractionSpec macOS icon: ${icnsPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

