import { getAppUpdate } from "./appUpdate";

const scope = new URL("/JBLD/", window.location.href).href;
const originalFetch = global.fetch;

function worker(state) {
  return Object.assign(new EventTarget(), { state, postMessage: jest.fn() });
}

function releaseMarkup(version) {
  return `<script src="./static/js/main.${version}.js"></script><link rel="stylesheet" href="./static/css/main.${version}.css">`;
}

function reportRelease(version) {
  global.fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      files: {
        "main.js": `./static/js/main.${version}.js`,
        "main.css": `./static/css/main.${version}.css`,
      },
    }),
  });
}

let workers;
let registration;

beforeEach(() => {
  const active = worker("activated");
  registration = { scope, active, waiting: null, installing: null, update: jest.fn().mockResolvedValue(undefined) };
  workers = Object.assign(new EventTarget(), {
    controller: active,
    getRegistration: jest.fn().mockResolvedValue(registration),
    register: jest.fn(),
  });
  Object.defineProperty(navigator, "serviceWorker", { value: workers, configurable: true });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  window.history.replaceState(null, "", "/JBLD/");
  document.head.innerHTML = releaseMarkup("current");
  global.fetch = jest.fn();
});

afterEach(() => {
  document.head.innerHTML = "";
  window.history.replaceState(null, "", "/");
  delete navigator.serviceWorker;
  delete navigator.onLine;
  if (originalFetch) global.fetch = originalFetch;
  else delete global.fetch;
});

it("checks the network manifest for this project and leaves a current app open", async () => {
  reportRelease("current");
  expect(await getAppUpdate()).toBeNull();
  expect(workers.getRegistration).toHaveBeenCalledWith(scope);
  const [url, options] = global.fetch.mock.calls[0];
  expect(new URL(url).pathname).toBe("/JBLD/asset-manifest.json");
  expect(options.cache).toBe("no-store");
  expect(registration.update).toHaveBeenCalledTimes(1);
  expect(workers.register).not.toHaveBeenCalled();
});

it("keeps the app usable offline and ignores a parent site's pending worker", async () => {
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  const otherWorker = worker("installed");
  registration.scope = new URL("/", scope).href;
  registration.waiting = otherWorker;
  await expect(getAppUpdate()).rejects.toThrow(/offline/i);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(otherWorker.postMessage).not.toHaveBeenCalled();
  expect(workers.controller).toBe(registration.active);
});

it.each(["activation", "controller change"])(
  "applies a downloaded update offline and waits for both worker signals when %s arrives first",
  async (firstSignal) => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const next = worker("installed");
    registration.waiting = next;
    const apply = await getAppUpdate();
    expect(next.postMessage).not.toHaveBeenCalled();
    const completed = jest.fn();
    const applying = apply().then(completed);
    expect(next.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });

    const activate = () => {
      next.state = "activated";
      next.dispatchEvent(new Event("statechange"));
    };
    const takeControl = () => {
      workers.controller = next;
      workers.dispatchEvent(new Event("controllerchange"));
    };
    const [first, second] = firstSignal === "activation" ? [activate, takeControl] : [takeControl, activate];
    first();
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    second();
    await applying;
    expect(completed).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
  }
);

it("waits for a worker discovered by update() to finish installing before offering to apply it", async () => {
  reportRelease("latest");
  global.fetch.mockResolvedValueOnce({ ok: true, text: async () => releaseMarkup("latest") });
  const next = worker("installing");
  registration.update.mockImplementation(async () => { registration.installing = next; });
  let installationStarted;
  const downloading = new Promise((resolve) => { installationStarted = resolve; });
  const prepared = jest.fn();
  const checking = getAppUpdate(installationStarted).then((apply) => { prepared(); return apply; });

  await downloading;
  expect(prepared).not.toHaveBeenCalled();
  expect(next.postMessage).not.toHaveBeenCalled();
  next.state = "installed";
  registration.installing = null;
  registration.waiting = next;
  next.dispatchEvent(new Event("statechange"));
  const apply = await checking;
  expect(next.postMessage).not.toHaveBeenCalled();

  const applying = apply();
  expect(next.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  workers.controller = next;
  next.state = "activated";
  next.dispatchEvent(new Event("statechange"));
  await expect(applying).resolves.toBeUndefined();
});

it.each(["latest", "current"])("checks the %s shell when another tab already activated a worker", async (shellVersion) => {
  reportRelease("latest");
  global.fetch.mockResolvedValueOnce({ ok: true, text: async () => releaseMarkup(shellVersion) });
  const apply = await getAppUpdate();
  expect(registration.update).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledTimes(1);

  const applying = apply();
  if (shellVersion === "latest") await expect(applying).resolves.toBeUndefined();
  else await expect(applying).rejects.toThrow(/try update app again/i);
  expect(global.fetch.mock.calls[1][0]).toBe(new URL("index.html", scope).href);
  expect(registration.active.postMessage).not.toHaveBeenCalled();
});


it("finds a worker-only release even when the page assets are current", async () => {
  reportRelease("current");
  registration.update.mockImplementation(async () => { registration.waiting = worker("installed"); });
  expect(typeof await getAppUpdate()).toBe("function");
});

it("uses a downloaded update when the connection drops during the manifest check", async () => {
  global.fetch.mockRejectedValueOnce(new TypeError("Network error"));
  registration.waiting = worker("installed");
  expect(typeof await getAppUpdate()).toBe("function");
});
