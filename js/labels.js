// Label state and the labels file (docs/kit-formats.md). Pure functions, no DOM.

export const RATINGS = ["g", "a", "w"];

export function emptyItemLabel(item) {
  return {
    plays: 0,
    audio_problem: false,
    syllables: item.syllables.map(() => ({ tone_heard: null, rating: null, initial_error: null, final_error: null })),
  };
}

export function setTone(syl, tone) {
  if (!Number.isInteger(tone) || tone < 0 || tone > 5) throw new Error(`tone ${tone} is not 0-5`);
  syl.tone_heard = tone;
  if (tone === 0) syl.rating = null; // unclear: no rating
}

export function setRating(syl, rating) {
  if (!RATINGS.includes(rating)) throw new Error(`rating ${rating} is not g, a or w`);
  if (syl.tone_heard === 0) return false; // tone 0 keeps rating null
  syl.rating = rating;
  return true;
}

export function sylComplete(syl) {
  return syl.tone_heard !== null && (syl.tone_heard === 0 || syl.rating !== null);
}

export function itemComplete(label) {
  return label.syllables.every(sylComplete);
}

export function itemDone(label) {
  return label.audio_problem || itemComplete(label);
}

export function firstIncomplete(batch, labels) {
  const i = batch.items.findIndex((it) => !itemDone(labels[it.batch_item_id]));
  return i === -1 ? batch.items.length : i;
}

// What an error box may hold: pinyin letters, then at most one tone digit (an, z, zh, uan2). Anything else is dropped.
export function cleanHeard(value) {
  const m = String(value ?? "").toLowerCase().replace(/[^a-zü1-5]/g, "").match(/^([a-zü]*)([1-5]?)/);
  return m[1] ? m[1] + m[2] : "";
}

function errorField(value) {
  const heard = cleanHeard(value);
  return heard ? { heard } : null;
}

// labels: {batch_item_id: item label}. Only items that are done are exported, in batch order.
export function buildLabelsFile(batch, labels, toolVersion, now = new Date()) {
  const items = [];
  for (const it of batch.items) {
    const l = labels[it.batch_item_id];
    if (!l || !itemDone(l)) continue;
    items.push({
      batch_item_id: it.batch_item_id,
      plays: l.plays,
      audio_problem: l.audio_problem,
      syllables: l.syllables.map((s, index) => {
        const unmarked = s.tone_heard === null; // only possible on an audio_problem item
        return {
          index,
          tone_heard: unmarked ? 0 : s.tone_heard,
          rating: unmarked || s.tone_heard === 0 ? null : s.rating,
          initial_error: errorField(s.initial_error && s.initial_error.heard),
          final_error: errorField(s.final_error && s.final_error.heard),
        };
      }),
    });
  }
  return {
    schema_version: 1,
    batch_id: batch.batch_id,
    rater_id: batch.rater_id,
    tool_version: toolVersion,
    labeled_at: now.toISOString(),
    items,
  };
}

export function labelsFileName(batch) {
  return `labels_${batch.rater_id}_${batch.batch_id}.json`;
}
