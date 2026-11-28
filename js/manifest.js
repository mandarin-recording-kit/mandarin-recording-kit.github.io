// Manifest rows and export file names (docs/kit-formats.md). Pure functions, no DOM.
import { toCsv } from "./csv.js";
import { fmtDb } from "./levels.js";

export const BASE_COLUMNS = [
  "file", "item_id", "speaker_id", "set", "device_kind", "device_model", "browser", "sample_rate",
  "applied_constraints", "take_count", "duration_s", "peak_dbfs", "clipped", "recorded_at", "tool_version", "sha256",
  "item_hash", "user_agent", "capture_event_at", "capture_event_cause", "capture_events_in_take", "input_label", "input_sample_rate", "input_channel_count",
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

// The take fields of the capture columns, from a Capture start()/stop() result and navigator.userAgent.
export function captureFields(r, userAgent) {
  return {
    userAgent,
    captureEventAt: r.lastEvent ? r.lastEvent.at : "",
    captureEventCause: r.lastEvent ? r.lastEvent.cause : "",
    captureEventsInTake: (r.eventsInTake || []).map((e) => `${e.cause}@${e.at}`).join(";"),
    inputLabel: r.input ? r.input.label : "",
    inputSampleRate: r.input && r.input.sampleRate !== null ? r.input.sampleRate : "",
    inputChannelCount: r.input && r.input.channelCount !== null ? r.input.channelCount : "",
  };
}

// Device names often start with the owner's name ("Li Wei's AirPods Pro"): the zip keeps only the part after the possessive.
export function exportInputLabel(label) {
  return String(label || "").replace(/^.*?['\u2019]s\s+(?=\S)/, "");
}

const isLearnerCondition = (c) => c === "read" || c === "repeat";

// take: {item, sampleRate, appliedConstraints, takeCount, durationS, peakDbfs, clipped, recordedAt,
//        saidWrong, referenceUsed, sha256, itemHash and the captureFields (all empty for a take saved by an older page)}; meta: {speaker, deviceKind, deviceModel, browser, toolVersion, session}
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
    user_agent: take.userAgent || "",
    capture_event_at: take.captureEventAt || "",
    capture_event_cause: take.captureEventCause || "",
    capture_events_in_take: take.captureEventsInTake || "",
    input_label: exportInputLabel(take.inputLabel),
    input_sample_rate: take.inputSampleRate ?? "",
    input_channel_count: take.inputChannelCount ?? "",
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
