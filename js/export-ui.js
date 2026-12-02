// Export screen: lists missing items, builds the zip, downloads it. Browser only.
import { h, clear, put, saveBlob, canShareFile, shareFile } from "./dom.js";
import { buildSessionZip } from "./export.js";
import { browserSummary } from "./browser.js";
import { TOOL_VERSION } from "./version.js";
import { dbDeletePrefix } from "./storage.js";

export function runExport(root, session, takes, back) {
  const { plan } = session;
  const have = plan.items.filter((it) => takes.has(it.key));
  const missing = plan.items.filter((it) => !takes.has(it.key));
  const zipName = `${session.speaker}_${session.sessionId}_${session.deviceKind}.zip`;
  let status = null;
  let lastBlob = null;

  async function doExport() {
    status = { kind: "", text: "Building the zip..." };
    render();
    try {
      const meta = {
        speaker: session.speaker,
        deviceKind: session.deviceKind,
        deviceModel: session.deviceModel,
        browser: browserSummary(navigator.userAgent),
        toolVersion: TOOL_VERSION,
        session: session.sessionId,
      };
      const list = have.map((it) => ({ item: it, ...takes.get(it.key), wav: new Uint8Array(takes.get(it.key).wav) }));
      const out = await buildSessionZip(globalThis.JSZip, list, meta);
      lastBlob = new Blob([out.zip], { type: "application/zip" });
      saveBlob(lastBlob, zipName);
      status = {
        kind: "ok",
        text: `Exported ${out.files.length} recordings as ${zipName}. Check your Downloads. On an iPhone, if nothing appears, use "Share or save to Files" below. Then send the zip the same day as an attachment in your Upwork message room with the developer.`,
      };
    } catch (e) {
      status = { kind: "error", text: `The export failed: ${e.message}` };
    }
    render();
  }

  async function share() {
    try {
      await shareFile(lastBlob, zipName, "application/zip");
    } catch (e) {
      if (e.name !== "AbortError") status = { kind: "error", text: `Sharing failed: ${e.message}` };
      render();
    }
  }

  async function clearTakes() {
    if (!window.confirm("Delete the saved takes of this session from this browser? Only do this after you have sent the zip.")) return;
    await dbDeletePrefix("takes", `${session.speaker}|${session.sessionId}|`);
    takes.clear();
    window.location.reload();
  }

  function render() {
    clear(root);
    put(root, 
      h("h1", {}, "Export the session"),
      h("p", {}, `${have.length} of ${plan.items.length} items are recorded for ${session.speaker}, plan ${plan.name}.`),
    );
    if (missing.length) {
      put(root, 
        h("div", { class: "banner warn" }, [
          `${missing.length} item${missing.length > 1 ? "s are" : " is"} not recorded:`,
          h("ul", {}, missing.map((it) => h("li", {}, `${it.item_id}${it.take_no > 1 ? ` take ${it.take_no}` : ""} ${it.hanzi}`))),
          "You can export anyway and record the rest in another session.",
        ]),
      );
    }
    put(root, 
      h("div", { class: "row" }, [
        h("button", { class: "primary", disabled: have.length === 0, onclick: doExport }, missing.length ? "Export anyway" : "Export the zip"),
        lastBlob && canShareFile(lastBlob, zipName, "application/zip") ? h("button", { onclick: share }, "Share or save to Files") : null,
        h("button", { onclick: back }, "Back to recording"),
      ]),
      status ? h("div", { class: `banner ${status.kind}`, role: status.kind === "error" ? "alert" : "status" }, status.text) : null,
      h("p", { class: "muted" }, "Audio leaves this device only inside this zip. Safari can delete saved takes after about 7 days, so export at the end of every session."),
      h("div", { class: "row" }, [h("button", { class: "danger", onclick: clearTakes }, "Delete saved takes of this session")]),
    );
  }

  render();
}
