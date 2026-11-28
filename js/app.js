// Landing screen and mode switch. Browser only. No network requests except this page's own files.
import { h, clear, localGet, localSet, readFileBytes } from "./dom.js";
import { micProblems, storageProblems, showProblems } from "./features.js";
import { Capture } from "./capture.js";
import { loadReferenceClips } from "./reference-index.js";
import { parsePlan, planSessionId, referenceKey, itemsForDevice, deviceSplit } from "./plan.js";
import { cleanId } from "./manifest.js";
import { readBatchZip } from "./batch.js";
import { runRecord, loadTakes } from "./record-ui.js";
import { runExport } from "./export-ui.js";
import { runLabel } from "./label-ui.js";
import { TOOL_VERSION } from "./version.js";

const root = document.getElementById("app");
const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "label" ? "label" : params.get("mode") === "export" ? "export" : "record";

function tabs() {
  const link = (m, text) => h("a", { href: `?mode=${m}`, "aria-current": (m === "label") === (mode === "label") ? "page" : null }, text);
  return h("nav", { class: "tabs", "aria-label": "mode" }, link("record", "Record"), link("label", "Label"));
}

function fail(message) {
  root.append(h("div", { class: "banner error", role: "alert" }, message));
}

// Only files next to the page are fetched: an absolute address on another origin is refused.
async function fetchPlanText(path) {
  const url = new URL(path, window.location.href);
  if (url.origin !== window.location.origin) throw new Error(`The plan link ${path} points to another site. Use a path such as sessions/A-01.csv.`);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`The plan ${path} could not be loaded (HTTP ${res.status}). Pick the plan file below instead.`);
  return res.text();
}

async function recordLanding() {
  const problems = micProblems();
  if (!globalThis.JSZip) problems.push("The bundled zip library did not load (vendor/jszip-3.10.1.min.js).");
  const speaker = h("input", { type: "text", id: "speaker", list: "speakers", autocomplete: "off", value: localGet("mpm.speaker", "") });
  const device = h("select", { id: "device" }, h("option", { value: "laptop" }, "Laptop built-in mic"), h("option", { value: "phone" }, "Phone"));
  device.value = localGet("mpm.deviceKind", "laptop");
  const model = h("input", { type: "text", id: "model", autocomplete: "off", placeholder: "for example MacBook Pro 14-inch or iPhone 16", value: localGet("mpm.deviceModel", "") });
  const planInput = h("input", { type: "file", id: "plan", accept: ".csv,text/csv" });
  const refInput = h("input", { type: "file", id: "refs", accept: ".zip,application/zip" });
  const planStatus = h("p", { class: "muted" });
  const refStatus = h("p", { class: "muted" });
  const refBox = h("div", { class: "hidden" }, h("label", { for: "refs" }, "Reference clips (zip of WAV files)"), refInput, refStatus);
  const phones = h("input", { type: "checkbox", id: "phones" });
  const phonesBox = h("div", { class: "hidden" }, h("label", { class: "check" }, phones, "I am wearing headphones (needed when the page plays a reference)."));
  const consent = h("input", { type: "checkbox", id: "consent" });
  const start = h("button", { class: "primary", disabled: true }, mode === "export" ? "Open the export" : "Start recording");
  const errors = h("div");
  const why = h("p", { class: "muted", role: "status" });
  let plan = null;
  let planFailed = false;
  let planName = "";
  const refs = new Map();

  function refresh() {
    const needsRefs = plan && plan.items.some((i) => i.condition === "repeat");
    refBox.classList.toggle("hidden", !needsRefs);
    phonesBox.classList.toggle("hidden", !needsRefs);
    start.disabled = !(plan && consent.checked);
    // The reason line sits under the button, so it never replaces the plan message above it.
    why.textContent = !start.disabled ? ""
      : plan ? "Tick the box to continue."
      : planFailed ? "The plan above cannot be used. Choose another CSV."
      : "No session plan loaded. Open the address with ?plan=sessions/<name>.csv, or choose a CSV above.";
  }

  async function setPlan(text, name) {
    try {
      plan = parsePlan(text, name);
      planName = name;
      planFailed = false;
      planStatus.textContent = `Plan ${name}: ${plan.items.length} rows${plan.isLearner ? " (learner session)" : ""}.`;
    } catch (e) {
      plan = null;
      planFailed = true;
      planStatus.textContent = e.message;
    }
    refresh();
  }

  planInput.addEventListener("change", async () => {
    const f = planInput.files[0];
    if (f) await setPlan(await f.text(), f.name);
  });
  refInput.addEventListener("change", async () => {
    refs.clear();
    const f = refInput.files[0];
    if (!f) return;
    try {
      const zip = await globalThis.JSZip.loadAsync(await readFileBytes(f));
      const loaded = await loadReferenceClips(zip);
      const { dropped } = loaded;
      for (const [k, v] of loaded.refs) refs.set(k, v);
      const wanted = plan.items.filter((i) => i.condition === "repeat" && i.reference_file);
      const found = wanted.filter((i) => refs.has(referenceKey(i.reference_file))).length;
      refStatus.textContent = `${refs.size} clips loaded; ${found} of ${wanted.length} reference rows have a clip. Items without a clip are recorded without a reference.${dropped ? ` ${dropped} clip${dropped > 1 ? "s" : ""} flagged in index.jsonl will not be played.` : ""}`;
    } catch (e) {
      refStatus.textContent = `The reference zip could not be read: ${e.message}`;
    }
  });
  consent.addEventListener("change", refresh);

  start.addEventListener("click", async () => {
    clear(errors);
    const id = cleanId(speaker.value);
    if (!id) return errors.append(h("div", { class: "banner error" }, "Enter the speaker ID you were given."));
    if (!model.value.trim()) return errors.append(h("div", { class: "banner error" }, "Enter the device model once for this session."));
    const mine = itemsForDevice(plan.items, device.value);
    if (mine.length === 0) {
      return errors.append(h("div", { class: "banner error" }, `Plan ${planName} has no rows for the ${device.value}. Pick the other device.`));
    }
    if (mine.some((i) => i.condition === "repeat") && !phones.checked) {
      return errors.append(h("div", { class: "banner error" }, "This plan plays reference audio. Put on headphones and tick the box."));
    }
    localSet("mpm.speaker", speaker.value.trim());
    localSet("mpm.deviceKind", device.value);
    localSet("mpm.deviceModel", model.value.trim());
    const session = {
      speaker: id, deviceKind: device.value, deviceModel: model.value.trim(), planName,
      plan: { ...plan, items: mine }, otherCount: deviceSplit(plan.items, device.value).other,
      sessionId: planSessionId(planName), refs, capture: new Capture(),
    };
    start.disabled = true;
    const showExport = (takes) => runExport(root, session, takes, showRecord);
    const showRecord = () => runRecord(root, session, showExport);
    try {
      if (mode === "export") {
        showExport(await loadTakes(session));
      } else {
        await session.capture.open(); // creates the AudioContext inside this click
        await showRecord();
      }
    } catch (e) {
      start.disabled = false;
      errors.append(h("div", { class: "banner error", role: "alert" }, e.message));
    }
  });

  root.append(
    h("h1", {}, "Recording kit"),
    tabs(),
    h("p", { class: "muted" }, `Kit version ${TOOL_VERSION}. Audio stays on this device. It leaves only in the zip you export.`),
  );
  if (problems.length) return showProblems(root, problems);
  root.append(
    h("label", { for: "speaker" }, "Speaker ID"),
    h("datalist", { id: "speakers" }, h("option", { value: "A" }), h("option", { value: "B" }), h("option", { value: "L" })),
    speaker,
    h("p", { class: "muted" }, "A, B or L, as your role sheet says. No names."),
    h("label", { for: "device" }, "Device you are recording on"),
    device,
    h("label", { for: "model" }, "Device model (the phone or laptop you are recording on)"),
    model,
    h("p", { class: "muted" }, "Type the model of the device you are recording on, for example iPhone 16 or MacBook Pro 14-inch. Not sure? iPhone: Settings, General, About. Mac: Apple menu, About This Mac."),
    h("label", { for: "plan" }, "Session plan (CSV)"),
    planInput,
    planStatus,
    refBox,
    phonesBox,
    h("label", { class: "check" }, consent, "I agree that this page asks for the microphone. It records only while the red RECORDING bar shows."),
    h("div", { class: "row" }, [start]),
    why,
    errors,
    h("p", { class: "muted" }, "Safari can delete saved takes after about 7 days, so export at the end of every session."),
  );
  const planParam = params.get("plan");
  if (planParam) {
    planStatus.textContent = `Loading ${planParam}...`;
    try {
      await setPlan(await fetchPlanText(planParam), planParam);
    } catch (e) {
      planFailed = true;
      planStatus.textContent = e.message;
    }
  }
  refresh();
}

