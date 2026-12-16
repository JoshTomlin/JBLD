// A slot's first face identifies the sticker. The other faces identify the piece.
const sticker = (value) => {
  const name = String(value || "").trim().toUpperCase();
  return /^[URFDLB]{3}$/.test(name) ? name[0] + [name[1], name[2]].sort().join("") : name;
};

export function buildCaseKey(comm, settings = {}) {
  if (!comm || !comm.phase || comm.phase === "unknown") return "unknown";
  const special = comm.special_type === "rotation" ? "twist" : comm.special_type;
  const kind = special || comm.phase;
  const raw = Array.isArray(comm.raw_comm) ? comm.raw_comm.filter((name) => !["twist", "flip", "?"].includes(name)) : [];
  if (raw.length && raw.every((name) => /^[URFDLB]{2,3}$/i.test(name))) {
    const targets = raw.map(sticker);
    if (kind === "flip" || kind === "twist") {
      // The parser omits an implied buffer. Include the convention in this key.
      const buffer = kind === "flip" ? settings?.EDGES_BUFFER || "UF" : settings?.CORNER_BUFFER || "UFR";
      return JSON.stringify([kind, sticker(buffer), targets.sort()]);
    }
    if (kind === "parity") {
      // Older parity rows store representative cubies, losing the direction.
      const direction = sticker(comm.parity_target_sticker) || ["label", comm.parse_text || comm.target_b];
      return JSON.stringify([kind, targets, direction]);
    }
    return JSON.stringify([kind, targets]);
  }
  // Legacy rows without sticker identities cannot be mapped across letter schemes.
  return JSON.stringify([kind, "label", comm.buffer_target, comm.target_a, comm.target_b, comm.parse_text]);
}
