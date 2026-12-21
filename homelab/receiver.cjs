// Private JBLD snapshots. Only Tailscale Serve talks to this loopback port.
// The phone baseline is established offline using phone.cjs, never via HTTP.
"use strict";
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { timingSafeEqual, createHash } = require("node:crypto");
const { getBaseline, readBaselineLibrary, saveSnapshot, inspect } = require("./archive.cjs");

const limit = 192 * 1024 * 1024;
const equal = (a, b) => {
  const x = Buffer.from(a || ""), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const error = (status, reason) => Object.assign(new Error(reason), { status });
const deny = () => error(403, "Access denied.");

async function body(req) {
  const size = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(size) || size < 1 || size > limit) throw error(413, "Check the backup size.");
  const chunks = [];
  let received = 0;
  for await (const chunk of req) {
    received += chunk.length;
    if (received > size) throw error(413, "Check the backup size.");
    chunks.push(chunk);
  }
  if (received !== size) throw error(400, "Incomplete upload.");
  return Buffer.concat(chunks, received);
}

async function checkCapacity(root, bytes, budget) {
  const { bavail, bsize } = await fs.statfs(root);
  const dir = path.join(root, "snapshots");
  const files = (await fs.readdir(dir)).filter(name => /^[a-f0-9]{64}\.json\.gz$/.test(name));
  let used = 0;
  for (const file of files) used += (await fs.stat(path.join(dir, file))).size;
  // Never prune the oldest copy automatically. Reserve space for the host.
  if (used + bytes > budget || bavail * bsize < bytes + 2 * 1024 ** 3) {
    throw error(507, "Backup space is low. Previous copies are safe.");
  }
}

function receiver({ root, login, token, origin, host, budget = 2 * 1024 ** 3 }) {
  if (!root || !login || !/^[\w-]{43}$/.test(token) || !host ||
      !origin?.startsWith("https://") || new URL(origin).origin !== origin) {
    throw new Error("Missing private receiver settings.");
  }
  let busy = false;
  // Reject a different baseline ID or an unexpectedly short upload. Even a successful
  // request can only append a snapshot, never move the personal baseline.
  const server = http.createServer({ maxHeaderSize: 8192 }, async (req, res) => {
    const reply = (code, value) => {
      res.writeHead(code);
      res.end(code === 204 ? undefined : JSON.stringify(value));
    };
    const h = req.headers;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Vary", "Origin");
    let writing = false;
    try {
      if (req.socket.remoteAddress !== "127.0.0.1" || h.host !== host ||
          h["tailscale-user-login"] !== login || h["tailscale-funnel-request"]) throw deny();
      // Only direct navigation from the owner's private network. Never make
      // the pairing key available as a CORS resource or log it in a URL.
      if (req.method === "GET" && req.url === "/" && h["sec-fetch-mode"] === "navigate" && !h.origin) {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("JBLD private backup\n\nPaste the entire line into JBLD → Backup → Homelab. Keep it private.\n\nhttps://" +
          host + "/#" + token + "\n");
        return;
      }
      if (h.origin !== origin) throw deny();
      res.setHeader("Access-Control-Allow-Origin", origin);
      const library = req.url === "/v1/standard";
      if (!library && req.url !== "/v1/snapshots") throw deny();
      const method = library ? "GET" : "POST";
      if (req.method === "OPTIONS" && h["access-control-request-method"] === method) {
        res.setHeader("Access-Control-Allow-Methods", method);
        res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, x-jbld-baseline, x-jbld-digest");
        return reply(204);
      }
      if (req.method !== method || !equal(h.authorization, "Bearer " + token)) throw deny();
      if (busy) throw error(503, "Another backup is running.");
      busy = writing = true;
      const pin = await getBaseline(root);
      if (!pin) throw error(409, "Your phone backup has not been verified yet.");
      if (library) {
        const { entries } = await readBaselineLibrary(root);
        return reply(200, { id: pin.id, counts: pin.counts, entries });
      }
      if (h["x-jbld-baseline"] !== pin.id) throw error(409, "Check the paired library.");
      if (h["content-type"] !== "application/json") throw error(415, "Expected JSON.");
      const raw = await body(req);
      if (createHash("sha256").update(raw).digest("hex") !== h["x-jbld-digest"]) {
        throw error(400, "The transfer did not verify.");
      }
      const { counts } = inspect(raw);
      if (["solves", "practice", "drills"].some(key => counts[key] < pin.counts[key] / 2) ||
          counts.algorithms < pin.counts.algorithms || counts.memoWords < pin.counts.memoWords * 0.9) {
        throw error(409, "Unexpectedly short backup. Check the phone history and library.");
      }
      await checkCapacity(root, raw.length, budget);
      const saved = await saveSnapshot(root, raw);
      return reply(201, saved);
    } catch (cause) {
      if (cause.status) return reply(cause.status, { error: cause.message });
      if (cause.code === "INVALID_BACKUP") return reply(422, { error: "Incomplete JBLD export." });
      return reply(500, { error: "Could not verify the backup." });
    } finally {
      if (writing) busy = false;
    }
  });
  server.requestTimeout = 180000;
  server.maxConnections = 12;
  return server;
}

module.exports = { receiver };
if (require.main === module) {
  process.umask(0o077);
  const root = path.resolve(process.argv[2] || ".");
  fs.readFile(path.join(root, "receiver.json"), "utf8").then(raw => {
    const config = JSON.parse(raw);
    receiver({ ...config, root }).listen(config.port, "127.0.0.1");
  }).catch(() => { console.error("Invalid JBLD receiver configuration."); process.exitCode = 1; });
}
