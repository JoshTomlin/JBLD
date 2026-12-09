"use strict";

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const websiteRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(websiteRoot, "..");
const outputPath = path.join(websiteRoot, "src", "buildMeta.js");

function readGitValue(args) {
  try {
    return execSync(`git ${args}`, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch (_error) {
    return "";
  }
}

const commitHash = readGitValue("rev-parse HEAD");
const commitDateIso = readGitValue("log -1 --format=%cI");

const contents = [
  `export const APP_LAST_COMMIT_HASH = ${JSON.stringify(commitHash || "unknown")};`,
  `export const APP_LAST_COMMIT_DATE_ISO = ${JSON.stringify(commitDateIso || "")};`,
  "",
].join("\n");

fs.writeFileSync(outputPath, contents, "utf8");
console.log(`[build-meta] wrote ${path.relative(websiteRoot, outputPath)} (${commitDateIso || "unknown"})`);
