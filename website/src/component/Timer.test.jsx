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

it("keeps the connection control separate from the timer gesture", () => {
  const onStart = jest.fn();
  const onConnect = jest.fn();
  render(<Timer solve_status="Connect Cube" displayTimeMs={0} onStart={onStart} onConnect={onConnect} />);
  const connect = screen.getByRole("button", { name: "Connect cube" });
  fireEvent.mouseDown(connect, { button: 0 });
  fireEvent.mouseUp(connect, { button: 0 });
  fireEvent.click(connect);
  expect(onConnect).toHaveBeenCalledTimes(1);
  expect(onStart).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Hold to start timer" }).contains(connect)).toBe(false);
});

it("cancels a displaced or interrupted touch hold and starts on a stationary release", () => {
  jest.useFakeTimers();
  try {
    const onStart = jest.fn();
    render(<Timer displayTimeMs={4050} onStart={onStart} />);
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
  } finally {
    jest.useRealTimers();
  }
});
