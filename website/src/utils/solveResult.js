import { isDnfValue } from "./solveAverages";

export function getSolveResult(solve) {
  return isDnfValue(solve && solve.DNF) ? "dnf" : Number(solve && solve.result_penalty) === 2 ? "plus2" : "ok";
}

export function applySolveResult(solve, result) {
  const storedBase = solve.unpenalized_time;
  const base = storedBase !== null && storedBase !== undefined && Number.isFinite(Number(storedBase))
    ? Number(storedBase)
    : Number(solve.time_solve) - (Number(solve.result_penalty) === 2 ? 2 : 0);
  const penalty = result === "plus2" ? 2 : 0;
  const updated = {
    ...solve,
    unpenalized_time: base,
    result_penalty: penalty,
    time_solve: Number((base + penalty).toFixed(2)),
    DNF: result === "dnf",
    dnf_reason: result === "dnf" ? solve.dnf_reason || "" : "",
    dnf_confirmation: result === "dnf" ? solve.dnf_confirmation || null : null,
    updatedAt: Date.now(),
  };
  // Only regenerate titles produced by this client. Preserve imported text.
  if (["local-v2", "manual-v1"].includes(solve.recordingContext?.parserVersion) && solve.txt_solve) {
    const [first, ...body] = solve.txt_solve.split("\n");
    const suffix = first.replace(/^(?:DNF\()?([\d:.]+)(?: \+2)?(\([\d:.,]+\))?\)?/, "$2");
    const divider = suffix.startsWith("(") ? suffix.indexOf(")") + 1 : 0;
    const time = updated.time_solve;
    const seconds = (time % 60).toFixed(2);
    const clock = time >= 60 ? Math.floor(time / 60) + ":" + seconds.padStart(5, "0") : seconds;
    const timed = clock + (penalty ? " +2" : "") + suffix.slice(0, divider);
    const title = (updated.DNF ? "DNF(" + timed + ")" : timed) + suffix.slice(divider);
    updated.txt_solve = [title, ...body].join("\n");
    if (updated.link) {
      try {
        const url = new URL(updated.link);
        url.searchParams.set("title", title);
        updated.link = url.toString();
      } catch {
        // A malformed historical link should never block a result edit.
      }
    }
  }
  return updated;
}

export function parseDnfReason(reason = "") {
  const match = reason.match(/^(Wrong|Forgot)\s+(?:(Edge|Corner|Parity|Flip|Twist)\s+)?(Exec|Memo)$/i);
  return match ? {
    category: /^wrong$/i.test(match[1]) ? "Wrong Exec" : "Forgot Memo",
    stage: match[2] ? match[2][0].toUpperCase() + match[2].slice(1).toLowerCase() : "",
  } : { category: "", stage: "" };
}

export function formatDnfReason(category, stage) {
  if (category === "Wrong Exec") return stage ? `Wrong ${stage} Exec` : "Wrong Exec";
  if (category === "Forgot Memo") return stage ? `Forgot ${stage} Memo` : "Forgot Memo";
  return "";
}
