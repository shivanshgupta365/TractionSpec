const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const releaseRoot = path.join(projectRoot, "release");
const launchSmoke = process.argv.includes("--launch");
const requestedPath = process.argv.find((argument) => !argument.startsWith("--") && argument !== process.argv[0] && argument !== process.argv[1]);

function walk(root) {
  const files = [];
  const queue = [root];
  while (queue.length > 0) {
    const directory = queue.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) queue.push(candidate);
      else files.push(candidate);
    }
  }
  return files;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function latestDmg() {
  const matches = fs.existsSync(releaseRoot)
    ? fs.readdirSync(releaseRoot).filter((name) => /^TractionSpec-.*-arm64\.dmg$/.test(name)).sort()
    : [];
  if (matches.length === 0) throw new Error("No TractionSpec arm64 DMG exists under release/.");
  return path.join(releaseRoot, matches.at(-1));
}

function validateBundle(appPath) {
  const resources = path.join(appPath, "Contents", "Resources");
  const serverRoot = path.join(resources, "next");
  const required = [
    path.join(appPath, "Contents", "MacOS", "TractionSpec"),
    path.join(resources, "app.asar"),
    path.join(serverRoot, "server.js"),
    path.join(serverRoot, ".next", "static"),
    path.join(serverRoot, "public", "pdf.worker.mjs"),
  ];
  for (const candidate of required) {
    if (!fs.existsSync(candidate)) throw new Error(`Packaged runtime asset is missing: ${candidate}`);
  }

  for (const forbiddenRoot of ["data", "release", "output", "playwright-report", "test-results"]) {
    const candidate = path.join(serverRoot, forbiddenRoot);
    if (fs.existsSync(candidate)) throw new Error(`Packaged app contains forbidden root: ${candidate}`);
  }

  const sensitive = walk(resources).filter((file) => {
    const base = path.basename(file);
    return (
      /^\.env(?:\..+)?$/i.test(base) ||
      /\.(?:sqlite|sqlite3|db)(?:-(?:wal|shm))?$/i.test(base) ||
      /(?:workspace|connections|credentials|tokens?)\.json$/i.test(base)
    );
  });
  if (sensitive.length > 0) {
    throw new Error(`Packaged app contains local/private data:\n${sensitive.slice(0, 20).join("\n")}`);
  }

  const version = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", path.join(appPath, "Contents", "Info.plist")]);
  if (version !== "0.4.1") throw new Error(`Expected app version 0.4.1, found ${version}.`);
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  console.log(`Bundle validation passed: ${appPath}`);
}

async function waitForRuntimeState(statePath, processHandle) {
  const timeoutAt = Date.now() + 45_000;
  while (Date.now() < timeoutAt) {
    if (processHandle.exitCode !== null) throw new Error(`Packaged app exited during launch (code ${processHandle.exitCode}).`);
    if (fs.existsSync(statePath)) return JSON.parse(fs.readFileSync(statePath, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Packaged app did not publish runtime state within 45 seconds.");
}

function syntheticCompanyPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    undefined,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = "BT /F1 18 Tf 72 720 Td (Synthetic Company Product Spec) Tj 0 -28 Td /F1 11 Tf (A configurable B2B workflow product for operations teams.) Tj ET";
  objects[3] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function smokeLaunch(appPath) {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tractionspec-package-test-"));
  const statePath = path.join(temporaryRoot, "runtime-state.json");
  const executable = path.join(appPath, "Contents", "MacOS", "TractionSpec");
  const launchEnvironment = {
    ...process.env,
    TRACTIONSPEC_USER_DATA_DIR: path.join(temporaryRoot, "user-data"),
    TRACTIONSPEC_DATA_DIR: path.join(temporaryRoot, "workspace"),
    TRACTIONSPEC_RUNTIME_STATE: statePath,
  };
  const child = spawn(executable, [], {
    env: launchEnvironment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  try {
    const state = await waitForRuntimeState(statePath, child);
    const response = await fetch(`${state.serverUrl}/api/doctor`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Packaged doctor returned HTTP ${response.status}.`);
    const doctor = await response.json();
    if (!doctor || doctor.ok === false) throw new Error(`Packaged doctor failed: ${JSON.stringify(doctor)}`);
    const workspaceResponse = await fetch(`${state.serverUrl}/api/workspace`, { signal: AbortSignal.timeout(10_000) });
    if (!workspaceResponse.ok) throw new Error(`Packaged workspace returned HTTP ${workspaceResponse.status}.`);
    const workspacePayload = await workspaceResponse.json();
    const workspace = workspacePayload.workspace || workspacePayload;
    if (Array.isArray(workspace.documents) && workspace.documents.length !== 0) {
      throw new Error("Clean package unexpectedly contains source documents or fixture workspace data.");
    }

    const upload = new FormData();
    upload.set("mode", "replace");
    upload.set("file", new Blob([syntheticCompanyPdf()], { type: "application/pdf" }), "Synthetic_Company_Product_Spec.pdf");
    const uploadResponse = await fetch(`${state.serverUrl}/api/documents`, {
      method: "POST",
      body: upload,
      signal: AbortSignal.timeout(20_000),
    });
    if (!uploadResponse.ok) throw new Error(`Packaged PDF upload failed: ${await uploadResponse.text()}`);
    const uploaded = await uploadResponse.json();
    if (!uploaded.document || uploaded.document.pages < 1) {
      throw new Error(`Packaged PDF parser returned no pages: ${JSON.stringify(uploaded)}`);
    }
    if (!fs.existsSync(path.join(temporaryRoot, "workspace"))) throw new Error("Clean workspace directory was not created.");

    const duplicate = spawn(executable, [], { env: launchEnvironment, stdio: "ignore" });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (duplicate.exitCode === null) duplicate.kill("SIGKILL");
        reject(new Error("Second app instance did not yield to the existing TractionSpec process."));
      }, 8_000);
      duplicate.once("exit", (code) => {
        clearTimeout(timeout);
        if (code === 0) resolve();
        else reject(new Error(`Second app instance exited with code ${code}.`));
      });
    });
    console.log(`Clean-launch validation passed: ${state.serverUrl}`);
  } catch (error) {
    throw new Error(`${error.message}\nPackaged output:\n${output.slice(-8_000)}`);
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timeout = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
        resolve();
      }, 10_000);
      child.once("exit", () => { clearTimeout(timeout); resolve(); });
    });
    const staleRuntimeState = fs.existsSync(statePath);
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
    if (staleRuntimeState) throw new Error("Runtime state remained after TractionSpec shutdown.");
  }
}

async function main() {
  const source = path.resolve(requestedPath || latestDmg());
  let appPath = source;
  let mountRoot;
  if (source.endsWith(".dmg")) {
    mountRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tractionspec-dmg-"));
    run("hdiutil", ["attach", source, "-nobrowse", "-readonly", "-mountpoint", mountRoot]);
    appPath = path.join(mountRoot, "TractionSpec.app");
  }
  try {
    validateBundle(appPath);
    if (launchSmoke) {
      await smokeLaunch(appPath);
      // Start the same mounted bundle again after the first process completed
      // its owned shutdown. This catches stale single-instance locks, orphaned
      // local servers, and bundles that only succeed on the first launch.
      await smokeLaunch(appPath);
      console.log("Clean relaunch validation passed.");
    }
    console.log(`TractionSpec package validation complete: ${source}`);
  } finally {
    if (mountRoot) {
      try { run("hdiutil", ["detach", mountRoot]); } catch (error) { console.warn(error.message); }
      fs.rmSync(mountRoot, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
