import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Timer from "./Timer";

it("displays hundredths consistently across the first tenth of a second", () => {
  const { rerender } = render(<Timer displayTimeMs={4050} />);
  screen.getByText("04.05");
  rerender(<Timer displayTimeMs={4090} />);
  screen.getByText("04.09");
  rerender(<Timer displayTimeMs={4100} />);
  screen.getByText("04.10");
});

it("keeps Bluetooth controls outside the timer and retains solve status while connected", () => {
  const { rerender } = render(<Timer solve_status="Connect Cube" displayTimeMs={0} />);
  expect(screen.queryByText(/connect cube/i)).toBeNull();
  expect(screen.getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Hold to start timer" })]);
  rerender(<Timer solve_status="Scrambling" displayTimeMs={0} />);
  screen.getByText("Scrambling");
});

it("cancels a displaced or interrupted touch hold and starts on a stationary release", () => {
  jest.useFakeTimers();
  try {
    const onStart = jest.fn();
    const { unmount } = render(<Timer displayTimeMs={4050} onStart={onStart} />);
    const surface = screen.getByRole("button", { name: "Hold to start timer" });
    surface.setPointerCapture = jest.fn();
    const touch = (type, clientY = 120) => {
      // jsdom has MouseEvent coordinates but no native PointerEvent constructor.
      const event = new MouseEvent(type, { bubbles: true, clientX: 40, clientY });
      fireEvent(surface, Object.assign(event, { pointerId: 1, pointerType: "touch", isPrimary: true }));
    };
    const waitForHold = () => act(() => { jest.advanceTimersByTime(200); });

    touch("pointerdown");
    waitForHold();
    touch("pointermove", 96);
    touch("pointerup", 96);
    touch("pointerdown");
    touch("pointercancel");
    waitForHold();
    touch("pointerup");
    expect(onStart).not.toHaveBeenCalled();
    screen.getByText("04.05");

    touch("pointerdown");
    touch("pointermove", 121);
    waitForHold();
    touch("pointerup", 121);
    expect(onStart).toHaveBeenCalledTimes(1);
    screen.getByRole("button", { name: "Stop timer" });
    unmount();
  } finally {
    jest.useRealTimers();
  }
});

it("uses the stop event clock and blocks restart until final turns arrive", () => {
  jest.useFakeTimers();
  const clock = jest.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const onStart = jest.fn();
    const onStop = jest.fn();
    const props = { onStart, onStop };
    const { rerender, unmount } = render(<Timer {...props} />);
    const surface = screen.getByRole("button");
    const hold = () => {
      fireEvent.keyDown(surface, { key: " " });
      act(() => { jest.advanceTimersByTime(200); });
      fireEvent.keyUp(surface, { key: " " });
    };
    hold();
    clock.mockReturnValue(1743);
    fireEvent.keyDown(surface, { key: " " });
    expect(onStop).toHaveBeenCalledWith(1743);
    rerender(<Timer {...props} finishing />);
    hold();
    expect(onStart).toHaveBeenCalledTimes(1);
    rerender(<Timer {...props} />);
    hold();
    expect(onStart).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    clock.mockRestore();
    jest.useRealTimers();
  }
});
