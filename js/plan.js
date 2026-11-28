// Session plan CSV (docs/kit-formats.md). Pure functions, no DOM.
import { parseCsvObjects } from "./csv.js";
import { sha256Hex } from "./sha256.js";

export const PLAN_COLUMNS = [
  "order", "item_id", "take_no", "set", "category", "kind", "hanzi", "pinyin_marks", "pinyin_numbers",
  "spoken_tones", "tone_icons", "english", "speaker_note", "device", "condition", "reference_file",
  "error_targets", "error_type",
];
const REQUIRED = ["item_id", "hanzi", "pinyin_marks", "device", "condition", "set"];

export function parsePlan(text, planName = "plan") {
  const { header, records } = parseCsvObjects(text);
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`${planName}: missing column(s) ${missing.join(", ")}`);
  if (records.length === 0) throw new Error(`${planName}: the plan has no rows`);
  const seen = new Set();
  const items = records.map((r, n) => {
    const takeNo = r.take_no === undefined || r.take_no === "" ? 1 : Number.parseInt(r.take_no, 10);
    if (!Number.isInteger(takeNo) || takeNo < 1) throw new Error(`${planName}: row ${n + 2} has a bad take_no "${r.take_no}"`);
    if (!r.item_id) throw new Error(`${planName}: row ${n + 2} has no item_id`);
    const item = { ...r, take_no: takeNo, row: n };
    item.key = planKey(item);
    if (seen.has(item.key)) throw new Error(`${planName}: row ${n + 2} repeats ${item.key}`);
    seen.add(item.key);
    return item;
  });
  return { name: planName, items, isLearner: items.some((i) => i.condition === "read" || i.condition === "repeat") };
}

// The plan row fields the page shows for an item. item_hash covers exactly these; the Python
// side is item_hash() in src/mpm/kit/export.py (one shared test vector keeps them equal).
export const HASH_FIELDS = ["hanzi", "pinyin_marks", "tone_icons", "english", "speaker_note", "error_targets"];

// First 12 hex of SHA-256 of the HASH_FIELDS values (missing = empty) joined with "\n", as UTF-8.
export async function itemHash(item) {
  const text = HASH_FIELDS.map((k) => item[k] || "").join("\n");
  return (await sha256Hex(new TextEncoder().encode(text))).slice(0, 12);
}

export function planKey(item) {
  return `${item.item_id}#${item.take_no}`;
}

// Session id for the manifest: the plan file name without folder or extension ("A-01").
export function planSessionId(planName) {
  return planName.split("/").pop().replace(/\.csv$/i, "");
}

// Where a reference clip is looked up: file name only, case-insensitive.
export function referenceKey(name) {
  return name.split("/").pop().toLowerCase();
}

// The rows one device records: its own and the rows that allow either (empty device).
export function itemsForDevice(items, deviceKind) {
  return items.filter((i) => !i.device || i.device === deviceKind);
}

// {mine, other}: rows for this device kind (including either-device rows) and rows reserved for the other kind.
export function deviceSplit(items, deviceKind) {
  const mine = itemsForDevice(items, deviceKind).length;
  return { mine, other: items.length - mine };
}
