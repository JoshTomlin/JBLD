const faces = "URFDLB";

function isCubeState(facelets) {
  if (typeof facelets !== "string" || facelets.length !== 54) return false;
  return Array.from(faces).every((face, index) =>
    facelets[index * 9 + 4] === face && facelets.split(face).length === 10
  );
}

export function subscribeGanCube(cube, onEvent, onSnapshot) {
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  let subscription;
  let verified = false;
  let closed = false;

  function close(error) {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    subscription?.unsubscribe();
    rejectReady(error);
  }

  function disconnect(event = { type: "DISCONNECT" }) {
    if (closed) return;
    close(new Error("The cube disconnected."));
    if (verified) onEvent(event);
  }

  const timeout = setTimeout(() => {
    const error = new Error("No cube state received. Check the cube’s Bluetooth address and reconnect.");
    error.name = "GanStateTimeout";
    close(error);
  }, 8000);

  try {
    subscription = cube.events$.subscribe({
      next(event) {
        if (closed) return;
        if (event.type === "DISCONNECT") {
          disconnect(event);
        } else if (!verified && event.type === "FACELETS" && isCubeState(event.facelets)) {
          verified = true;
          clearTimeout(timeout);
          onEvent(event);
          // A device can disconnect in the same burst as its first state.
          Promise.resolve().then(() => { if (!closed) resolveReady(); });
        } else if (verified && event.type === "FACELETS" && isCubeState(event.facelets)) {
          onSnapshot?.(event);
        } else if (verified && event.type === "MOVE") {
          onEvent(event);
        }
      },
      error(error) {
        if (verified) disconnect();
        else close(error);
      },
      complete: () => disconnect(),
    });
    if (closed) {
      subscription.unsubscribe();
    } else {
      // GAN drivers discard moves until their first facelets response.
      Promise.resolve(cube.sendCubeCommand({ type: "REQUEST_FACELETS" })).catch((error) => {
        if (!verified) close(error);
      });
    }
  } catch (error) {
    close(error);
  }

  return { ready, unsubscribe: () => close(new Error("Cube connection cancelled.")) };
}
