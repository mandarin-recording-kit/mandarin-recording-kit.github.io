// Record and learner mode screen. Browser only; the logic it relies on is in the pure modules.
import { h, clear, put, typingTarget } from "./dom.js";
import { inputProblem, INPUT_ADVICE } from "./input-check.js";
import { meterDb } from "./capture.js";
import { encodeWav } from "./wav.js";
import { takeStats, levelWarnings, fmtDb, CLIP_DBFS, QUIET_DBFS } from "./levels.js";
import { appliedConstraints, captureFields } from "./manifest.js";
import { itemHash, referenceKey } from "./plan.js";
import { dbPut, dbListPrefix } from "./storage.js";
import { watchCapture, warmupBanner, refreshWarmup, micLine, versionLine } from "./capture-status.js";

const DEVICE_LABEL = { laptop: "laptop built-in mic", phone: "phone" };
const DEVICE_NAME = { laptop: "laptop", phone: "phone" };
const OTHER_DEVICE = { laptop: "phone", phone: "laptop" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function takeId(session, item) {
  return `${session.speaker}|${session.sessionId}|${item.key}`;
}

export async function loadTakes(session) {
  const saved = await dbListPrefix("takes", `${session.speaker}|${session.sessionId}|`);
  return new Map(saved.map((r) => [r.itemKey, r]));
}

// onExport(takes) is called when the person opens the export screen; the recorder stops listening first.
export async function runRecord(root, session, onExport) {
  const { plan, capture } = session;
  const items = plan.items;
  const takes = await loadTakes(session);
  const ac = new AbortController();
  let idx = items.findIndex((it) => !takes.has(it.key));
  if (idx === -1) idx = 0;
  let state = "idle"; // idle | ref | rec | busy
  let message = null; // {kind: "warn"|"error"|"ok", text}
  let pending = null; // {referenceUsed, startedAt}
  let refAudio = null;
  let playAudio = null;
  let playUrl = null;
  let meterFill = null;
  let warmEl = null;
  let warm = capture.warmup(); // the warm-up gate as of the last tick
  let seenRevision = capture.revision;

  // A Bluetooth or low-rate input blocks recording until the input changes or the speaker ticks "record anyway".
  let allowedInput = "";
  const inputKey = () => `${capture.inputId}|${capture.inputLabel}`;
  const inputBlocked = () => inputProblem(capture.inputLabel, capture.inputRate) !== null && allowedInput !== inputKey();

  const item = () => items[idx];
  const recordedCount = () => items.filter((it) => takes.has(it.key)).length;
  const say = (kind, text) => {
    message = text ? { kind, text } : null;
  };

  capture.onLevel = (peak) => {
    if (!meterFill) return;
    const db = meterDb(peak);
    meterFill.style.width = `${((db + 60) / 60) * 100}%`;
    meterFill.className = db > CLIP_DBFS ? "hot" : "";
  };
  capture.onInterrupt = (why) => {
    if (state === "rec") {
      say("error", `${why} The take was stopped. Check it, or press Re-record (r) to record it again.`);
      stopTake();
    } else if (!capture.isOpen) {
      say("error", `${why} Reload the page to reopen the microphone; your saved takes stay.`);
      render();
    }
  };

  function stopPlayback() {
    if (playAudio) playAudio.pause();
    if (playUrl) URL.revokeObjectURL(playUrl);
    playAudio = null;
    playUrl = null;
  }

  async function playReference(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    refAudio = new Audio(url);
    try {
      await refAudio.play();
      await new Promise((resolve, reject) => {
        refAudio.onended = resolve;
        refAudio.onpause = resolve; // cancelled by the person
        refAudio.onerror = () => reject(new Error("the reference clip could not be played"));
      });
      return refAudio.ended;
    } finally {
      URL.revokeObjectURL(url);
      refAudio = null;
    }
  }

  async function startTake() {
    if (state !== "idle") return;
    if (!capture.warmup().ready || inputBlocked()) return render(); // the banner says why; the button and key do nothing
    stopPlayback();
    const it = item();
    let referenceUsed = false;
    say(null);
    try {
      if (it.condition === "repeat") {
        const bytes = it.reference_file ? session.refs.get(referenceKey(it.reference_file)) : undefined;
        if (bytes) {
          state = "ref";
          render();
          if (!(await playReference(bytes))) {
            state = "idle";
            say("warn", "Reference playback was stopped. Press Record (space) to try again.");
            return render();
          }
          referenceUsed = true;
          await sleep(300);
        } else {
          say("warn", "No reference for this item; say it as you would.");
        }
      }
      await capture.start();
      pending = { referenceUsed, startedAt: new Date() };
      state = "rec";
    } catch (e) {
      state = "idle";
      say("error", e.message);
    }
    render();
  }

  async function stopTake() {
    if (state !== "rec") return;
    state = "busy";
    render();
    const it = item();
    try {
      const r = await capture.stop();
      if (r.int16.length === 0) throw new Error("Nothing was recorded. Check the microphone and try again.");
      const stats = takeStats(r.int16, r.sampleRate);
      const prev = takes.get(it.key);
      const hash = await itemHash(it);
      const rec = {
        id: takeId(session, it),
        itemKey: it.key,
        wav: encodeWav(r.int16, r.sampleRate),
        sampleRate: r.sampleRate,
        appliedConstraints: appliedConstraints(r.settings, { observed_input_channels: r.channels }),
        ...captureFields(r, navigator.userAgent),
        takeCount: (prev ? prev.takeCount : 0) + 1,
        durationS: stats.durationS,
        peakDbfs: stats.peakDbfs,
        clipped: stats.clipped,
        recordedAt: pending.startedAt.toISOString(),
        saidWrong: false,
        referenceUsed: pending.referenceUsed,
        itemHash: hash,
      };
      await dbPut("takes", rec);
      takes.set(it.key, rec);
      const warns = levelWarnings(stats);
      if (r.eventsInTake.length) warns.push("The microphone changed during this take, so it can be at the wrong pitch. Wait for the countdown, then press Re-record (r).");
      if (warns.length) say("warn", warns.join(" "));
      else if (!message) say("ok", `Saved. Peak level ${fmtDb(stats.peakDbfs, 1)} dBFS: the loudest moment of the take. Anything from ${QUIET_DBFS} to ${CLIP_DBFS} is fine; only a yellow message below the buttons asks you to record again.`);
    } catch (e) {
      say("error", `The take could not be saved: ${e.message}`);
    }
    state = "idle";
    render();
  }

  async function playTake() {
    const t = takes.get(item().key);
    if (!t || state !== "idle") return;
    if (playAudio && !playAudio.paused) return stopPlayback();
    stopPlayback();
    playUrl = URL.createObjectURL(new Blob([t.wav], { type: "audio/wav" }));
    playAudio = new Audio(playUrl);
    try {
      await playAudio.play();
    } catch (e) {
      say("error", `Playback failed: ${e.message}`);
      render();
    }
  }

  async function toggleSaidWrong() {
    const t = takes.get(item().key);
    if (!t || state !== "idle" || plan.isLearner === false) return;
    t.saidWrong = !t.saidWrong;
    await dbPut("takes", t);
    render();
  }

  function go(delta) {
    if (state !== "idle") return;
    const next = idx + delta;
    if (next < 0 || next >= items.length) return;
    stopPlayback();
    say(null);
    idx = next;
    render();
  }

  function toggle() {
    if (state === "rec") stopTake();
    else if (state === "ref" && refAudio) refAudio.pause();
    else if (state === "idle") {
      if (takes.has(item().key)) {
        say("warn", "This item already has a take. Press Re-record (r) to record it again, or Next (right arrow) for the next item.");
        render();
      } else startTake();
    }
  }

  document.addEventListener(
    "keydown",
    (e) => {
      if (typingTarget(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === " ") {
        e.preventDefault();
        toggle();
      } else if (k === "r" || k === "R") startTake();
      else if (k === "p" || k === "P") playTake();
      else if (k === "x" || k === "X") toggleSaidWrong();
      else if (k === "ArrowRight") go(1);
      else if (k === "ArrowLeft") go(-1);
    },
    { signal: ac.signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden && state === "rec") {
        say("warn", "The page was hidden, so the take was stopped. Check it, or press Re-record (r) to record it again.");
        stopTake();
      }
    },
    { signal: ac.signal },
  );
  window.addEventListener("pagehide", () => state === "rec" && stopTake(), { signal: ac.signal });
  watchCapture(capture, ac.signal, (w) => {
    const changed = w.ready !== warm.ready || w.stalled !== warm.stalled || capture.revision !== seenRevision;
    warm = w;
    seenRevision = capture.revision;
    if (changed) render();
    else if (warmEl) refreshWarmup(warmEl, w);
  });

  function inputWarning() {
    const problem = inputProblem(capture.inputLabel, capture.inputRate);
    if (!problem) return null;
    const box = h("input", { type: "checkbox", disabled: state !== "idle", onchange: (e) => { allowedInput = e.target.checked ? inputKey() : ""; render(); } });
    box.checked = allowedInput === inputKey();
    return h("div", { class: "banner warn", role: "alert" }, h("div", {}, `${problem} ${INPUT_ADVICE}`), h("label", {}, box, " Record anyway (I know this is not the device's own microphone) / 仍然录音（我知道这不是本设备自带的麦克风）"));
  }

  function itemCard(it) {
    const kids = [
      h("div", { class: "item-id" }, `${it.item_id}${it.take_no > 1 ? ` (take ${it.take_no})` : ""}${it.set ? ` | set ${it.set}` : ""}`),
      h("div", { class: "hanzi", lang: "zh-Hans" }, it.hanzi),
      h("div", { class: "pinyin" }, it.pinyin_marks),
      it.tone_icons ? h("div", { class: "icons", "aria-label": "tone shapes" }, it.tone_icons) : null,
      it.english ? h("div", { class: "english" }, it.english) : null,
    ];
    if (it.set === "E") {
      kids.push(h("div", { class: "instruction" }, it.speaker_note ? `Say it wrong on purpose: ${it.speaker_note}` : "Say it wrong on purpose."));
    } else if (it.speaker_note) kids.push(h("div", { class: "note" }, it.speaker_note));
    return h("section", { class: "card", "aria-live": "polite" }, kids);
  }

  function render() {
    meterFill = null;
    clear(root);
    const it = item();
    const t = takes.get(it.key);
    const busy = state !== "idle";
    const learner = plan.isLearner;
    const recorded = recordedCount();
    const bannerKids = [];
    if (it.condition === "repeat") {
      bannerKids.push(h("div", { class: "banner" }, "Use headphones. The page plays the reference, then records. Repeat what you hear."));
    } else if (it.condition === "read") {
      bannerKids.push(h("div", { class: "banner" }, "Read this aloud without any reference audio."));
    }

    meterFill = h("div");
    warmEl = warmupBanner(warm, capture, (e) => (say("error", e.message), render()));
    const meter = h("div", { class: "meter", role: "img", "aria-label": "input level" }, meterFill, h("div", { class: "mark", style: { left: `${((CLIP_DBFS + 60) / 60) * 100}%` } }));

    const buttons = [
      state === "rec"
        ? h("button", { class: "primary danger", onclick: stopTake, "aria-keyshortcuts": "Space" }, "Stop (space)")
        : h("button", { class: "primary", disabled: busy || Boolean(t) || !warm.ready || inputBlocked(), onclick: startTake, "aria-keyshortcuts": "Space" }, state === "ref" ? "Playing reference..." : "Record (space)"),
      h("button", { disabled: busy || !t || !warm.ready || inputBlocked(), onclick: startTake, "aria-keyshortcuts": "r" }, "Re-record (r)"),
      h("button", { disabled: busy || !t, onclick: playTake, "aria-keyshortcuts": "p" }, "Play (p)"),
    ];
    if (learner) {
      buttons.push(
        h("button", { class: t && t.saidWrong ? "on" : "", disabled: busy || !t, onclick: toggleSaidWrong, "aria-pressed": String(Boolean(t && t.saidWrong)), "aria-keyshortcuts": "x" }, "I said it wrong (x)"),
      );
    }

    clear(root);
    put(root, 
      h("div", { class: "muted" }, `${session.speaker} | ${plan.name} | ${DEVICE_LABEL[session.deviceKind] || session.deviceKind}: ${session.deviceModel}`),
      h("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(items.length), "aria-valuenow": String(recorded) }, h("div", { style: { width: `${(recorded / items.length) * 100}%` } })),
      h("div", { class: "muted" }, `Item ${idx + 1} of ${items.length}. ${recorded} recorded.`),
      session.otherCount > 0
        ? h("div", { class: "muted" }, `This part has ${items.length} items for your ${DEVICE_NAME[session.deviceKind]}; the other ${session.otherCount} are for your ${OTHER_DEVICE[session.deviceKind]}. Open the same session link there to record them, then export there too.`)
        : null,
      ...bannerKids,
      itemCard(it),
      h("div", { class: `rec-indicator${state === "rec" ? " on" : ""}`, role: "status" }, state === "rec" ? "RECORDING" : ""),
      meter,
      micLine(capture, { disabled: busy, onSwitched: render, onError: (e) => (say("error", e.message), render()) }),
      inputWarning(),
      h("div", { class: "muted" }, "Live level: keep the bar left of the thin mark. It turns red when you are too loud."),
      warmEl,
      h("div", { class: "row" }, buttons),
      message ? h("div", { class: `banner ${message.kind}`, role: message.kind === "error" ? "alert" : "status" }, message.text) : null,
      t
        ? h("p", { class: "muted" }, `Saved take: ${t.durationS.toFixed(2)} s, peak level ${fmtDb(t.peakDbfs, 1)} dBFS (0 is the loudest possible; ${QUIET_DBFS} to ${CLIP_DBFS} is fine), ${t.takeCount} attempt${t.takeCount > 1 ? "s" : ""}${t.saidWrong ? ", marked as said wrong" : ""}${learner ? (t.referenceUsed ? ", reference used" : ", no reference") : ""}.`)
        : h("p", { class: "muted" }, "Wait about half a second after pressing record before you speak, and keep half a second of silence before you press stop."),
      h("div", { class: "row" }, [
        h("button", { disabled: busy || idx === 0, onclick: () => go(-1), "aria-keyshortcuts": "ArrowLeft" }, "Previous (left arrow)"),
        h("button", { disabled: busy || idx === items.length - 1, onclick: () => go(1), "aria-keyshortcuts": "ArrowRight" }, "Next (right arrow)"),
      ]),
      h("div", { class: "row" }, [
        h("button", {
          class: recorded === items.length ? "primary" : "",
          disabled: busy,
          onclick: () => {
            stopPlayback();
            ac.abort();
            capture.onLevel = () => {};
            capture.onInterrupt = () => {};
            onExport(takes);
          },
        }, recorded === items.length ? "All recorded: export the session" : "Export the session"),
      ]),
      h("p", { class: "muted" }, "Takes are kept in this browser until you export. Safari can delete them after about 7 days, so export at the end of every session."),
      versionLine(),
    );
  }

  render();
}
