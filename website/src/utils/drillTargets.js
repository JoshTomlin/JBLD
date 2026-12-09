import { DEFAULT_LETTER_PAIRS } from "./letterScheme";

// The first sticker names each physical piece.
const stickerGroups = {
  corner: [
    ["UBL", "BUL", "LBU"],
    ["UBR", "BUR", "RBU"],
    ["UFR", "FUR", "RFU"],
    ["UFL", "FUL", "LFU"],
    ["DFL", "FDL", "LFD"],
    ["DFR", "FRD", "RFD"],
    ["DBR", "BRD", "RBD"],
    ["DBL", "BLD", "LDB"],
  ],
  edge: [
    ["UB", "BU"],
    ["UR", "RU"],
    ["UF", "FU"],
    ["UL", "LU"],
    ["FL", "LF"],
    ["FR", "RF"],
    ["BR", "RB"],
    ["BL", "LB"],
    ["DF", "FD"],
    ["DR", "RD"],
    ["DB", "BD"],
    ["DL", "LD"],
  ],
};

function readLetterScheme(scheme) {
  if (typeof scheme !== "string") return scheme || {};
  try {
    return JSON.parse(scheme) || {};
  } catch {
    return {};
  }
}

export function getDrillTargetGroups(pieceType, settings = {}, { includeBuffer = false } = {}) {
  const groups = stickerGroups[pieceType];
  if (!groups) return [];

  const scheme = readLetterScheme(settings.LETTER_PAIRS_DICT);
  const savedLetter = (key) => typeof scheme[key] === "string" ? scheme[key].trim() : "";
  const buffer = pieceType === "corner" ? settings.CORNER_BUFFER || "UFR" : settings.EDGES_BUFFER || "UF";
  const bufferFaces = String(buffer).trim().toUpperCase().split("").sort().join("");
  return groups.map((group) => {
    const stickers = group.map((id) => {
      // UBR and URB name the same upper sticker. Its first face stays fixed.
      const alternate = id.length === 3 ? id[0] + id[2] + id[1] : null;
      const letter = savedLetter(id) || (alternate && savedLetter(alternate)) || DEFAULT_LETTER_PAIRS[id];
      return { id, letter };
    });
    return { piece: stickers[0].id, stickers };
  }).filter(({ piece }) => includeBuffer || piece.split("").sort().join("") !== bufferFaces);
}

export function filterDrillTargets(entries, groups, selectedStickerIds = [], includeInverses = false) {
  if (!selectedStickerIds.length || !groups.length) return entries;

  const selected = new Set(selectedStickerIds);
  const targets = groups.flatMap(({ piece, stickers }) => stickers.map((sticker) => ({ ...sticker, piece })));
  const firstTargets = targets.filter(({ id }) => selected.has(id));
  const codes = new Set();
  for (const first of firstTargets) {
    for (const second of targets) {
      if (second.piece === first.piece) continue;
      codes.add((first.letter + second.letter).toUpperCase());
      if (includeInverses) codes.add((second.letter + first.letter).toUpperCase());
    }
  }

  const pieceType = groups[0].piece.length === 3 ? "corner" : "edge";
  return entries.filter((entry) => {
    if (!entry) return false;
    const type = entry.piece_type || entry.pieceType;
    if (type && type !== pieceType) return false;
    const code = String(entry.case_code || entry.caseCode || "").trim().toUpperCase();
    // Each eligible library case can enter the queue once, even if both targets are selected.
    return codes.delete(code);
  });
}
