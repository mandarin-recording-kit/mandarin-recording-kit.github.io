// Label mode screen (blind rating). Browser only; state rules live in labels.js.
import { h, clear, put, typingTarget, saveBlob } from "./dom.js";
import { dbPut, dbListPrefix } from "./storage.js";
import { TOOL_VERSION } from "./version.js";
import {
  buildLabelsFile, cleanHeard, emptyItemLabel, firstIncomplete, itemComplete, itemDone, labelsFileName, setRating, setTone, sylComplete,
} from "./labels.js";

const SUGGESTED_PLAYS = 3;
const RATING_NAMES = { g: "good", a: "acceptable", w: "wrong" };

export async function runLabel(root, { batch, audio }) {
  const prefix = `${batch.batch_id}|${batch.rater_id}|`;
  const labels = Object.fromEntries(batch.items.map((it) => [it.batch_item_id, emptyItemLabel(it)]));
  for (const r of await dbListPrefix("labels", prefix)) {
    if (labels[r.itemId] && r.label.syllables.length === labels[r.itemId].syllables.length) labels[r.itemId] = r.label;
  }
  const ac = new AbortController();
  let idx = firstIncomplete(batch, labels);
  let cur = 0;
  let message = null;
  let advanceTimer = null;
  let audioEl = null;
  let audioUrl = null;

  const save = (it) => dbPut("labels", { id: prefix + it.batch_item_id, itemId: it.batch_item_id, label: labels[it.batch_item_id] }).catch((e) => {
    message = `Progress could not be saved in this browser: ${e.message}`;
    render();
  });
  const doneCount = () => batch.items.filter((it) => itemDone(labels[it.batch_item_id])).length;

  function stopAudio() {
    if (audioEl) audioEl.pause();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioEl = null;
    audioUrl = null;
  }

  async function play() {
    if (idx >= batch.items.length) return;
    const it = batch.items[idx];
    if (!audioEl) {
      audioUrl = URL.createObjectURL(new Blob([audio.get(it.file)], { type: "audio/wav" }));
      audioEl = new Audio(audioUrl);
    }
    try {
      audioEl.currentTime = 0;
      await audioEl.play();
      labels[it.batch_item_id].plays += 1;
      save(it);
      render();
    } catch (e) {
      message = e.name === "NotAllowedError" ? "The browser blocked autoplay. Press space to play." : `Playback failed: ${e.message}`;
      render();
    }
  }

  function open(i) {
    clearTimeout(advanceTimer);
    stopAudio();
    idx = Math.max(0, Math.min(batch.items.length, i));
    message = null;
    if (idx < batch.items.length) {
      const l = labels[batch.items[idx].batch_item_id];
      const first = l.syllables.findIndex((s) => !sylComplete(s));
      cur = first === -1 ? 0 : first;
    }
    render();
    if (idx < batch.items.length) play();
  }

  function afterChange(it) {
    const l = labels[it.batch_item_id];
    save(it);
    if (sylComplete(l.syllables[cur])) {
      const next = l.syllables.findIndex((s, k) => k !== cur && !sylComplete(s));
      if (next !== -1) cur = next;
    }
    clearTimeout(advanceTimer);
    if (itemComplete(l) && !l.audio_problem) advanceTimer = setTimeout(() => open(idx + 1), 450);
    render();
  }

  function key(e) {
    if (typingTarget(e) || e.ctrlKey || e.metaKey || e.altKey || idx >= batch.items.length) return;
    const it = batch.items[idx];
    const l = labels[it.batch_item_id];
    const syl = l.syllables[cur];
    const k = e.key.toLowerCase();
    if (k === " ") {
      e.preventDefault();
      clearTimeout(advanceTimer);
      play();
    } else if (/^[0-5]$/.test(k)) {
      clearTimeout(advanceTimer);
      setTone(syl, Number(k));
      afterChange(it);
    } else if (k === "g" || k === "a" || k === "w") {
      clearTimeout(advanceTimer);
      if (!setRating(syl, k)) message = "Tone 0 (unclear) has no rating. Press a tone from 1 to 5 first to rate it.";
      afterChange(it);
    } else if (k === "u") {
      l.audio_problem = !l.audio_problem;
      afterChange(it);
    } else if (k === "i" || k === "f") {
      const box = root.querySelector(`[data-err="${cur}-${k}"]`);
      if (box) {
        e.preventDefault();
        box.closest("details").open = true;
        box.focus();
      }
    } else if (k === "arrowright") open(idx + 1);
    else if (k === "arrowleft") open(idx - 1);
    else if (k === "arrowdown" && cur < l.syllables.length - 1) {
      cur++;
      render();
    } else if (k === "arrowup" && cur > 0) {
      cur--;
      render();
    }
  }
  document.addEventListener("keydown", key, { signal: ac.signal });
  window.addEventListener("pagehide", stopAudio, { signal: ac.signal });

  function exportLabels() {
    const file = buildLabelsFile(batch, labels, TOOL_VERSION);
    saveBlob(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }), labelsFileName(batch));
    message = `Exported ${file.items.length} of ${batch.items.length} items as ${labelsFileName(batch)}. Send it back to the project.`;
    render();
  }

  function sylCard(it, l, k) {
    const spec = it.syllables[k];
    const s = l.syllables[k];
    const cls = `syl${k === cur ? " current" : ""}${sylComplete(s) ? " done" : ""}`;
    const tone = (n) => h("button", { "aria-pressed": String(s.tone_heard === n), "aria-label": n === 0 ? "tone unclear" : `tone ${n}`, onclick: () => { clearTimeout(advanceTimer); cur = k; setTone(s, n); afterChange(it); } }, n === 0 ? "0 unclear" : String(n));
    const rate = (r) => h("button", { "aria-pressed": String(s.rating === r), disabled: s.tone_heard === 0, onclick: () => { clearTimeout(advanceTimer); cur = k; setRating(s, r); afterChange(it); } }, `${r} ${RATING_NAMES[r]}`);
    const errBox = (field, label) =>
      h("label", { class: "muted" }, label, h("input", {
        type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", maxlength: "8", "data-err": `${k}-${field === "initial_error" ? "i" : "f"}`,
        value: s[field] ? s[field].heard : "",
        // Only pinyin letters and one tone digit stay in the box. Enter keeps the text and Escape drops the edit; both leave the box, so the keys work again.
        oninput: (e) => { const v = cleanHeard(e.target.value); if (v !== e.target.value) e.target.value = v; },
        onkeydown: (e) => {
          if (e.key === "Escape") e.target.value = s[field] ? s[field].heard : "";
          if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.target.blur(); }
        },
        onchange: (e) => { const v = cleanHeard(e.target.value); e.target.value = v; s[field] = v ? { heard: v } : null; save(it); },
      }));
    return h("div", { class: cls, onclick: () => { if (cur !== k) { cur = k; render(); } } }, [
      h("div", { class: "big", lang: "zh-Hans" }, spec.hanzi),
      h("div", {}, h("div", { class: "pinyin" }, spec.pinyin_marks), h("div", { class: "exp" }, `Expected tone: ${spec.spoken_tone === 5 ? "5 (neutral)" : spec.spoken_tone}`)),
      h("div", { class: "controls" }, [h("span", { class: "muted" }, "Heard:"), ...[1, 2, 3, 4, 5, 0].map(tone), h("span", { class: "sep" }), h("span", { class: "muted" }, "Rating:"), ...["g", "a", "w"].map(rate)]),
      h("details", { open: Boolean(s.initial_error || s.final_error) }, h("summary", { class: "muted" }, "Initial or final error (optional)"), errBox("initial_error", "Initial heard instead (keyboard i)"), errBox("final_error", "Final heard instead (keyboard f)")),
    ]);
  }

  function render() {
    clear(root);
    const head = [
      h("div", { class: "muted" }, `Batch ${batch.batch_id} | rater ${batch.rater_id}`),
      h("div", { class: "progress" }, h("div", { style: { width: `${(doneCount() / batch.items.length) * 100}%` } })),
    ];
    const msg = message ? h("div", { class: "banner warn", role: "status" }, message) : null;
    if (idx >= batch.items.length) {
      const left = batch.items.length - doneCount();
      put(root, ...head,
        h("h1", {}, "End of the batch"),
        h("p", {}, `${doneCount()} of ${batch.items.length} items are labelled.${left ? ` ${left} are not done yet; they are left out of the file. Go back to finish them.` : ""}`),
        msg,
        h("div", { class: "row" }, [h("button", { class: "primary", onclick: exportLabels }, "Export the labels file"), h("button", { onclick: () => open(firstIncomplete(batch, labels)) }, "Back to the items")]));
      return;
    }
    const it = batch.items[idx];
    const l = labels[it.batch_item_id];
    put(root, ...head,
      h("div", { class: "muted" }, `Item ${idx + 1} of ${batch.items.length}. ${doneCount()} done.`),
      h("section", { class: "card" }, h("div", { class: "hanzi", lang: "zh-Hans" }, it.hanzi)),
      h("div", { class: "row" }, [
        h("button", { class: "primary", onclick: play }, `Play again (space), plays: ${l.plays}`),
        h("button", { class: l.audio_problem ? "on" : "", "aria-pressed": String(l.audio_problem), onclick: () => { l.audio_problem = !l.audio_problem; afterChange(it); } }, "Audio problem (u)"),
      ]),
      l.plays > SUGGESTED_PLAYS ? h("p", { class: "muted" }, `You have played this ${l.plays} times. About ${SUGGESTED_PLAYS} is enough: go with what you heard.`) : null,
      ...(l.audio_problem ? [h("div", { class: "banner warn" }, "Marked as an audio problem: the whole item is unusable. Press u to undo.")] : []),
      ...it.syllables.map((_, k) => sylCard(it, l, k)),
      msg,
      h("p", { class: "muted" }, "Keys: 1-5 tone heard, 0 unclear, then g good, a acceptable, w wrong. Space plays again. Left and right arrows change item; up and down change syllable. The page moves on when every syllable has a tone and a rating."),
      h("div", { class: "row" }, [
        h("button", { disabled: idx === 0, onclick: () => open(idx - 1) }, "Previous item"),
        h("button", { onclick: () => open(idx + 1) }, "Next item"),
        h("button", { onclick: exportLabels }, "Export the labels file"),
      ]),
    );
  }

  open(idx);
}
