// Optional production-build check. Serve only the supplied static assets to
// an isolated browser profile. This test cannot write to a running JBLD site.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const build = path.resolve(process.env.JBLD_BUILD || path.join(__dirname, "../build"));
const url = "https://jbld.invalid/JBLD/";
const types = {
  ".js": "application/javascript", ".css": "text/css", ".html": "text/html",
  ".wasm": "application/wasm", ".json": "application/json",
};

async function open(context) {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function history(page) {
  await page.waitForFunction(() => window.jbldDbDebug, null, { timeout: 60000 });
  return page.evaluate(async () => {
    const dataset = await window.jbldDbDebug.loadDataset();
    return dataset.sessions.flatMap((s) => s.solves.map((solve) => solve.id));
  });
}

async function record(page) {
  await page.getByLabel("Hold to start timer").click({ delay: 350 });
  await page.getByLabel("Stop timer").waitFor();
  await page.waitForTimeout(600);
  await page.getByLabel("Stop timer").click();
  await page.getByText("OK", { exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => !localStorage.pendingResult && !localStorage.sessionChangesPending);
  return history(page);
}

async function isolatedProfile(t) {
  assert.ok(fs.existsSync(path.join(build, "index.html")), "Build the website first");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    if (!request.url().startsWith(url) || request.method() !== "GET") return route.abort();
    const relative = new URL(request.url()).pathname.slice(new URL(url).pathname.length);
    const file = path.resolve(build, relative || "index.html");
    if (!file.startsWith(build + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return route.fulfill({ status: 404 });
    }
    return route.fulfill({ path: file, contentType: types[path.extname(file)] });
  });
  return context;
}

test("closing a second JBLD window cannot roll back a solve from the first window", async (t) => {
  const context = await isolatedProfile(t);
  const first = await open(context);
  assert.deepEqual(await history(first), []);
  const second = await open(context);
  await second.getByText(/open in another window/).waitFor();
  assert.equal(await second.evaluate(() => Boolean(window.jbldDbDebug)), false);

  const firstIds = await record(first);
  assert.equal(firstIds.length, 1);
  await first.close();
  assert.deepEqual(await history(second), firstIds);
  const both = await record(second);
  assert.equal(new Set(both).size, 2);
  assert.equal(both[0], firstIds[0]);
  await second.close();
  assert.deepEqual(await history(await open(context)), both);
});

test("an idle rollover saves its first solve, selection and all-time accuracy across a restart", async (t) => {
  const context = await isolatedProfile(t);
  const first = await context.newPage();
  await first.addInitScript(() => {
    const date = Date.now() - 2 * 3600000;
    const result = { id: "earlier", date, time_solve: 60, DNF: true, comm_stats: [], move_timeline: [] };
    localStorage.sessions = JSON.stringify([
      { id: "start", name: "Morning", createdAt: date, updatedAt: date, solves: [result] },
    ]);
    localStorage.activeSessionId = JSON.stringify("start");
  });
  await first.goto(url);
  assert.deepEqual(await history(first), ["earlier"]);
  const saved = await record(first);
  assert.equal(saved.length, 2);
  await first.close();

  const reopened = await open(context);
  assert.deepEqual(await history(reopened), saved);
  const { sessions, activeSessionId } = await reopened.evaluate(() => window.jbldDbDebug.loadDataset());
  assert.equal(sessions.length, 2);
  const active = sessions.find((s) => s.id === activeSessionId);
  assert.notEqual(active.id, "start");
  assert.equal(active.solves.length, 1);
  assert.equal(sessions.find((s) => s.id === "start").solves[0].id, "earlier");
  await reopened.getByRole("button", { name: "Stats", exact: true }).click();
  await reopened.locator(".solve_accuracy").getByText("1/1 successful").waitFor();
  await reopened.getByRole("button", { name: "All time", exact: true }).click();
  await reopened.locator(".solve_accuracy").getByText("1/2 successful").waitFor();
});

test("standalone recovery copies only JBLD data without starting the app or changing storage", async (t) => {
  const context = await isolatedProfile(t);
  const page = await context.newPage();
  const prepare = () => page.getByRole("button", { name: "Prepare copy" }).click();
  const download = async () => {
    await prepare();
    const saved = page.waitForEvent("download");
    await page.getByRole("link", { name: "Save recovery file" }).click();
    const copy = JSON.parse(fs.readFileSync(await (await saved).path(), "utf8"));
    assert.equal(copy.format, "jbld-recovery-v1");
    for (const warning of copy.warnings) assert.ok((await page.getByRole("status").innerText()).includes(warning));
    return copy;
  };
  await page.goto(url + "recovery.html");
  await prepare();
  await page.getByText(/No JBLD data could be read/).waitFor();
  assert.equal(await page.getByRole("link", { name: "Save recovery file" }).isVisible(), false);
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);

  const storage = { sessionChangesPending: '[{"id":"pending"}]', "pendingParse:test": "{}", memoDrillReviews: "{}" };
  await page.evaluate((records) => {
    Object.assign(localStorage, records, { unrelated: "private", pendingParseOther: "private" });
    // Also exercise the missing-database check on browsers without enumeration.
    Object.defineProperty(indexedDB, "databases", { value: undefined });
  }, storage);
  const partial = await download();
  assert.deepEqual(partial.storage, storage);
  assert.equal(partial.database, null);
  assert.deepEqual(partial.warnings, ["No database files found."]);
  await page.reload();
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);

  const name = "/pglite/jbld-local-db";
  const timestamp = 1712345678901;
  const bytes = Buffer.alloc(3 * 65536 + 5); // Cross a base64 chunk boundary.
  for (let i = 0; i < bytes.length; i++) bytes[i] = i & 255;
  const files = [
    { path: name + "/base", mode: 0o40700, timestamp },
    { path: name + "/base/data", mode: 0o100600, timestamp, contents: bytes.toString("base64") },
    { path: name + "/base/empty", mode: 0o100600, timestamp, contents: "" },
    { path: name + "/base/empty-unsigned", mode: 0o100600, timestamp, contents: "" },
    { path: name + "/base/signed", mode: 0o100600, timestamp, contents: "AH+A/w==" },
  ];
  await page.evaluate(({ name, files }) => new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 21);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("FILE_DATA");
      for (const { path, mode, timestamp, contents } of files) {
        const row = { mode, timestamp: new Date(timestamp) };
        const Type = path.endsWith("/data") || path.endsWith("-unsigned") ? Uint8Array : Int8Array;
        if (contents !== undefined) row.contents = Type.from(atob(contents), (ch) => ch.charCodeAt(0));
        store.put(row, path);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.close(); resolve(); };
  }), { name, files });
  const snapshot = () => page.evaluate(async () => ({
    databases: await indexedDB.databases(), storage: { ...localStorage }, app: Boolean(window.jbldDbDebug),
  }));
  const before = await snapshot();
  assert.equal(before.app, false);
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    window.transactionModes = [];
    IDBDatabase.prototype.transaction = function (stores, mode = "readonly", ...args) {
      window.transactionModes.push(mode);
      return transaction.call(this, stores, mode, ...args);
    };
  });
  const full = await download();
  assert.deepEqual(full.storage, storage);
  assert.deepEqual(full.warnings, []);
  assert.deepEqual(full.database, { name, version: 21, files });
  assert.deepEqual(await page.evaluate(() => window.transactionModes), ["readonly"]);
  assert.deepEqual(await snapshot(), before);

  await page.reload();
  await page.evaluate(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("Unavailable"); } });
    Reflect.deleteProperty(Uint8Array.prototype, "toBase64"); // Older Chromium fallback.
  });
  const databaseOnly = await download();
  assert.deepEqual(databaseOnly.warnings, ["Browser records could not be read."]);
  assert.deepEqual(databaseOnly.database, full.database);
  await page.reload();
  await page.evaluate(() => { indexedDB.open = () => { throw new Error("Unavailable"); }; });
  const storageOnly = await download();
  assert.deepEqual(storageOnly.warnings, ["The database could not be copied."]);
  assert.deepEqual(storageOnly.storage, storage);
  assert.equal(storageOnly.database, null);
});

