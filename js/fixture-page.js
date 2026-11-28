// Tone-generator fixture: records a 1 kHz tone played through the page at 0, -6 and -12 dB, with the
// same capture module as record mode, to show the browser applies no automatic gain control. Browser only.
import { h, clear, localGet, localSet, saveBlob } from "./dom.js";
import { micProblems, showProblems } from "./features.js";
import { Capture, meterDb } from "./capture.js";
import { encodeWav } from "./wav.js";
import { takeStats, fmtDb, CLIP_DBFS } from "./levels.js";
import { appliedConstraints, captureFields } from "./manifest.js";
import { buildSessionZip } from "./export.js";
import { browserSummary } from "./browser.js";
import {
  evaluateFixture, step1OutsideTarget, stepGain,
  FIXTURE_STEPS_DB, FIXTURE_SECONDS, FIXTURE_HZ, FIXTURE_TOLERANCE_DB,
  FIXTURE_TARGET_DBFS, FIXTURE_TARGET_LOW_DBFS, FIXTURE_TARGET_HIGH_DBFS,
} from "./fixture.js";
import { TOOL_VERSION } from "./version.js";
import { watchCapture, warmupBanner, refreshWarmup, micLine, versionLine } from "./capture-status.js";

const root = document.getElementById("app");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SETTLE_MS = 700;
const TARGET_DBFS = FIXTURE_TARGET_DBFS; // where the first step's peak should sit on the meter
const TARGET_LOW_DBFS = FIXTURE_TARGET_LOW_DBFS;
const TARGET_HIGH_DBFS = FIXTURE_TARGET_HIGH_DBFS;
const PLAY_LABEL = "Play the tone to set the level";
const STOP_LABEL = "Stop the tone";
const PREVIEW_FADE_S = 2; // the tone from the tone button rises slowly, so it never starts loud
const STEP_FADE_S = 0.3; // the run steps have SETTLE_MS before recording starts
const PURPOSE = "This test is for the person checking a browser, not for speakers: it shows that the browser does not change the recording level on its own. The computer plays a tone through its own speakers and its microphone records that tone, which is intended.";
const pct = (db) => ((db + 60) / 60) * 100; // meter position, as in capture.onLevel

function startTone(ctx, gainValue, fadeS) {
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.value = FIXTURE_HZ;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(gainValue, ctx.currentTime + fadeS);
  // Replaces any ramp or earlier move still pending, starting from the gain the tone has now.
  const moveTo = (value) => {
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.setTargetAtTime(value, now, 0.02);
  };
  return {
    setGain: moveTo,
    async stop() {
      moveTo(0);
      await sleep(150);
      osc.stop();
    },
  };
}

async function main() {
  root.append(h("h1", {}, "Level fixture (no automatic gain control check)"));
  const problems = micProblems();
  if (!globalThis.JSZip) problems.push("The bundled zip library did not load (vendor/jszip-3.10.1.min.js).");
  if (problems.length) return showProblems(root, problems);

  const model = h("input", { type: "text", id: "model", autocomplete: "off", value: localGet("mpm.deviceModel", "") });
  const device = h("select", { id: "device" }, h("option", { value: "laptop" }, "Laptop built-in mic"), h("option", { value: "phone" }, "Phone"));
  device.value = localGet("mpm.deviceKind", "laptop");
  const consent = h("input", { type: "checkbox", id: "consent" });
  const start = h("button", { class: "primary" }, "Open the microphone");
  const errors = h("div");
  root.append(
    h("p", {}, PURPOSE),
    h("p", {}, "The page plays a steady 1 kHz tone through the speakers and records it with the microphone, in three steps of 3 seconds: full level, then 6 dB quieter, then 12 dB quieter. If the browser applies automatic gain control, the recorded steps will not drop by those amounts. Keep the room quiet and the speaker near the microphone."),
    h("label", { for: "device" }, "Device"),
    device,
    h("label", { for: "model" }, "Device model (the phone or laptop you are recording on)"),
    model,
    h("p", { class: "muted" }, "Type the model of the device you are recording on, for example iPhone 16 or MacBook Pro 14-inch. Not sure? iPhone: Settings, General, About. Mac: Apple menu, About This Mac."),
    h("label", { class: "check" }, consent, "I agree that this page asks for the microphone."),
    h("div", { class: "row" }, [start]),
    errors,
    versionLine(),
  );

  start.addEventListener("click", async () => {
    clear(errors);
    if (!consent.checked) return errors.append(h("div", { class: "banner error" }, "Tick the box to continue."));
    if (!model.value.trim()) return errors.append(h("div", { class: "banner error" }, "Enter the device model."));
    localSet("mpm.deviceKind", device.value);
    localSet("mpm.deviceModel", model.value.trim());
    const capture = new Capture();
    start.disabled = true;
    try {
      await capture.open(); // AudioContext is created inside this click
    } catch (e) {
      start.disabled = false;
      return errors.append(h("div", { class: "banner error", role: "alert" }, e.message));
    }
    runFixture(capture, device.value, model.value.trim());
  });
}

