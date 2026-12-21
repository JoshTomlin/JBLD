export const MEMO_REVIEW_KEY = "memoDrillReviews";
const minute = 60000;
const day = 1440 * minute;

export function memoKey(value) {
  return String(value || "").trim().normalize("NFC").toUpperCase();
}

export function buildMemoDeck(entries, pieceType, exercise, tracePairs = {}) {
  const cards = [];
  const reverse = new Map();
  for (const entry of entries) {
    const phase = entry.piece_type;
    if (!["edge", "corner"].includes(phase) || (pieceType !== "all" && pieceType !== phase)) continue;
    const word = (entry.memo_word || "").trim();
    const pair = memoKey(entry.case_code);
    if (!word || !pair) continue;
    const mapping = { entry, pair, word };
    if (exercise === "mixed" || exercise === "forward" || exercise === "trace") {
      const stickers = tracePairs[phase]?.get(pair);
      if (exercise !== "trace" || stickers) {
        const direction = exercise === "trace" ? "trace" : "forward";
        cards.push({ phase, direction, cue: pair, mappings: [mapping], stickers,
          key: JSON.stringify([phase, direction, pair, memoKey(word)]) });
      }
    }
    if (exercise === "mixed" || exercise === "reverse") {
      const cue = JSON.stringify([phase, memoKey(word)]);
      if (!reverse.has(cue)) reverse.set(cue, { phase, direction: "reverse", cue: word, mappings: [] });
      const card = reverse.get(cue);
      if (!card.mappings.some((m) => m.pair === pair)) card.mappings.push(mapping);
    }
  }
  for (const card of reverse.values()) {
    const answers = card.mappings.map((m) => m.pair).sort();
    cards.push({ ...card, key: JSON.stringify([card.phase, "reverse", memoKey(card.cue), answers]) });
  }
  return cards;
}

// Keep a recently seen pair (including its opposite prompt) apart when the pool allows it.
function drawCard(pool, previous, random) {
  const related = new Set(previous?.mappings.map((m) => m.pair) || []);
  const fresh = pool.filter((card) => !card.mappings.some((m) => related.has(m.pair)));
  const choices = fresh.length ? fresh : pool;
  return choices[Math.floor(random() * choices.length)] || null;
}

export function nextMemoCard(cards, reviews, retries, turn, previous, { extra = false, now = Date.now(), random = Math.random } = {}) {
  const ready = cards.filter((c) => retries[c.key] <= turn);
  if (ready.length) return drawCard(ready, previous, random);
  const available = cards.filter((c) => retries[c.key] === undefined);
  const overdue = available.filter((c) => reviews[c.key]?.due <= now);
  if (overdue.length) return drawCard(overdue, previous, random);
  const unseen = available.filter((c) => !reviews[c.key]);
  if (unseen.length) return drawCard(unseen, previous, random);
  const waiting = cards.filter((c) => retries[c.key] !== undefined);
  if (waiting.length) {
    const earliest = Math.min(...waiting.map((c) => retries[c.key]));
    return drawCard(waiting.filter((c) => retries[c.key] === earliest), previous, random);
  }
  if (!extra || !cards.length) return null;
  const ordered = [...cards].sort((a, b) => reviews[a.key].due - reviews[b.key].due);
  return drawCard(ordered.slice(0, 5), previous, random);
}

// Keep a short history per exact prompt. The key already includes direction,
// phase, pair and word. An edited word starts fresh, and an old scheduling
// streak alone cannot tell us which reviews were missed or hesitant.
const grade = { instant: "I", hesitated: "H", missed: "M" };
const recentGrades = (value) => typeof value === "string" && /^[IHM]+$/.test(value) ? value.slice(-16) : "";

export function rateMemoCard(previous, rating, now = Date.now()) {
  const streak = rating === "instant" ? Math.min((previous?.streak || 0) + 1, 5) : 0;
  const interval = streak ? 2 ** (streak - 1) * day : (rating === "missed" ? 2 : 10) * minute;
  const recentRatings = (recentGrades(previous?.recentRatings) + grade[rating]).slice(-16);
  return { due: now + interval, streak, recentRatings };
}

export function normalizeMemoReviews(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, r]) => key.startsWith("[") && r &&
    Number.isFinite(r.due) && Number.isInteger(r.streak) && r.streak >= 0 && r.streak <= 5)
    .map(([key, r]) => {
      const recentRatings = recentGrades(r.recentRatings);
      return [key, { due: r.due, streak: r.streak, ...(recentRatings && { recentRatings }) }];
    }));
}

export function readMemoReviews() {
  try { return normalizeMemoReviews(JSON.parse(localStorage.getItem(MEMO_REVIEW_KEY))); }
  catch { return {}; }
}

export function writeMemoReviews(value) {
  try { localStorage.setItem(MEMO_REVIEW_KEY, JSON.stringify(value)); return true; }
  catch { return false; }
}
