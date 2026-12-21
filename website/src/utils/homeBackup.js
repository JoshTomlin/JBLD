// Device-only pairing. No credentials are included in the portable JSON
// backup, library export, route, error messages or application settings.
import { HOME_BACKUP_DEVICE_KEY as deviceKey, queryLocalDatabase } from "./localDatabase";

const interval = 15 * 60 * 1000;
const validDigest = (value) => /^[a-f0-9]{64}$/.test(value);
const permanent = (message) => Object.assign(new Error(message), { permanent: true });

export function parsePairing(text) {
  const match = /^https:\/\/([a-z0-9-]+\.[a-z0-9-]+\.ts\.net(?::\d{1,5})?)\/#([a-zA-Z0-9_-]{43})$/.exec(text.trim());
  if (!match) throw permanent("Paste the private pairing line from your homelab.");
  return { origin: "https://" + match[1], token: match[2] };
}

async function request(config, url, options = {}) {
  // Validate previously saved settings too. Never follow redirects with the file.
  const { origin, token } = parsePairing(config.origin + "/#" + config.token);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new Error("Disconnected.");
  options.signal?.addEventListener("abort", cancel);
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(origin + url, {
      ...options, mode: "cors", credentials: "omit", cache: "no-store", redirect: "error",
      referrerPolicy: "no-referrer", signal: controller.signal,
      headers: { ...options.headers, Authorization: "Bearer " + token },
    });
    if (response.status === 409) throw permanent("Check the phone backup and personal library on the homelab.");
    if (response.status === 507) throw permanent("Homelab storage is low. Older backups have been kept.");
    if (response.status === 403) throw permanent("Check your homelab pairing.");
    if (response.status >= 400 && response.status < 500) throw permanent("The homelab rejected this backup.");
    if (!response.ok) throw new Error();
    return await response.json();
  } catch (error) {
    if (error.permanent) throw error;
    throw new Error("Homelab unavailable. Check Tailscale.");
  } finally {
    options.signal?.removeEventListener("abort", cancel);
    clearTimeout(timeout);
  }
}

export async function phoneLibrary(config) {
  const data = await request(config, "/v1/standard");
  if (!validDigest(data?.id) || !Array.isArray(data?.entries) || !data.entries.length ||
      data.entries.length !== data.counts?.algorithms || !(data.counts.memoWords > 0)) {
    throw permanent("The phone library could not be verified.");
  }
  return data;
}

export async function savePairing(config) {
  if (!config) return queryLocalDatabase("DELETE FROM app_meta WHERE key = $1", [deviceKey]);
  return queryLocalDatabase(`INSERT INTO app_meta (key, value_json) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
  [deviceKey, JSON.stringify(config)]);
}

export async function readPairing() {
  const { rows } = await queryLocalDatabase("SELECT value_json FROM app_meta WHERE key = $1", [deviceKey]);
  if (!rows.length) return null;
  const config = JSON.parse(rows[0].value_json);
  parsePairing(config.origin + "/#" + config.token);
  if (!validDigest(config.baseline)) throw permanent("Check your phone backup.");
  return config;
}

// A late reply cannot recreate a deleted device or overwrite a new pairing.
async function receipt(next, previous) {
  const { rows } = await queryLocalDatabase(
    "UPDATE app_meta SET value_json = $1, updated_at = now() WHERE key = $2 AND value_json = $3 RETURNING key",
    [JSON.stringify(next), deviceKey, JSON.stringify(previous)]);
  if (!rows.length) throw permanent("Pairing changed. Reopen JBLD.");
}

async function hash(blob) {
  const digest = await window.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function uploadSnapshot(config, blob, id, signal) {
  if (!validDigest(config.baseline) || !validDigest(id)) throw permanent("Invalid backup identity.");
  const result = await request(config, "/v1/snapshots", {
    method: "POST", body: blob, signal,
    headers: { "Content-Type": "application/json", "X-JBLD-Baseline": config.baseline, "X-JBLD-Digest": id },
  });
  if (result?.id !== id || result.bytes !== blob.size) throw new Error("The homelab did not verify this copy.");
}

// Local saves never wait for a network request. Changes made while a copy is
// being prepared invalidate it. Changes made during upload get their own turn.
export class HomeBackup {
  constructor({ config, ready, build, notify, send = uploadSnapshot, digest = hash, persist = receipt }) {
    Object.assign(this, { config, ready, build, notify, send, digest, persist });
    this.generation = 0;
    this.backoff = 30000;
    this.closed = this.busy = false;
    this.controller = new AbortController();
  }

  stop() {
    this.closed = true;
    this.controller.abort();
    clearTimeout(this.timer);
  }

  schedule(delay) {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.run(); }, delay);
  }

  resume() {
    if (this.timer && !this.busy && !this.blocked) this.schedule(3000);
  }

  changed = () => {
    if (this.closed) return;
    this.generation++;
    if (this.busy || this.blocked) return;
    this.schedule(Math.max(12000, (this.config.savedAt || 0) + interval - Date.now()));
  };

  async run(force = false) {
    if (this.closed || this.busy || (this.blocked && !force)) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.blocked = false;
    if (!this.ready()) {
      if (force) this.notify("Waiting for local saves or a connection.");
      this.schedule(30000);
      return;
    }
    const revision = this.generation;
    const current = () => !this.closed && revision === this.generation && this.ready();
    this.busy = true;
    try {
      this.notify("Checking backup…");
      // Reuse the previous export timestamp for comparison on reopen. A new
      // timestamp alone should never generate another full file.
      const previous = this.config.exportedAt;
      let exportedAt = previous || new Date().toISOString();
      let blob = await this.build(exportedAt);
      let id = await this.digest(blob);
      if (!current()) return;
      if (id === this.config.digest) {
        this.notify("", this.config.savedAt);
        return;
      }
      if (previous) {
        exportedAt = new Date().toISOString();
        blob = await this.build(exportedAt);
        id = await this.digest(blob);
        if (!current()) return;
      }
      this.notify("Sending backup…");
      await this.send(this.config, blob, id, this.controller.signal);
      if (this.closed) return;
      const next = { ...this.config, exportedAt, digest: id, savedAt: Date.now() };
      await this.persist(next, this.config);
      if (this.closed) return;
      this.config = next;
      this.backoff = 30000;
      this.notify("", next.savedAt);
    } catch (error) {
      if (this.closed) return;
      this.blocked = Boolean(error.permanent);
      this.notify(this.blocked ? error.message : "Backup pending. Retrying automatically.");
      if (!this.blocked) {
        this.schedule(this.backoff);
        this.backoff = Math.min(interval, this.backoff * 2);
      }
    } finally {
      this.busy = false;
      if (!this.closed && !this.blocked && !current()) {
        this.notify("New changes pending.");
        this.changed();
      }
    }
  }
}
