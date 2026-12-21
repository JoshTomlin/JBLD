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

test("closing a second JBLD window cannot roll back a solve from the first window", async (t) => {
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
