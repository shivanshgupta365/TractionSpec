const { spawnSync } = require("node:child_process");
const path = require("node:path");

/**
 * electron-builder skips signing when no Developer ID is installed. Apply a
 * valid ad-hoc signature at that point so local/self-hosted builds still have
 * sealed resources and native modules. If release credentials are configured,
 * electron-builder subsequently replaces this with the Developer ID signature
 * and performs its normal notarization flow.
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const result = spawnSync("codesign", [
    "--force",
    "--deep",
    "--sign",
    "-",
    "--timestamp=none",
    appPath,
  ], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`Unable to apply the fallback macOS signature:\n${result.stderr || result.stdout}`);
  }
  console.log(`Applied fallback ad-hoc signature to ${appPath}.`);
};

