// CRA's network manifest lists the hashed assets for the deployed app. Workbox
// deliberately excludes this manifest from the offline precache.
function hasReleaseAssets(doc, base, assets) {
  const loaded = new Set(Array.from(doc.querySelectorAll('script[src], link[rel="stylesheet"][href]'),
    (element) => new URL(element.getAttribute("src") || element.getAttribute("href"), base).href));
  return assets.every((asset) => loaded.has(new URL(asset, base).href));
}

async function fetchReleaseAssets(scope) {
  const url = new URL("asset-manifest.json", scope);
  url.searchParams.set("check", Date.now());
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 30000);
  try {
    const response = await fetch(url.href, { cache: "no-store", signal: abort.signal });
    if (!response.ok) throw new Error();
    const { files } = await response.json();
    if (!files || !files["main.js"]) throw new Error();
    return [files["main.js"], files["main.css"]].filter(Boolean);
  } catch (_error) {
    throw new Error("Couldn’t check for an update. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
}

function waitForWorker(worker, activate = false) {
  const container = navigator.serviceWorker;
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      worker.removeEventListener("statechange", check);
      container.removeEventListener("controllerchange", check);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (worker.state === "redundant") {
        finish(new Error("The update didn’t finish installing. Try Update app again."));
      } else if (activate
        ? worker.state === "activated" && container.controller === worker
        : ["installed", "activating", "activated"].includes(worker.state)) {
        finish();
      }
    };
    const timeout = setTimeout(() => finish(new Error("The update is taking longer than expected. Try again.")), 120000);
    worker.addEventListener("statechange", check);
    container.addEventListener("controllerchange", check);
    check();
    if (activate && worker.state === "installed") {
      try {
        worker.postMessage({ type: "SKIP_WAITING" });
      } catch (error) {
        finish(error);
      }
    }
  });
}

async function prepareWorker(worker, onProgress) {
  if (worker.state === "installing") onProgress("Downloading the update…");
  await waitForWorker(worker);
  return () => waitForWorker(worker, true);
}

async function verifyShell(url, scope, assets) {
  const response = await fetch(url, { cache: "reload" });
  const shell = new DOMParser().parseFromString(await response.text(), "text/html");
  if (!response.ok || !hasReleaseAssets(shell, scope, assets)) {
    throw new Error("The new version is still reaching this device. Try Update app again in a moment.");
  }
}

export async function getAppUpdate(onProgress = () => {}) {
  const scope = new URL(`${process.env.PUBLIC_URL || "."}/`, document.baseURI);
  const container = navigator.serviceWorker;
  const found = container && await container.getRegistration(scope.href);
  // getRegistration can return a parent site's registration on shared hosts.
  let registration = found && found.scope === scope.href ? found : null;
  if (!navigator.onLine) {
    if (registration && registration.active && registration.waiting) {
      return prepareWorker(registration.waiting, onProgress);
    }
    throw new Error("You’re offline. Reconnect to check for an update.");
  }

  let assets;
  try {
    assets = await fetchReleaseAssets(scope);
  } catch (error) {
    // A device can report online after it has actually lost its connection.
    if (registration?.active && registration.waiting) return prepareWorker(registration.waiting, onProgress);
    throw error;
  }
  const current = hasReleaseAssets(document, scope, assets);
  if (!container) {
    return current ? null : () => verifyShell(window.location.href, scope, assets);
  }

  if (registration?.active) {
    if (!registration.installing) {
      try {
        await registration.update();
      } catch (error) {
        if (!registration.waiting) throw error;
      }
    }
    // A worker-only release can leave the main script and stylesheet unchanged.
    if (current && !registration.installing && !registration.waiting) return null;
  } else if (current) {
    return null;
  } else if (!registration) {
    registration = await container.register(new URL("service-worker.js", scope).href, {
      scope: scope.href, updateViaCache: "none",
    });
  }
  const worker = registration.installing || registration.waiting || registration.active;
  if (!worker) throw new Error("The update isn’t ready yet. Try again in a moment.");
  const activate = await prepareWorker(worker, onProgress);
  return async () => {
    await activate();
    // Another tab may already have activated the new worker, leaving this
    // document on older JS. Verify the shell this worker will serve on reload.
    await verifyShell(new URL("index.html", scope).href, scope, assets);
  };
}
