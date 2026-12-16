// Flask lists only the latest 50 solves per session and sends timelines
// separately. Supabase omits local result annotations and recording context.
// Keep unchanged row references so a repeated sync produces no database writes.
export function mergeRemoteSolve(local, remote) {
  if (!remote || String(remote.id) !== String(local.id)) return local;
  const patch = {};
  const edited = local.manualResult || local.unpenalized_time != null || local.result_penalty ||
    local.dnf_reason || local.dnf_confirmation;
  const newer = !edited && remote.updatedAt > (local.updatedAt || local.date || 0);
  if (newer) {
    for (const field of ["updatedAt", "DNF", "time_solve", "txt_solve", "link"]) {
      if (remote[field] != null && remote[field] !== "") patch[field] = remote[field];
    }
  }
  for (const field of ["scramble", "solve", "txt_solve", "link", "cube_orientation", "recordingContext"]) {
    if (!local[field] && remote[field]) patch[field] = remote[field];
  }
  if (!local.comm_stats?.length && remote.comm_stats?.length) patch.comm_stats = remote.comm_stats;
  const timeline = local.move_timeline || [];
  if (remote.move_timeline?.length > timeline.length &&
      timeline.every((row, i) => row?.notation === remote.move_timeline[i]?.notation)) {
    patch.move_timeline = remote.move_timeline;
  }
  return Object.keys(patch).length ? { ...local, ...patch } : local;
}

export function mergeRemoteSessions(local, remote, { server = false } = {}) {
  const groups = new Map();
  // Solve IDs are global in the database. A remote copy in the previous
  // session after a move can enrich the local row, never create a second one.
  const owners = new Map();
  function collect(session, incoming) {
    if (session?.id == null) return;
    const key = String(session.id);
    let group = groups.get(key);
    if (!group) {
      group = { session, solves: [] };
      groups.set(key, group);
    } else if (incoming && !server && session.updatedAt > (group.session.updatedAt || 0)) {
      // Only Supabase syncs session renames. Flask updates its session time
      // for every solve, even when its name is an out-of-date default.
      group.session = { ...group.session, name: session.name || group.session.name, updatedAt: session.updatedAt };
    }
    for (const solve of session.solves || []) {
      if (!solve) continue;
      const id = solve.id == null ? null : String(solve.id);
      const owner = id && owners.get(id);
      if (owner) {
        const { solves, index } = owner;
        solves[index] = mergeRemoteSolve(solves[index], solve);
      } else {
        if (id) owners.set(id, { solves: group.solves, index: group.solves.length });
        group.solves.push(solve);
      }
    }
  }
  for (const session of local || []) collect(session, false);
  for (const session of remote || []) collect(session, true);
  return Array.from(groups.values(), ({ session, solves }) => {
    solves.sort((a, b) => a.date - b.date);
    if (solves.length === session.solves?.length && solves.every((solve, i) => solve === session.solves[i])) {
      return session;
    }
    return { ...session, solves };
  }).sort((a, b) => a.createdAt - b.createdAt);
}

// The Flask save response has comms but no move rows. Capture the raw input
// with its original indices so replay remains available offline.
export function withServerRecording(solve, setting) {
  if (!setting?.RECORDING) return solve;
  const turns = (setting.SOLVE || "").trim().split(/\s+/).filter(Boolean);
  let offsets = setting.SOLVE_TIME_MOVES;
  if (typeof offsets === "string") {
    try { offsets = JSON.parse(offsets); } catch { offsets = []; }
  }
  const recorded = turns.map((notation, i) => ({
    notation, index: i + 1, time_offset: offsets?.[i] ?? null,
  }));
  return {
    ...solve,
    date: setting.RECORDING.startedAt ?? solve.date,
    cube_orientation: setting.CUBE_OREINTATION || solve.cube_orientation,
    recordingContext: { ...setting.RECORDING, parserVersion: "server-v1" },
    move_timeline: solve.move_timeline?.length >= recorded.length ? solve.move_timeline : recorded,
  };
}
