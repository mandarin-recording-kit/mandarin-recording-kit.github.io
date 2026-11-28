// Label batch zip reading (docs/kit-formats.md). Pure functions, no DOM.

// Returns {batch, audio: Map(path -> Uint8Array)}.
export async function readBatchZip(JSZip, bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file("batch.json");
  if (!entry) throw new Error("this zip has no batch.json: it is not a label batch");
  let batch;
  try {
    batch = JSON.parse(await entry.async("string"));
  } catch (e) {
    throw new Error(`batch.json is not valid JSON: ${e.message}`);
  }
  if (batch.schema_version !== 1) throw new Error(`batch.json schema_version ${batch.schema_version} is not supported (expected 1)`);
  for (const f of ["batch_id", "rater_id"]) if (!batch[f]) throw new Error(`batch.json has no ${f}`);
  if (!Array.isArray(batch.items) || batch.items.length === 0) throw new Error("batch.json has no items");
  const audio = new Map();
  for (const item of batch.items) {
    if (!item.batch_item_id || !Array.isArray(item.syllables) || item.syllables.length === 0) {
      throw new Error(`batch item ${item.batch_item_id || "?"} has no syllables`);
    }
    const f = zip.file(item.file);
    if (!f) throw new Error(`batch item ${item.batch_item_id}: audio file ${item.file} is missing from the zip`);
    audio.set(item.file, await f.async("uint8array"));
  }
  return { batch, audio };
}
