// Manifest rows and export file names (docs/kit-formats.md). Pure functions, no DOM.
import { toCsv } from "./csv.js";
import { fmtDb } from "./levels.js";

export const BASE_COLUMNS = [
  "file", "item_id", "speaker_id", "set", "device_kind", "device_model", "browser", "sample_rate",
  "applied_constraints", "take_count", "duration_s", "peak_dbfs", "clipped", "recorded_at", "tool_version", "sha256",
  "item_hash",
];
export const LEARNER_COLUMNS = ["session", "take_no", "condition", "said_wrong", "reference_used"];
export const MANIFEST_COLUMNS = [...BASE_COLUMNS, ...LEARNER_COLUMNS];

const CONSTRAINT_KEYS = ["echoCancellation", "noiseSuppression", "autoGainControl", "channelCount", "sampleRate"];

export function cleanId(text) {
  return String(text).trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

export function wavName(speaker, item, deviceKind) {
  const t = item.take_no > 1 ? `_t${item.take_no}` : "";
  return `${speaker}_${item.item_id}${t}_${deviceKind}.wav`;
}

// getSettings() output, reduced to the five keys the spec lists; unreported keys are null so a
// browser that does not report them is visible. extra (for example observed_input_channels) is appended.
export function appliedConstraints(settings, extra = {}) {
  const out = {};
  for (const k of CONSTRAINT_KEYS) out[k] = settings && settings[k] !== undefined ? settings[k] : null;
  return JSON.stringify({ ...out, ...extra });
}

const isLearnerCondition = (c) => c === "read" || c === "repeat";

// take: {item, sampleRate, appliedConstraints, takeCount, durationS, peakDbfs, clipped, recordedAt,
//        saidWrong, referenceUsed, sha256, itemHash (empty for a take saved before it existed)}; meta: {speaker, deviceKind, deviceModel, browser, toolVersion, session}
export function manifestRow(fileName, take, meta) {
  const learner = isLearnerCondition(take.item.condition);
  return {
    file: fileName,
    item_id: take.item.item_id,
    speaker_id: meta.speaker,
    set: take.item.set,
    device_kind: meta.deviceKind,
    device_model: meta.deviceModel,
    browser: meta.browser,
    sample_rate: take.sampleRate,
    applied_constraints: take.appliedConstraints,
    take_count: take.takeCount,
    duration_s: take.durationS.toFixed(3),
    peak_dbfs: fmtDb(take.peakDbfs),
    clipped: take.clipped ? "true" : "false",
    recorded_at: take.recordedAt,
    tool_version: meta.toolVersion,
    sha256: take.sha256,
    item_hash: take.itemHash || "",
    session: learner ? meta.session : "",
    take_no: learner ? take.item.take_no : "",
    condition: learner ? take.item.condition : "",
    said_wrong: learner ? String(Boolean(take.saidWrong)) : "",
    reference_used: learner ? String(Boolean(take.referenceUsed)) : "",
  };
}

export function manifestCsv(rows) {
  return toCsv(MANIFEST_COLUMNS, rows);
}
