"use strict";

const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const ganDist = path.join(rootDir, "node_modules", "gan-web-bluetooth", "dist");

const originalImports = [
  "import { Subject } from 'rxjs';",
  "import { ModeOfOperation } from 'aes-js';",
].join("\n");

const patchedImports = [
  "import rxjs from 'rxjs';",
  "const { Subject } = rxjs;",
  "import aesJs from 'aes-js';",
  "const { ModeOfOperation } = aesJs;",
].join("\n");

function patchImports(source) {
  if (source.includes(patchedImports)) return source;
  if (!source.includes(originalImports)) {
    throw new Error(
      "[postinstall] Could not find expected gan-web-bluetooth import block to patch"
    );
  }
  return source.replace(originalImports, patchedImports);
}

// Keep the upstream GATT discovery and all three protocol drivers. Delay key creation
// until the selected service's command and state characteristics have been discovered.
function patchDiscovery(source) {
  const wrapper = fs.readFileSync(path.join(rootDir, "patches", "gan-cube-discovery.js"), "utf8").trim();
  const connection = source.match(/^async function connectGanCube\([^\n]*\) \{[\s\S]*?^\}/m)?.[0];
  const openCube = "async function openGanCube(device, salt, getSalt) {";
  if (!connection) throw new Error("[postinstall] gan-web-bluetooth connection function missing");
  if (source.includes(openCube)) return source.replace(connection, () => wrapper);

  const gattStart = connection.indexOf("    // Connect to GATT and get device primary services");
  const keyArgument = "new Uint8Array(key.iv), salt)";
  if (gattStart < 0 || connection.split(keyArgument).length !== 4) {
    throw new Error("[postinstall] gan-web-bluetooth protocol initialization changed; review discovery patch");
  }
  const protocol = connection.slice(gattStart).split(keyArgument).join("new Uint8Array(key.iv), salt || await getSalt())");
  return source.replace(connection, () => [wrapper, "", openCube, protocol].join("\n"));
}

function patchFile(relativePath, transform) {
  const file = path.join(ganDist, relativePath);
  const current = fs.readFileSync(file, "utf8");
  const next = transform(current);
  if (current !== next) fs.writeFileSync(file, next, "utf8");
}

patchFile("esm/index.mjs", (source) => patchDiscovery(patchImports(source)));
patchFile("cjs/index.cjs", patchDiscovery);
patchFile("types/gan-smart-cube.d.ts", (source) => source.replace(
  "connectGanCube(customMacAddressProvider?: MacAddressProvider)",
  "connectGanCube(customMacAddressProvider?: MacAddressProvider, showAllDevices?: boolean)"
));
