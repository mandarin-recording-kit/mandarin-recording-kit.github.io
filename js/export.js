// Builds the session export zip. JSZip is passed in (vendored in the browser, required in node).
import { manifestCsv, manifestRow, wavName } from "./manifest.js";
import { sha256Hex } from "./sha256.js";

// takes: [{item, wav: Uint8Array, sampleRate, appliedConstraints, takeCount, durationS, peakDbfs,
//          clipped, recordedAt, saidWrong, referenceUsed, itemHash, userAgent, captureEventAt,
//          captureEventCause, captureEventsInTake, inputLabel, inputSampleRate, inputChannelCount}] in plan order.
// Returns {zip: Uint8Array, manifest: string, files: string[]}.
export async function buildSessionZip(JSZip, takes, meta) {
  const zip = new JSZip();
  const rows = [];
  const names = new Set();
  for (const take of takes) {
    const name = wavName(meta.speaker, take.item, meta.deviceKind);
    if (names.has(name)) throw new Error(`two takes would be exported as ${name}`);
    names.add(name);
    const sha256 = await sha256Hex(take.wav);
    zip.file(name, take.wav, { compression: "STORE" });
    rows.push(manifestRow(name, { ...take, sha256 }, meta));
  }
  const manifest = manifestCsv(rows);
  zip.file("manifest.csv", manifest);
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { zip: bytes, manifest, files: [...names] };
}
