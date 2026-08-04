const { spawnSync } = require("node:child_process");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const mode = process.argv[2] || "package";
if (!new Set(["dev", "dir", "package"]).has(mode)) {
  throw new Error(`Unknown desktop build mode: ${mode}`);
}

function run(command, args, options = {}) {
  console.log(`\n> ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    env: process.env,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const error = new Error(`${command} exited with status ${result.status}`);
    error.exitCode = result.status;
    throw error;
  }
}

let buildError;
try {
  run(process.execPath, [path.join(__dirname, "clean-desktop.cjs")]);
  run("npm", ["run", "build"]);
  run(process.execPath, [path.join(__dirname, "build-icon.cjs")]);

  // Native dependencies must match Electron's Node ABI before the standalone
  // runtime is copied. electron-builder is then told not to rebuild them a
  // second time after the copy has been frozen.
  run(path.join(projectRoot, "node_modules", ".bin", "electron-rebuild"), [
    "--force",
    "--only",
    "better-sqlite3,keytar",
    "--version",
    "43.1.1",
    "--arch",
    "arm64",
  ]);
  run(process.execPath, [path.join(__dirname, "prepare-next.cjs")]);

  if (mode === "dev") {
    run(path.join(projectRoot, "node_modules", ".bin", "electron"), [path.join(projectRoot, "electron", "main.cjs")]);
  } else {
    // TractionSpec is currently distributed as an Apple-silicon product. Keep
    // the target explicit so release automation also produces arm64 artifacts
    // when GitHub schedules the build on an Intel macOS runner.
    const builderArgs = ["--mac", "--arm64"];
    if (mode === "dir") builderArgs.push("dir");
    builderArgs.push("--publish", "never", "--config.npmRebuild=false");
    run(path.join(projectRoot, "node_modules", ".bin", "electron-builder"), builderArgs);
  }
} catch (error) {
  buildError = error;
  console.error(`Desktop ${mode} failed: ${error.message}`);
} finally {
  // Restore the developer checkout to the system Node ABI so unit tests and
  // the CLI continue working after a desktop package is produced.
  try {
    run("npm", ["rebuild", "better-sqlite3", "keytar"]);
  } catch (restoreError) {
    console.error(`Unable to restore native dependencies for system Node: ${restoreError.message}`);
    if (!buildError) buildError = restoreError;
  }
}

if (buildError) process.exitCode = buildError.exitCode || 1;