test("an edited phone export survives an isolated restore, pairing, automatic backup and reopen", async (t) => {
  const { run } = require("../../homelab/phone.cjs");
  const { readBaselineLibrary, readSnapshot, saveSnapshot } = require("../../homelab/archive.cjs");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "jbld-private-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const context = await isolatedProfile(t);
  const page = await open(context);
  page.setDefaultTimeout(60000);
  await history(page);
  // Only this disposable browser profile can see the simulated user data.
  await page.waitForFunction(async () => (await window.jbldDbDebug.algLibrarySummary()).counts?.length > 0);
  await page.evaluate(() => window.jbldDbDebug.query(
    "UPDATE alg_library_entries SET memo_word = $1, notes = $2, alternate_algs = $3 WHERE id = $4",
    ["Synthetic word", "Synthetic note", JSON.stringify(["[R, U]"]), "edge-ab"]
  ));
  await record(page);
  const menu = async (p) => {
    await p.getByRole("button", { name: "Open menu" }).click();
    await p.getByRole("button", { name: "Backup", exact: true }).click();
  };
  await menu(page);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const file = await (await downloaded).path();
  const base = await run(["pin", root, file]);
  assert.equal(base.counts.solves, 1);
  assert.equal(base.differences.memoWords, 1);
  assert.equal(base.differences.alternates, 1);
  const pairing = "https://test.private.ts.net:8743";
  const token = "p".repeat(43);
  let latest = null;
  await context.route(pairing + "/**", async (route) => {
    const req = route.request();
    assert.equal(req.headers().authorization, "Bearer " + token);
    if (req.method() === "GET" && req.url().endsWith("/v1/standard")) {
      const { entries } = await readBaselineLibrary(root);
      return route.fulfill({ json: { id: base.id, counts: base.counts, entries } });
    }
    assert.equal(req.method(), "POST");
    assert.equal(req.headers()["x-jbld-baseline"], base.id);
    const result = await saveSnapshot(root, req.postDataBuffer());
    assert.equal(req.headers()["x-jbld-digest"], result.id);
    latest = result;
    await route.fulfill({ status: 201, json: result });
  });
  await page.locator("summary").filter({ hasText: "Homelab" }).click();
  await page.getByLabel("Private pairing line").fill(pairing + "/#" + token);
  page.once("dialog", async (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Enable phone backups" }).click();
  await page.getByText("Phone library protected", { exact: true }).waitFor({timeout: 15000}).catch(async () => { throw new Error(await page.locator(".backup_status").innerText()); });
  await page.getByText(/Last verified/).waitFor({timeout: 35000}).catch(async () => { throw new Error(await page.locator(".home_backup").innerText()); });
  const backup = JSON.parse((await readSnapshot(root, latest.id)).toString("utf8"));
  assert.equal(backup.sessions[0].solves.length, 1);
  assert.equal(backup.algLibrary.entries.find(e => e.id === "edge-ab").memo_word, "Synthetic word");
  assert.ok(!JSON.stringify(backup).includes(token));
  await page.close();
  const next = await open(context);
  assert.equal((await history(next)).length, 1);
  await menu(next);
  await next.getByText("Homelab · Auto").waitFor();
  assert.equal(await next.evaluate(async () =>
    (await window.jbldDbDebug.query("SELECT memo_word FROM alg_library_entries WHERE id='edge-ab'")).rows[0].memo_word
  ), "Synthetic word");
});
