// Parts of the record and fixture pages that show the capture's state: warm-up, microphone, version.
// Browser only.
import { h } from "./dom.js";
import { warmupMessage } from "./warmup.js";
import { TOOL_VERSION } from "./version.js";

// Polls the capture four times a second until signal aborts. onChange(warmupState) runs on every tick.
export function watchCapture(capture, signal, onChange) {
  const id = setInterval(() => onChange(capture.warmup()), 250);
  signal.addEventListener("abort", () => clearInterval(id), { once: true });
}

// The countdown or stalled banner while the gate is closed; null when ready. Pages refresh its text with refreshWarmup.
// A stalled gate also gets a "Resume microphone" button: a suspended audio context delivers nothing until it is resumed,
// and a gate that never opens keeps Record disabled, so nothing else would resume it.
export function warmupBanner(state, capture, onError) {
  if (state.ready) return null;
  const kids = [h("span", {}, warmupMessage(state))];
  if (state.stalled) kids.push(" ", h("button", { type: "button", onclick: () => capture.resume().catch(onError) }, "Resume microphone"));
  return h("div", { class: `banner ${state.stalled ? "error" : "warn"}` }, kids);
}

export function refreshWarmup(banner, state) {
  banner.firstChild.textContent = warmupMessage(state);
}

// "Microphone: <label>", and a picker when the browser lists more than one input. disabled during a take.
export function micLine(capture, { disabled, onSwitched, onError }) {
  const label = capture.inputLabel || "(the browser gave no name)";
  const line = h("div", { class: "muted" }, `Microphone: ${label}`);
  if (capture.inputs.length < 2) return line;
  const pick = h("select", { "aria-label": "microphone", disabled }, capture.inputs.map((d) => h("option", { value: d.deviceId }, d.label)));
  pick.value = capture.inputId;
  pick.addEventListener("change", () => capture.switchDevice(pick.value).then(onSwitched, onError));
  return h("div", {}, line, pick);
}

export const versionLine = () => h("p", { class: "muted small" }, `Kit version ${TOOL_VERSION}`);
