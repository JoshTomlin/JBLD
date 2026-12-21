import { startHistoryOwner } from "./historyOwner";

it("waits before reading shared storage and takes ownership as soon as the lock is available", () => {
  jest.useFakeTimers();
  try {
    let grant;
    const locks = { request: jest.fn((name, callback) => {
      grant = callback;
      return new Promise(() => {});
    }) };
    const waiting = jest.fn(), start = jest.fn();
    startHistoryOwner({ locks, start, waiting, failed: jest.fn() });
    jest.advanceTimersByTime(1000);
    expect(waiting).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(grant()).toBeInstanceOf(Promise);
    expect(start).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it("allows older single-window browsers but never bypasses a failed lock request", async () => {
  const start = jest.fn(), failed = jest.fn();
  const error = new Error("Storage blocked");
  const locks = { request: () => Promise.reject(error) };
  startHistoryOwner({ locks, start, failed, waiting: jest.fn() });
  await Promise.resolve();
  expect(failed).toHaveBeenCalledWith(error);
  expect(start).not.toHaveBeenCalled();
  startHistoryOwner({ start });
  expect(start).toHaveBeenCalledTimes(1);
});