function runFixture(capture, deviceKind, deviceModel) {
  clear(root);
  const meterFill = h("div");
  capture.onLevel = (peak) => {
    const db = meterDb(peak);
    meterFill.style.width = `${pct(db)}%`;
    meterFill.className = db > CLIP_DBFS ? "hot" : "";
  };
  const slider = h("input", { type: "range", id: "level", min: "0.01", max: "1", step: "0.01", value: "0.1", "aria-label": "tone loudness" });
  const toneBtn = h("button", {}, PLAY_LABEL);
  const runBtn = h("button", { class: "primary", disabled: true }, "Run the three steps");
  const exportBtn = h("button", { disabled: true }, "Export the zip");
  const status = h("div", { class: "banner", role: "status" }, "Press the tone button, then raise the system volume slowly until the meter peak reaches the -12 dBFS tick, inside the shaded band. If it is loud, lower the system volume or drag the slider left; if the meter bar turns red it is too loud.");
  const results = h("div");
  const warmSlot = h("div");
  const micSlot = h("div");
  let warm = capture.warmup(); // the warm-up gate as of the last tick
  let seenRevision = capture.revision;
  let warmEl = null;
  let tone = null;
  let recorded = null;
  let busy = false; // set before any await, so a second click cannot start a second tone or run

  // Redraws the countdown, the microphone line and the Run button from the gate. The tone button needs no gate.
  const syncCapture = () => {
    warmEl = warmupBanner(warm, capture, (e) => setStatus(e.message, "error"));
    clear(warmSlot);
    if (warmEl) warmSlot.append(warmEl);
    clear(micSlot);
    micSlot.append(micLine(capture, { disabled: busy, onSwitched: syncCapture, onError: (e) => setStatus(e.message, "error") }));
    runBtn.disabled = busy || !warm.ready;
  };
  watchCapture(capture, new AbortController().signal, (w) => {
    const changed = w.ready !== warm.ready || w.stalled !== warm.stalled || capture.revision !== seenRevision;
    warm = w;
    seenRevision = capture.revision;
    if (changed) syncCapture();
    else if (warmEl) refreshWarmup(warmEl, w);
  });

  const base = () => Number(slider.value);
  const setStatus = (text, kind = "") => {
    status.className = `banner ${kind}`;
    status.textContent = text;
  };

  // Takes the tone and clears it before the await, so a second click never sees a tone being stopped.
  const stopTone = async () => {
    const t = tone;
    tone = null;
    toneBtn.textContent = PLAY_LABEL;
    await t.stop();
  };

  toneBtn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    toneBtn.disabled = true;
    try {
      if (tone) {
        await stopTone();
      } else {
        tone = startTone(capture.ctx, stepGain(base(), FIXTURE_STEPS_DB[0]), PREVIEW_FADE_S);
        toneBtn.textContent = STOP_LABEL;
      }
    } finally {
      toneBtn.disabled = false;
      busy = false;
    }
  });

  slider.addEventListener("input", () => {
    if (tone) tone.setGain(stepGain(base(), FIXTURE_STEPS_DB[0]));
  });

  runBtn.addEventListener("click", async () => {
    if (busy || !capture.warmup().ready) return;
    busy = true;
    for (const b of [runBtn, toneBtn, exportBtn]) b.disabled = true;
    syncCapture();
    slider.disabled = true;
    clear(results);
    recorded = [];
    try {
      if (tone) await stopTone();
      for (let i = 0; i < FIXTURE_STEPS_DB.length; i++) {
        const how = i === 0 ? "full level" : "quieter than step 1 on purpose";
        setStatus(`Step ${i + 1} of 3 (${FIXTURE_STEPS_DB[i]} dB): ${how}. Tone playing and recording. Stay quiet.`);
        const t = startTone(capture.ctx, stepGain(base(), FIXTURE_STEPS_DB[i]), STEP_FADE_S);
        await sleep(SETTLE_MS);
        const startedAt = new Date();
        await capture.start();
        await sleep(FIXTURE_SECONDS * 1000);
        const r = await capture.stop();
        await t.stop();
        if (r.eventsInTake.length) throw new Error(`the microphone changed during step ${i + 1} (${r.eventsInTake[0].cause}). Wait for the countdown, then run the three steps again`);
        recorded.push({ r, startedAt });
        await sleep(300);
      }
      show();
    } catch (e) {
      setStatus(`The fixture failed: ${e.message}`, "error");
    } finally {
      slider.disabled = false;
      toneBtn.disabled = false;
      busy = false;
      syncCapture();
    }
  });

  function show() {
    const evals = evaluateFixture(recorded.map((x) => x.r.int16), recorded[0].r.sampleRate);
    const allPass = evals.every((e) => e.pass);
    const clipped = evals.filter((e) => e.clipped).map((e) => e.step);
    const aim = `${TARGET_LOW_DBFS} to ${TARGET_HIGH_DBFS} dBFS`;
    let verdict;
    const wrongSpeed = evals.find((e) => e.freqReason);
    if (clipped.length) {
      verdict = `FAIL: step ${clipped.join(" and ")} clipped (the peak reached the top of the meter), so the steps cannot be compared. Lower the system volume or drag the slider left until the peak sits at the ${TARGET_DBFS} dBFS tick, then run again.`;
    } else if (wrongSpeed) {
      verdict = `FAIL: step ${wrongSpeed.step}: ${wrongSpeed.freqReason}. Do not use this browser session for recording. Reload the page, wait for the countdown, and run again.`;
    } else if (allPass) {
      verdict = `PASS: the steps differ as expected, within ${FIXTURE_TOLERANCE_DB} dB. No automatic gain control seen.`;
      if (step1OutsideTarget(evals)) verdict += ` Note: step 1's tone peaked at ${fmtDb(evals[0].tonePeakDbfs, 1)} dBFS, outside the aim of ${aim}; a run on the aim is better evidence.`;
    } else {
      verdict = `FAIL: at least one step is more than ${FIXTURE_TOLERANCE_DB} dB from nominal, or silent or without the tone. Check the tone is audible, then run again; if it still fails the browser is adjusting the level.`;
    }
    setStatus(verdict, allPass ? "ok" : "error");
    const rows = evals.map((e, i) => {
      return h("tr", {}, [
        h("td", {}, String(e.step)),
        h("td", {}, `${FIXTURE_STEPS_DB[i]} dB`),
        h("td", {}, fmtDb(e.peakDbfs, 1)),
        h("td", {}, fmtDb(e.toneDbfs, 2)),
        h("td", {}, fmtDb(e.measuredDiff, 2)),
        h("td", {}, fmtDb(e.nominalDiff, 2)),
        h("td", {}, fmtDb(e.error, 2)),
        h("td", { class: e.pass ? "pass" : "fail" }, e.pass ? "PASS" : e.freqReason ? `FAIL: ${e.freqReason}` : "FAIL"),
      ]);
    });
    clear(results);
    results.append(
      h("table", {}, [
        h("thead", {}, h("tr", {}, ["Step", "Nominal", "Peak dBFS", "Tone dBFS", "Measured vs previous step", "Nominal vs previous step", "Error", "Result"].map((t) => h("th", {}, t)))),
        h("tbody", {}, rows),
      ]),
    );
    exportBtn.disabled = false;
  }

  exportBtn.addEventListener("click", async () => {
    try {
      const takes = recorded.map(({ r, startedAt }, i) => {
        const stats = takeStats(r.int16, r.sampleRate);
        return {
          item: { item_id: `FIXTURE-0${i + 1}`, take_no: 1, set: "FIX", condition: "record" },
          wav: encodeWav(r.int16, r.sampleRate),
          sampleRate: r.sampleRate,
          appliedConstraints: appliedConstraints(r.settings, { observed_input_channels: r.channels }),
          ...captureFields(r, navigator.userAgent),
          takeCount: 1,
          durationS: stats.durationS,
          peakDbfs: stats.peakDbfs,
          clipped: stats.clipped,
          recordedAt: startedAt.toISOString(),
          saidWrong: false,
          referenceUsed: false,
        };
      });
      const meta = { speaker: "FIX", deviceKind, deviceModel, browser: browserSummary(navigator.userAgent), toolVersion: TOOL_VERSION, session: "FIXTURE" };
      const out = await buildSessionZip(globalThis.JSZip, takes, meta);
      saveBlob(new Blob([out.zip], { type: "application/zip" }), "FIX_FIXTURE.zip");
      setStatus("Exported FIX_FIXTURE.zip. Check it with: mpm kit check-level <zip> --nominal-db 0,-6,-12", "ok");
    } catch (e) {
      setStatus(`The export failed: ${e.message}`, "error");
    }
  });

  clear(root);
  root.append(
    h("h1", {}, "Level fixture"),
    h("p", {}, PURPOSE),
    h("p", {}, `This check shows whether your browser keeps the recording level steady on its own (automatic gain control). The page plays a tone and records it three times: at full level, then 6 dB quieter, then 12 dB quieter (dB is a unit of loudness; each 6 dB is about half the loudness). With no automatic gain control, the recording drops by the same steps. With it, the drops would be smaller.`),
    h("ol", {}, [
      h("li", {}, "Turn the system volume down to about a quarter. The tone starts quiet on purpose."),
      h("li", {}, "Press \"Play the tone to set the level\" and raise the system volume slowly until the meter peak sits at the -12 dBFS tick, inside the shaded band (-15 to -9). dBFS is the meter's unit: 0 is the loudest level the microphone can record, and -12 is 12 dB below that."),
      h("li", {}, "Press the tone button again to stop the tone, then press \"Run the three steps\" (about 15 seconds; stay quiet)."),
      h("li", {}, "When the result says PASS, press \"Export the zip\". If it says FAIL, run the steps again once; if it fails again, export the zip anyway and say so."),
    ]),
    h("p", {}, "If it is loud, lower the system volume or drag the slider left; if the meter bar turns red it is too loud. The slider changes the tone's loudness while it plays. If the bar turns red during step 1, stop and lower the level; the aim is the tick at -12 dBFS. Steps 2 and 3 are quieter on purpose."),
    h("label", { for: "level" }, "Tone loudness (changes the tone while it plays; the system volume adds to it)"),
    slider,
    h("div", { class: "meter", role: "img", "aria-label": `input level, from -60 to 0 dBFS; aim for the tick at ${TARGET_DBFS} dBFS, inside the band from ${TARGET_LOW_DBFS} to ${TARGET_HIGH_DBFS} dBFS` }, [
      meterFill,
      h("div", { class: "mark", style: `left:${pct(CLIP_DBFS)}%` }),
      h("div", { class: "band", style: `left:${pct(TARGET_LOW_DBFS)}%;width:${pct(TARGET_HIGH_DBFS) - pct(TARGET_LOW_DBFS)}%` }),
      h("div", { class: "tick", style: `left:${pct(TARGET_DBFS)}%` }),
    ]),
    h("div", { class: "meter-scale", "aria-hidden": "true" }, [
      h("span", { class: "lo" }, "-60"),
      h("span", { class: "at", style: `left:${pct(TARGET_DBFS)}%` }, `${TARGET_DBFS} dBFS: aim here`),
      h("span", { class: "hi" }, "0"),
    ]),
    micSlot,
    h("div", { class: "row" }, [toneBtn, runBtn, exportBtn]),
    warmSlot,
    status,
    results,
    versionLine(),
  );
  syncCapture();
}

main().catch((e) => root.append(h("div", { class: "banner error", role: "alert" }, `The page failed to start: ${e.message}`)));
