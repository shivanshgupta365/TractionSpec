/*
 * The standalone Next server does not copy static/public assets by itself.
 * Prepare a self-contained server tree that electron-builder can copy into
 * the macOS application's Resources directory.
 */
const fs = require("node:fs");
const path = require("node:path");

require("./sync-pdf-worker.cjs");

const projectRoot = path.resolve(__dirname, "..");
const standaloneRoot = path.join(projectRoot, ".next", "standalone");
const staticSource = path.join(projectRoot, ".next", "static");
const staticTarget = path.join(standaloneRoot, ".next", "static");
const publicSource = path.join(projectRoot, "public");
const publicTarget = path.join(standaloneRoot, "public");
const modulesSource = path.join(standaloneRoot, "node_modules");
// electron-builder intentionally ignores a top-level directory literally named
// `node_modules` in extraResources. Keep the standalone runtime dependencies
// under an explicit runtime directory and expose them through NODE_PATH.
const modulesTarget = path.join(standaloneRoot, "runtime_modules");

if (!fs.existsSync(path.join(standaloneRoot, "server.js"))) {
  throw new Error("Next standalone output is missing. Run `npm run build` first.");
}

// outputFileTracingRoot intentionally points at the project so native server
// dependencies can be traced. A previous packaged app or local workspace must
// never hitch a ride in that trace. Remove generated/private roots from the
// staging copy before anything is handed to electron-builder.
for (const generatedOrPrivateRoot of [
  "data",
  "release",
  "output",
  "playwright-report",
  "test-results",
]) {
  fs.rmSync(path.join(standaloneRoot, generatedOrPrivateRoot), { recursive: true, force: true });
}

// Recreate copied assets and runtime modules from scratch so an update cannot
// retain a package that was removed from the current build.
for (const staleTarget of [staticTarget, publicTarget, modulesTarget]) {
  fs.rmSync(staleTarget, { recursive: true, force: true });
}

fs.mkdirSync(path.dirname(staticTarget), { recursive: true });
fs.cpSync(staticSource, staticTarget, { recursive: true, force: true });

if (fs.existsSync(publicSource)) {
  fs.cpSync(publicSource, publicTarget, { recursive: true, force: true });
}

if (fs.existsSync(modulesSource)) {
  fs.cpSync(modulesSource, modulesTarget, { recursive: true, force: true, dereference: true });
}

// Turbopack inlines pdf-parse but does not trace PDF.js's optional native
// canvas runtime. Keep the parser's Node dependencies available to its lazy
// loader inside the packaged application.
for (const dependency of ["pdf-parse", "@napi-rs/canvas", "@napi-rs/canvas-darwin-arm64", "better-sqlite3", "keytar", "bindings", "file-uri-to-path"]) {
  const source = path.join(projectRoot, "node_modules", ...dependency.split("/"));
  const target = path.join(modulesTarget, ...dependency.split("/"));
  if (!fs.existsSync(source)) throw new Error(`Required PDF runtime dependency is missing: ${dependency}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, force: true, dereference: true });
}

// Turbopack gives serverExternalPackages a build-specific external alias
// (for example `better-sqlite3-90e...`). Node's module resolver only sees
// real package names in the packaged runtime_modules directory, so create
// tiny alias packages after the build has named them. This keeps native
// modules outside app.asar and fixes packaged-only resolution failures.
const chunkRoot = path.join(standaloneRoot, ".next", "server", "chunks");
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const candidate = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(candidate) : [candidate];
  });
}
if (fs.existsSync(chunkRoot)) {
  const chunks = walk(chunkRoot).filter((file) => file.endsWith(".js")).map((file) => fs.readFileSync(file, "utf8")).join("\n");
  for (const dependency of ["better-sqlite3", "keytar"]) {
    const aliases = [...chunks.matchAll(new RegExp(`require\\(\\"(${dependency}-[a-z0-9_-]+)\\"\\)`, "g"))].map((match) => match[1]);
    for (const alias of new Set(aliases)) {
      const aliasRoot = path.join(modulesTarget, alias);
      fs.mkdirSync(aliasRoot, { recursive: true });
      fs.writeFileSync(path.join(aliasRoot, "index.js"), `module.exports = require("../${dependency}");\n`);
      fs.writeFileSync(path.join(aliasRoot, "package.json"), JSON.stringify({ name: alias, main: "index.js", private: true }));
    }
  }
}

// Next emits build-specific external-module symlinks under .next/node_modules.
// electron-builder intentionally omits directories named node_modules from an
// extraResources tree, so their original ../../node_modules targets would be
// dangling in the signed app. Retarget them to the runtime_modules copy.
const tracedExternalRoot = path.join(standaloneRoot, ".next", "node_modules");
if (fs.existsSync(tracedExternalRoot)) {
  for (const entry of fs.readdirSync(tracedExternalRoot, { withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const dependency = entry.name.startsWith("better-sqlite3-")
      ? "better-sqlite3"
      : entry.name.startsWith("keytar-")
        ? "keytar"
        : undefined;
    if (!dependency) continue;
    const linkPath = path.join(tracedExternalRoot, entry.name);
    const runtimeTarget = path.join(modulesTarget, dependency);
    if (!fs.existsSync(runtimeTarget)) throw new Error(`Runtime target is missing for ${entry.name}`);
    fs.rmSync(linkPath, { force: true });
    fs.symlinkSync(path.relative(path.dirname(linkPath), runtimeTarget), linkPath);
  }
}

function assertCleanDesktopStage() {
  const forbiddenRoots = ["data", "release", "output", "playwright-report", "test-results"];
  for (const root of forbiddenRoots) {
    const candidate = path.join(standaloneRoot, root);
    if (fs.existsSync(candidate)) {
      throw new Error(`Desktop staging contains forbidden root: ${candidate}`);
    }
  }

  const sensitiveFiles = walk(standaloneRoot).filter((file) => {
    const relative = path.relative(standaloneRoot, file);
    const base = path.basename(file);
    return (
      /^\.env(?:\..+)?$/i.test(base) ||
      /\.(?:sqlite|sqlite3|db)(?:-(?:wal|shm))?$/i.test(base) ||
      /(?:workspace|connections|credentials|tokens?)\.json$/i.test(base) ||
      relative.split(path.sep).includes("Documents")
    );
  });
  if (sensitiveFiles.length > 0) {
    throw new Error(
      `Desktop staging contains local/private files:\n${sensitiveFiles.slice(0, 20).join("\n")}`,
    );
  }
}

assertCleanDesktopStage();

console.log(`Prepared clean standalone Next assets for the TractionSpec desktop app (${standaloneRoot}).`);
