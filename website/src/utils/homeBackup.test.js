import { HomeBackup, parsePairing, phoneLibrary, uploadSnapshot } from "./homeBackup";

const id = "e".repeat(64), token = "t".repeat(43);
const origin = "https://backup.example.ts.net:8743";
const config = { baseline: "b".repeat(64), origin, token };
function setup(options = {}) {
  const work = new HomeBackup({
    config, ready: () => true, build: jest.fn(async () => ({ size: 321 })),
    digest: jest.fn(async () => id), send: jest.fn(), notify: jest.fn(), persist: jest.fn(), ...options,
  });
  return work;
}

const original = global.fetch;
afterEach(() => {
  global.fetch = original;
  jest.useRealTimers();
});

it("limits pairing to a private HTTPS origin and keeps the token out of requests' URLs", async () => {
  expect(parsePairing("  " + origin + "/#" + token + "\n")).toEqual({ token, origin });
  for (const bad of ["http://backup.example.ts.net", origin + "/other", origin + "@other.invalid",
    origin + "?key=secret", "https://jbld.example.ts.net.evil.invalid"]) {
    expect(() => parsePairing(bad + "/#" + token)).toThrow();
  }
  const pin = { id, entries: [{}], counts: { algorithms: 1, memoWords: 1 } };
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => pin });
  expect(await phoneLibrary(config)).toBe(pin);
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe(origin + "/v1/standard");
  expect(init).toMatchObject({ credentials: "omit", redirect: "error", headers: { Authorization: "Bearer " + token } });
});

it("requires the receiver to verify exactly the submitted bytes", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id, bytes: 9 }) });
  await expect(uploadSnapshot(config, { size: 3 }, id)).rejects.toThrow("verify");
  global.fetch.mockResolvedValue({ ok: false, status: 409 });
  await expect(uploadSnapshot(config, { size: 9 }, id)).rejects.toMatchObject({ permanent: true });
});

it("never builds during a solve or pending write and coalesces idle changes", async () => {
  jest.useFakeTimers();
  const work = setup({ ready: () => false });
  work.changed();
  work.changed();
  expect(jest.getTimerCount()).toBe(1);
  await work.run(true);
  expect(work.build).not.toHaveBeenCalled();
  work.ready = () => true;
  await work.run(true);
  expect(work.send).toHaveBeenCalledTimes(1);
  expect(work.persist).toHaveBeenCalledWith(expect.objectContaining({ digest: id }), config);
  await work.run(true);
  expect(work.send).toHaveBeenCalledTimes(1);
  expect(work.build.mock.calls[1][0]).toBe(work.build.mock.calls[0][0]);
  work.stop();
});

it("invalidates an export if a recording changes during assembly", async () => {
  jest.useFakeTimers();
  const work = setup();
  work.digest.mockImplementation(async () => { work.changed(); return id; });
  await work.run();
  expect(work.send).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(1);
  work.stop();
});

it("keeps changes during an upload pending and never reconnects after disconnect", async () => {
  jest.useFakeTimers();
  const work = setup();
  work.send.mockImplementationOnce(async () => { work.changed(); await work.run(true); });
  await work.run();
  expect(work.send).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(1);
  work.digest.mockResolvedValue("f".repeat(64));
  work.send.mockImplementationOnce(async () => work.stop());
  await work.run(true);
  expect(work.send.mock.calls[1][3].aborted).toBe(true);
  expect(work.persist).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it("retries outages, stops for a rejected baseline and retains the last good receipt", async () => {
  jest.useFakeTimers();
  const work = setup();
  work.send.mockRejectedValueOnce(new Error("offline"));
  await work.run();
  expect(jest.getTimerCount()).toBe(1);
  work.send.mockRejectedValueOnce(Object.assign(new Error("check phone"), { permanent: true }));
  await work.run();
  work.changed();
  expect(jest.getTimerCount()).toBe(0);
  expect(work.persist).not.toHaveBeenCalled();
  await work.run(true);
  expect(work.persist).toHaveBeenCalledTimes(1);
});
