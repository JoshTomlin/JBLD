import { Subject } from "rxjs";
import { subscribeGanCube } from "./ganConnection";

const facelets = { type: "FACELETS", facelets: "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB" };
const move = { type: "MOVE", move: "R" };
const disconnect = { type: "DISCONNECT" };

function setup(write = () => Promise.resolve()) {
  const events$ = new Subject();
  const sendCubeCommand = jest.fn(() => write(events$));
  const onEvent = jest.fn();
  const connection = subscribeGanCube({ events$, sendCubeCommand }, onEvent);
  return { ...connection, events$, onEvent, sendCubeCommand };
}

it("requests state after subscribing and delivers the first verified move in order", async () => {
  const connection = setup((events) => {
    events.next(move);
    events.next({ type: "FACELETS", facelets: "U".repeat(54) });
    events.next(facelets);
    events.next(move);
  });
  expect(connection.sendCubeCommand).toHaveBeenCalledWith({ type: "REQUEST_FACELETS" });
  expect(connection.onEvent.mock.calls).toEqual([[facelets], [move]]);
  await connection.ready;
  connection.events$.next(disconnect);
  connection.events$.next(move);
  expect(connection.onEvent.mock.calls).toEqual([[facelets], [move], [disconnect]]);
  expect(connection.events$.observers).toHaveLength(0);
});

it("rejects a same-burst disconnect even when it follows a state reply", async () => {
  const connection = setup();
  connection.events$.next(facelets);
  connection.events$.next(disconnect);
  await expect(connection.ready).rejects.toThrow(/disconnected/i);
  expect(connection.onEvent.mock.calls).toEqual([[facelets], [disconnect]]);
});

it("rejects failed writes and unsubscribes", async () => {
  const error = new Error("GATT disconnected");
  const connection = setup(() => Promise.reject(error));
  await expect(connection.ready).rejects.toBe(error);
  expect(connection.events$.observers).toHaveLength(0);
});

it("rejects on cancellation and ignores notifications from the expired connection", async () => {
  const connection = setup();
  connection.unsubscribe();
  await expect(connection.ready).rejects.toThrow(/cancelled/i);
  connection.events$.next(facelets);
  expect(connection.onEvent).not.toHaveBeenCalled();
  expect(connection.events$.observers).toHaveLength(0);
});

it("times out a device that only sends invalid state, even if the GATT write hangs", async () => {
  jest.useFakeTimers();
  try {
    const connection = setup(() => new Promise(() => {}));
    connection.events$.next({ ...facelets, facelets: facelets.facelets.replace("U", "R") });
    connection.events$.next(move);
    jest.advanceTimersByTime(8000);
    await expect(connection.ready).rejects.toMatchObject({ name: "GanStateTimeout" });
    expect(connection.onEvent).not.toHaveBeenCalled();
    expect(connection.events$.observers).toHaveLength(0);
  } finally {
    jest.useRealTimers();
  }
});

it("forwards subsequent snapshots separately without resetting the move stream", async () => {
  const events$ = new Subject();
  const onEvent = jest.fn();
  const onSnapshot = jest.fn();
  const connection = subscribeGanCube({ events$, sendCubeCommand: jest.fn() }, onEvent, onSnapshot);
  events$.next(facelets);
  await connection.ready;
  events$.next(move);
  events$.next({ ...facelets, serial: 12 });
  expect(onSnapshot).toHaveBeenCalledWith({ ...facelets, serial: 12 });
  expect(onEvent.mock.calls).toEqual([[facelets], [move]]);
  connection.unsubscribe();
});
