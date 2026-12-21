"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { getBaseline, saveSnapshot, readSnapshot } = require("./archive.cjs");
const { fixture } = require("./fixture.cjs");
const { receiver } = require("./receiver.cjs");

const config = {
  host: "host.example.invalid", origin: "https://app.example.invalid",
  login: "owner@example.invalid", token: "A".repeat(43),
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytes = (data) => Buffer.from(JSON.stringify(data));
const standard = "/v1/standard";
const snapshots = "/v1/snapshots";

async function setup(t, { pinned = true, budget, free = 8 * 1024 ** 3 } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "jbld-receiver-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const raw = bytes(fixture());
  const pin = pinned && await saveSnapshot(root, raw, { baseline: true });
  // Real files and real loopback HTTP. Keep disk-space thresholds independent
  // of the test runner's host volume.
  t.mock.method(fs, "statfs", async () => ({ bavail: free / 4096, bsize: 4096 }));
  const server = receiver({ ...config, root, budget });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });

  function request(method, route, body, overrides = {}, hold = false) {
    const headers = {
      host: config.host, "tailscale-user-login": config.login,
      authorization: "Bearer " + config.token, origin: config.origin,
      ...(body && {
        "content-type": "application/json", "content-length": body.length,
        "x-jbld-baseline": sha(raw), "x-jbld-digest": sha(body),
      }),
      ...overrides,
    };
    for (const key in headers) if (headers[key] === undefined) delete headers[key];
    let req;
    const response = new Promise((resolve, reject) => {
      req = http.request({
        host: "127.0.0.1", port: server.address().port, method, path: route, agent: false, headers,
      }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { text += chunk; });
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.setTimeout(5000, () => req.destroy(new Error("Loopback timeout.")));
      if (hold) req.flushHeaders();
      else req.end(body);
    });
    return hold ? { response, finish: () => req.end(body) } : response;
  }

  const get = (headers) => request("GET", standard, null, headers);
  const post = (body, headers) => request("POST", snapshots, body, headers);
  return { root, raw, pin, server, request, get, post };
}

test("pairing is owner-only direct navigation, unavailable to cross-origin requests", async (t) => {
  const { request } = await setup(t, { pinned: false });
  const headers = { "sec-fetch-mode": "navigate", origin: undefined, authorization: undefined };
  const page = await request("GET", "/", null, headers);
  assert.equal(page.status, 200);
  assert.ok(page.text.includes("https://" + config.host + "/#" + config.token));
  assert.equal(page.headers["cache-control"], "no-store");
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  for (const changes of [
    { "tailscale-user-login": "other@example.invalid" }, { host: "other.example.invalid" },
    { "tailscale-funnel-request": "true" }, { "sec-fetch-mode": "cors" }, { origin: config.origin },
  ]) {
    const denied = await request("GET", "/", null, { ...headers, ...changes });
    assert.equal(denied.status, 403);
    assert.ok(!denied.text.includes(config.token));
  }
});

test("CORS preflight permits only the app origin, correct route and method", async (t) => {
  const { request } = await setup(t, { pinned: false });
  for (const [route, method] of [[standard, "GET"], [snapshots, "POST"]]) {
    const headers = { authorization: undefined, "access-control-request-method": method };
    const allowed = await request("OPTIONS", route, null, headers);
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers["access-control-allow-origin"], config.origin);
    assert.equal(allowed.headers["access-control-allow-methods"], method);
    for (const name of ["authorization", "content-type", "x-jbld-baseline", "x-jbld-digest"]) {
      assert.ok(allowed.headers["access-control-allow-headers"].includes(name));
    }
    const denied = await request("OPTIONS", route, null, { ...headers, origin: "https://other.example.invalid" });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
    assert.equal((await request("OPTIONS", route, null, { ...headers, "access-control-request-method": "DELETE" })).status, 403);
  }
});

test("reads and writes require owner, host, app origin and exact bearer token", async (t) => {
  const { get, post, root } = await setup(t);
  for (const headers of [
    { host: "other.example.invalid" }, { "tailscale-user-login": undefined },
    { "tailscale-user-login": "other@example.invalid" }, { "tailscale-funnel-request": "true" },
    { origin: undefined }, { origin: "https://other.example.invalid" },
    { authorization: undefined }, { authorization: "Bearer " + "B".repeat(43) },
  ]) {
    for (const response of [await get(headers), await post(bytes(fixture("unexpected")), headers)]) {
      assert.equal(response.status, 403);
      assert.ok(!response.text.includes(config.token));
      assert.ok(!response.text.includes("synthetic"));
    }
  }
  assert.deepEqual(await fs.readdir(path.join(root, "snapshots")), ["baseline"]);
});

