// Reference zip index.jsonl (cross-plan agreements X5): one JSON object per line with itemId, file, pinyinSent,
// boundariesMs and qaStatus ("passed" | "flagged"). Pure functions, no DOM.
import { referenceKey } from "./plan.js";

// The set of clip keys (referenceKey of the file) that must not be played: qaStatus is anything but "passed".
// A line without qaStatus is not judged. A line gives its clip by `file`, or else as `<itemId>.wav`.
export function flaggedClipKeys(indexText) {
  const flagged = new Set();
  const lines = indexText.split(/\r?\n/);
  lines.forEach((line, n) => {
    if (!line.trim()) return;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      throw new Error(`index.jsonl line ${n + 1} is not JSON`);
    }
    if (!rec || typeof rec !== "object" || rec.qaStatus === undefined || rec.qaStatus === "passed") return;
    const file = rec.file || (rec.itemId ? `${rec.itemId}.wav` : "");
    if (file) flagged.add(referenceKey(file));
  });
  return flagged;
}

// Drop the flagged clips from a Map(referenceKey -> bytes); returns how many were dropped.
export function dropFlagged(refs, flagged) {
  let dropped = 0;
  for (const k of flagged) if (refs.delete(k)) dropped += 1;
  return dropped;
}

// Reads a loaded JSZip: every .wav (keyed by referenceKey) except the clips flagged in index.jsonl.
// Returns {refs: Map(referenceKey -> bytes), dropped}.
export async function loadReferenceClips(zip) {
  const refs = new Map();
  let flagged = new Set();
  for (const e of Object.values(zip.files)) {
    if (e.dir || e.name.includes("__MACOSX")) continue;
    if (/\.wav$/i.test(e.name)) refs.set(referenceKey(e.name), await e.async("uint8array"));
    else if (referenceKey(e.name) === "index.jsonl") flagged = flaggedClipKeys(await e.async("string"));
  }
  return { refs, dropped: dropFlagged(refs, flagged) };
}
