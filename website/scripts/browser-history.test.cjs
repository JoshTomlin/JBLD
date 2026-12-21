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