test("HTTP cannot establish, replace or delete the pin, or retrieve solve history", async (t) => {
  const { root, get, post, request, raw } = await setup(t, { pinned: false });
  assert.equal((await get()).status, 409);
  assert.equal((await post(raw)).status, 409);
  assert.equal(await getBaseline(root), null);

  const pin = await saveSnapshot(root, raw, { baseline: true });
  const later = bytes({ ...fixture("personal edit"), baseline: true });
  for (const [method, route] of [
    ["POST", standard], ["POST", "/v1/baseline"], ["PUT", snapshots],
    ["GET", snapshots], ["GET", snapshots + "/" + pin.id], ["DELETE", standard], ["DELETE", snapshots],
  ]) {
    const result = await request(method, route, method === "POST" ? later : null);
    assert.equal(result.status, 403);
  }

  const saved = await post(later);
  assert.equal(saved.status, 201);
  const info = JSON.parse(saved.text);
  assert.equal(info.id, sha(later));
  assert.equal(info.baseline, false);
  assert.deepEqual(await readSnapshot(root, info.id), later);
  assert.deepEqual(await readSnapshot(root, pin.id), raw);
  assert.deepEqual(JSON.parse((await post(later)).text), info);
  assert.deepEqual(await getBaseline(root), pin);
  assert.equal((await fs.readdir(path.join(root, "snapshots"))).length, 2);
  assert.ok(!saved.text.includes("personal edit"));

  const library = await get();
  assert.equal(library.status, 200);
  assert.equal(library.headers["cache-control"], "no-store");
  assert.deepEqual(JSON.parse(library.text), {
    id: pin.id, counts: pin.counts, entries: fixture().algLibrary.entries,
  });
});

test("rejects mismatched pins, damaged uploads, incomplete data and sudden drops", async (t) => {
  const { post, root } = await setup(t);
  const later = bytes(fixture("different"));
  for (const [headers, status] of [
    [{ "x-jbld-baseline": undefined }, 409], [{ "x-jbld-baseline": sha(later) }, 409],
    [{ "content-type": "text/plain" }, 415],
    [{ "content-length": undefined, "transfer-encoding": "chunked" }, 413],
    [{ "content-length": 192 * 1024 ** 2 + 1 }, 413],
    [{ "x-jbld-digest": undefined }, 400], [{ "x-jbld-digest": "0".repeat(64) }, 400],
  ]) {
    assert.equal((await post(later, headers)).status, status);
  }
  assert.equal((await post(Buffer.from("{"))).status, 422);
  const summary = fixture();
  summary.sessions[0].incomplete = true;
  assert.equal((await post(bytes(summary))).status, 422);
  for (const shorten of [
    data => { data.sessions.forEach(row => { row.solves = []; }); },
    data => { data.practiceSolves = []; },
    data => { data.drill.attempts = []; },
    data => { data.algLibrary.entries.pop(); data.algLibrary.totalCount--; },
    data => { data.algLibrary.entries[1].memo_word = ""; },
  ]) {
    const data = fixture();
    shorten(data);
    assert.equal((await post(bytes(data))).status, 409);
  }
  assert.deepEqual(await fs.readdir(path.join(root, "snapshots")), ["baseline"]);
});

test("during a pending upload the receiver is busy, then available again", async (t) => {
  const { server, get, post, request } = await setup(t);
  const started = once(server, "request");
  const upload = request("POST", snapshots, bytes(fixture("held")), {}, true);
  await started;
  try {
    assert.equal((await get()).status, 503);
    assert.equal((await post(bytes(fixture("racing")))).status, 503);
  } finally {
    upload.finish();
    assert.equal((await upload.response).status, 201);
  }
  assert.equal((await get()).status, 200);
});

test("quota accounting protects the pin and previously accepted snapshots", async (t) => {
  const first = bytes(fixture("first"));
  const { post, pin, root } = await setup(t, { budget: first.length + 10 });
  assert.equal((await post(first)).status, 201);
  const later = bytes(fixture("later"));
  assert.equal((await post(later)).status, 507);
  assert.deepEqual(await readSnapshot(root, sha(first)), first);
  assert.deepEqual(await getBaseline(root), pin);
  await assert.rejects(readSnapshot(root, sha(later)), { code: "ENOENT" });
});

test("low free space and corrupt baseline fail closed without leaking contents", async (t) => {
  const { root, get, post, pin } = await setup(t, { free: 1024 ** 3 });
  const later = bytes(fixture("later"));
  assert.equal((await post(later)).status, 507);
  await fs.writeFile(path.join(root, "snapshots", "baseline", pin.id + ".json.gz"), "synthetic corruption");
  for (const response of [await get(), await post(later)]) {
    assert.equal(response.status, 500);
    assert.ok(!response.text.includes(root));
    assert.ok(!response.text.includes("synthetic"));
  }
  assert.deepEqual(await fs.readdir(path.join(root, "snapshots")), ["baseline"]);
});