async function labelLanding() {
  root.append(h("h1", {}, "Label recordings"), tabs());
  const problems = storageProblems();
  if (!globalThis.JSZip) problems.push("The bundled zip library did not load (vendor/jszip-3.10.1.min.js).");
  if (problems.length) return showProblems(root, problems);
  const input = h("input", { type: "file", id: "batch", accept: ".zip,application/zip" });
  const status = h("p", { class: "muted" });
  const start = h("button", { class: "primary", disabled: true }, "Start labelling");
  let loaded = null;
  input.addEventListener("change", async () => {
    loaded = null;
    start.disabled = true;
    const f = input.files[0];
    if (!f) return;
    try {
      loaded = await readBatchZip(globalThis.JSZip, await readFileBytes(f));
      status.textContent = `Batch ${loaded.batch.batch_id}, rater ${loaded.batch.rater_id}, ${loaded.batch.items.length} items. Open the same zip again later to continue where you stopped.`;
      start.disabled = false;
    } catch (e) {
      status.textContent = `This zip cannot be used: ${e.message}`;
    }
  });
  start.addEventListener("click", () => runLabel(root, loaded));
  root.append(
    h("p", {}, "Open the batch zip from the project. You will hear each recording and rate each syllable. Use headphones if you can."),
    h("label", { for: "batch" }, "Batch zip"),
    input,
    status,
    h("div", { class: "row" }, [start]),
    h("p", { class: "muted" }, "Your progress is saved in this browser. Export the labels file when you finish, or at the end of every session."),
  );
}

try {
  if (mode === "label") await labelLanding();
  else await recordLanding();
} catch (e) {
  fail(`The page failed to start: ${e.message}`);
}
