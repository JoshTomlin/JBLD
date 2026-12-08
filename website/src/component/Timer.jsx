// based on https://codesandbox.io/s/31rvox7ojm Patryk Mazurkiewicz patmaz
import React from "react";

class Timer extends React.Component {
  constructor(props) {
    super(props);

    this.state = {
      start_time: null,
      update_ref: null,
      ready_state: "",
      running: false,
      currentTimeMs: 0,
      currentTimeSec: 0,
      currentTimeMin: 0,
      pressKeyTimeCount: null,
    };
    this.holdTimeout = null;
    this.pointerHold = null;
  }

  componentDidMount() {
    this.syncDisplayTimeFromProps(this.props.displayTimeMs);
    window.addEventListener("keydown", this.handlePageKeyDown);
  }

  handlePageKeyDown = (event) => {
    if (event.target === document.body && event.key === " " && !document.querySelector("dialog[open]")) {
      document.getElementById("timer_element_2").focus({ preventScroll: true });
      this.handle_key_press_down(event);
    }
  };

  componentDidUpdate(prevProps) {
    if (prevProps.displayTimeMs !== this.props.displayTimeMs && !this.state.running) {
      this.syncDisplayTimeFromProps(this.props.displayTimeMs);
    }
  }

  formatDisplayTime = () => {
    const minutes = this.state.currentTimeMin;
    const seconds = String(this.state.currentTimeSec).padStart(2, "0");
    const hundredths = String(Math.floor(this.state.currentTimeMs / 10)).padStart(2, "0");

    if (minutes > 0) {
      return `${minutes}:${seconds}.${hundredths}`;
    }

    return `${seconds}.${hundredths}`;
  };

  start = () => {
    if (!this.state.running) {
      this.setState({ start_time: Date.now() });
      this.setState({ update_ref: Date.now() });
      this.setState({ running: true });
      this.watch = setInterval(() => this.pace(), 10);
    }
  };

  stop = () => {
    this.setState({ running: false });
    clearInterval(this.watch);
    this.pace();
  };

  canStop = () => {
    const minStopDelayMs = this.props.minStopDelayMs || 350;
    if (!this.state.start_time) {
      return false;
    }
    return Date.now() - this.state.start_time >= minStopDelayMs;
  };

  pace = () => {
    const diff = Date.now() - this.state.start_time;
    this.setState({ currentTimeMs: diff % 1000 });
    this.setState({ update_ref: Date.now() });
    this.setState({ currentTimeSec: Math.floor(diff / 1000) % 60 });
    this.setState({ currentTimeMin: Math.floor(diff / 1000 / 60) });
  };

  reset = () => {
    this.setState({
      currentTimeMs: 0,
      currentTimeSec: 0,
      currentTimeMin: 0,
    });
  };

  syncDisplayTimeFromProps = (timeMs) => {
    const safeTimeMs = Number.isFinite(timeMs) && timeMs > 0 ? Math.floor(timeMs) : 0;
    this.setState({
      currentTimeMs: safeTimeMs % 1000,
      currentTimeSec: Math.floor(safeTimeMs / 1000) % 60,
      currentTimeMin: Math.floor(safeTimeMs / 1000 / 60),
    });
  };

  componentWillUnmount() {
    window.removeEventListener("keydown", this.handlePageKeyDown);
    if (this.holdTimeout) {
      clearTimeout(this.holdTimeout);
      this.holdTimeout = null;
    }
    clearInterval(this.watch);
  }

  startHold = () => {
    if (this.state.running) {
      return;
    }

    if (this.holdTimeout) {
      clearTimeout(this.holdTimeout);
    }

    this.setState({ pressKeyTimeCount: Date.now(), ready_state: "text-info" });
    this.holdTimeout = setTimeout(() => {
      this.setState({ ready_state: "text-success" });
      this.holdTimeout = null;
    }, 180);
  };

  cancelHold = () => {
    if (this.holdTimeout) {
      clearTimeout(this.holdTimeout);
      this.holdTimeout = null;
    }
    this.setState({ ready_state: "", pressKeyTimeCount: null });
  };

  handlePointerDown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    if (this.state.running) {
      if (this.canStop()) {
        this.stop();
        this.props.onStop(this.state.update_ref);
      }
      return;
    }

    this.pointerHold = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    this.startHold();
  };

  cancelPointerHold = (event) => {
    if (this.pointerHold && this.pointerHold.id === event.pointerId) {
      this.pointerHold = null;
      this.cancelHold();
    }
  };

  handlePointerMove = (event) => {
    const hold = this.pointerHold;
    if (hold && hold.id === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 8) {
      this.cancelPointerHold(event);
    }
  };

  handlePointerUp = (event) => {
    if (!this.pointerHold || this.pointerHold.id !== event.pointerId) return;
    const canStart = this.state.ready_state === "text-success";
    this.cancelPointerHold(event);
    if (canStart) {
      this.reset();
      this.start();
      this.props.onStart(Date.now());
    }
  };

  handle_key_press_up = (event) => {
    if (event.key !== " " && event.key !== "Enter") {
      return;
    }

    if (this.state.running) {
      return;
    }

    const canStart = this.state.ready_state === "text-success";
    this.cancelHold();
    if (canStart) {
      this.reset();
      this.start();
      this.props.onStart(Date.now());
    }
  };
  handle_key_press_down = (event) => {
    if (event.key !== " " && event.key !== "Enter") {
      return;
    }

    event.preventDefault();

    if (this.state.running) {
      if (!this.canStop()) {
        return;
      }
      this.cancelHold();
      this.stop();
      this.props.onStop(this.state.update_ref);
      return;
    }

    if (this.state.pressKeyTimeCount == null) {
      this.startHold();
    }
  };

  render() {
    const canConnect = this.props.onConnect && this.props.solve_status === "Connect Cube" &&
      !this.state.running && !this.state.ready_state;
    return (
      <div className="timer_surface">
        <div
          id="timer_element_2"
          className="timer_gesture_area"
          role="button"
          aria-label={this.state.running ? "Stop timer" : "Hold to start timer"}
          tabIndex="0"
          onKeyUp={this.handle_key_press_up}
          onKeyDown={this.handle_key_press_down}
          onPointerDown={this.handlePointerDown}
          onPointerMove={this.handlePointerMove}
          onPointerUp={this.handlePointerUp}
          onPointerCancel={this.cancelPointerHold}
          onLostPointerCapture={this.cancelPointerHold}
          onContextMenu={(event) => event.preventDefault()}
        />
        <div className={`timer_status_wrap ${this.state.ready_state}`}>
          {canConnect ? (
            <>
              <button type="button" className="timer_connect" onClick={this.props.onConnect}>Connect cube</button>
              {this.props.onScanAllDevices && (
                <button type="button" className="timer_connect" onClick={this.props.onScanAllDevices}>Scan all devices</button>
              )}
            </>
          ) : <div className="solve_status">
            {this.state.running
              ? "Tap to stop"
              : this.state.ready_state === "text-success"
              ? "Release to start"
              : this.state.ready_state === "text-info"
              ? "Hold..."
              : this.props.solve_status}
          </div>}
        </div>
        <div className="timer_on_screen">
          {this.formatDisplayTime()}
        </div>
        {this.props.footer ? <div className="timer_footer">{this.props.footer}</div> : null}
      </div>
    );
  }
}

export default Timer;
