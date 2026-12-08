import { expandCommNotation, hasCommNotation } from "./commNotation";

let cachedXlsxModule = null;
const HEADER_CASE_FIELDS = ["case", "case_code", "code", "target", "letter_pair", "pair"];
const HEADER_DESCRIPTION_FIELDS = [
  "description",
  "desc",
  "notation",
  "comm",
  "comm_notation",
  "comm notation",
];
const HEADER_ALG_FIELDS = ["alg", "algorithm", "expanded_alg", "expanded alg", "expanded algorithm"];
const HEADER_MEMO_FIELDS = ["memo", "memo_word", "memo word", "word"];
const HEADER_CATEGORY_FIELDS = ["category", "group", "set"];
const HEADER_NOTES_FIELDS = ["notes", "note", "comment", "comments"];
const HEADER_LAST_SEEN_FIELDS = ["last_seen", "last_seen_at", "last seen", "last seen at", "seen"];

function getXlsxModule() {
  if (!cachedXlsxModule) {
    cachedXlsxModule = require("xlsx/dist/xlsx.full.min.js");
  }
  return cachedXlsxModule;
}

function normalizeCell(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function inferPieceType(sheetName = "") {
  const normalized = String(sheetName || "").toLowerCase();
  if (normalized.includes("corner")) {
    return "corner";
  }
  if (normalized.includes("edge")) {
    return "edge";
  }
  if (normalized.includes("twist")) {
    return "twist";
  }
  if (normalized.includes("flip")) {
    return "flip";
  }
  if (normalized.includes("parity")) {
    return "parity";
  }
  return "unknown";
}

function detectHeaderRow(row = []) {
  const normalized = row.map((value) => normalizeCell(value).toLowerCase());
  return (
    normalized.some((value) => HEADER_CASE_FIELDS.includes(value)) &&
    (
      normalized.some((value) => HEADER_DESCRIPTION_FIELDS.includes(value)) ||
      normalized.some((value) => HEADER_ALG_FIELDS.includes(value))
    )
  );
}

function resolveColumnIndex(headerRow, supportedFields, fallbackIndex) {
  const normalized = headerRow.map((value) => normalizeCell(value).toLowerCase());
  const matchIndex = normalized.findIndex((value) => supportedFields.includes(value));
  return matchIndex >= 0 ? matchIndex : fallbackIndex;
}

function resolveOptionalColumnIndex(headerRow, supportedFields) {
  return resolveColumnIndex(headerRow, supportedFields, -1);
}

function closeTrailingBracketGap(notation = "") {
  const value = String(notation || "").trim();
  const openCount = (value.match(/\[/g) || []).length;
  const closeCount = (value.match(/\]/g) || []).length;

  if (openCount <= closeCount) {
    return value;
  }

  return `${value}${"]".repeat(openCount - closeCount)}`;
}

function expandGroupedRepeats(notation = "") {
  let expandedNotation = normalizeCell(notation);
  let previousNotation = null;
  const groupPattern = /\(([^()]+)\)(\d+)/g;

  while (expandedNotation !== previousNotation) {
    previousNotation = expandedNotation;
    expandedNotation = expandedNotation
      .replace(groupPattern, (_match, inner, repeatCount) => {
        const count = Number(repeatCount);
        if (!Number.isInteger(count) || count < 1) {
          return `(${inner})${repeatCount}`;
        }

        return Array.from({ length: count }, () => normalizeCell(inner)).join(" ");
      })
      .replace(/\s+/g, " ")
      .trim();
  }

  return expandedNotation;
}

function expandWorkbookNotation(notation = "") {
  const normalizedNotation = normalizeCell(notation);
  if (!normalizedNotation) {
    return "";
  }

  const expandedGroupedNotation = /[()]/.test(normalizedNotation)
    ? expandGroupedRepeats(normalizedNotation)
    : normalizedNotation;

  if (!hasCommNotation(expandedGroupedNotation)) {
    return expandedGroupedNotation;
  }

  try {
    return expandCommNotation(expandedGroupedNotation);
  } catch (error) {
    const repairedNotation = closeTrailingBracketGap(expandedGroupedNotation);
    if (repairedNotation !== expandedGroupedNotation) {
      return expandCommNotation(repairedNotation);
    }
    throw error;
  }
}

function normalizeExpandedAlg(alg = "", fallbackNotation = "") {
  const normalizedAlg = normalizeCell(alg);
  if (normalizedAlg) {
    return expandWorkbookNotation(normalizedAlg);
  }

  return expandWorkbookNotation(fallbackNotation);
}

function normalizeDateCell(value) {
  const normalizedValue = normalizeCell(value);
  if (!normalizedValue) {
    return null;
  }

  const parsed = new Date(normalizedValue);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function buildEntry({ sheetName, rowIndex, caseCode, description, alg, memoWord, category, notes, lastSeenAt }) {
  const pieceType = inferPieceType(sheetName);
  const normalizedDescription = normalizeCell(description);
  const expandedAlg = normalizeExpandedAlg(alg, normalizedDescription);

  return {
    id: `${pieceType}-${caseCode}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-"),
    pieceType,
    sheetName,
    rowIndex,
    caseCode,
    notation: normalizedDescription,
    expandedAlg,
    description: normalizedDescription,
    alg: expandedAlg,
    memoWord: normalizeCell(memoWord) || null,
    category: normalizeCell(category) || null,
    notes: normalizeCell(notes) || null,
    lastSeenAt: normalizeDateCell(lastSeenAt),
  };
}

async function readWorkbookFileAsArrayBuffer(file) {
  if (file && typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }

  if (typeof FileReader !== "undefined" && file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Failed to read workbook file"));
      reader.readAsArrayBuffer(file);
    });
  }

  throw new Error("This browser cannot read the selected Excel file.");
}

export function extractAlgLibraryEntriesFromWorkbook(workbook, { restoreBackup = false } = {}) {
  const XLSX = getXlsxModule();
  const entries = [];

  workbook.SheetNames.forEach((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || (restoreBackup && inferPieceType(sheetName) === "unknown")) {
      return;
    }

    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      blankrows: false,
      defval: "",
    });

    const headerOffset = rows.length && detectHeaderRow(rows[0]) ? 1 : 0;
    const headerRow = headerOffset ? rows[0] : [];
    const caseColumnIndex = headerOffset ? resolveColumnIndex(headerRow, HEADER_CASE_FIELDS, 0) : 0;
    const descriptionColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_DESCRIPTION_FIELDS) : 1;
    const algColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_ALG_FIELDS) : -1;
    const memoColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_MEMO_FIELDS) : -1;
    const categoryColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_CATEGORY_FIELDS) : -1;
    const notesColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_NOTES_FIELDS) : -1;
    const lastSeenColumnIndex = headerOffset ? resolveOptionalColumnIndex(headerRow, HEADER_LAST_SEEN_FIELDS) : -1;
    if (restoreBackup && (!headerOffset || descriptionColumnIndex < 0 || algColumnIndex < 0 || memoColumnIndex < 0)) {
      throw new Error(`The ${sheetName} sheet is missing JBLD workbook columns.`);
    }

    rows.slice(headerOffset).forEach((row, index) => {
      const caseCode = normalizeCell(row[caseColumnIndex]);
      const description =
        normalizeCell(row[descriptionColumnIndex]) ||
        normalizeCell(row[algColumnIndex >= 0 ? algColumnIndex : 1]);
      const hasDedicatedAlgColumn = descriptionColumnIndex >= 0 && algColumnIndex >= 0;
      const alg = hasDedicatedAlgColumn ? normalizeCell(row[algColumnIndex]) : "";
      const memoWord = memoColumnIndex >= 0 ? normalizeCell(row[memoColumnIndex]) : "";
      const category = categoryColumnIndex >= 0 ? normalizeCell(row[categoryColumnIndex]) : "";
      const notes = notesColumnIndex >= 0 ? normalizeCell(row[notesColumnIndex]) : "";
      const lastSeenAt = lastSeenColumnIndex >= 0 ? row[lastSeenColumnIndex] : "";

      // In an exported library each field is already the user's saved value.
      // A blank algorithm or description is valid, including memo-only cases.
      if (restoreBackup) {
        if (!caseCode) throw new Error(`Missing case in ${sheetName}, row ${index + 2}.`);
        entries.push({
          piece_type: inferPieceType(sheetName), sheet_name: sheetName, row_index: index + 2,
          case_code: caseCode, description: normalizeCell(row[descriptionColumnIndex]), alg,
          memo_word: memoWord, category, notes, last_seen_at: normalizeDateCell(lastSeenAt),
        });
        return;
      }

      if (!caseCode || !description) {
        return;
      }

      entries.push(
        buildEntry({
          sheetName,
          rowIndex: index + 1 + headerOffset,
          caseCode,
          description,
          alg,
          memoWord,
          category,
          notes,
          lastSeenAt,
        })
      );
    });
  });

  return entries;
}

export async function importAlgWorkbookFile(file, options) {
  const XLSX = getXlsxModule();
  const buffer = await readWorkbookFileAsArrayBuffer(file);
  const workbook = XLSX.read(buffer, {
    type: "array",
  });

  return extractAlgLibraryEntriesFromWorkbook(workbook, options);
}
