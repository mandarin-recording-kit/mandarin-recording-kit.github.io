// Level maths on Int16 samples. Pure functions, no DOM.

export const CLIP_DBFS = -1; // peak above this is clipped
export const QUIET_DBFS = -30; // peak below this is too quiet
export const FLOOR_DBFS = -120; // digital silence is reported as this, so CSV stays finite

const FULL_SCALE = 32768;

function toDb(ratio) {
  return ratio <= 0 ? FLOOR_DBFS : Math.max(FLOOR_DBFS, 20 * Math.log10(ratio));
}

export function peakDbfs(int16) {
  let peak = 0;
  for (let i = 0; i < int16.length; i++) {
    const a = Math.abs(int16[i]);
    if (a > peak) peak = a;
  }
  return toDb(peak / FULL_SCALE);
}

export function rmsDbfs(int16) {
  if (int16.length === 0) return FLOOR_DBFS;
  let sum = 0;
  for (let i = 0; i < int16.length; i++) sum += int16[i] * int16[i];
  return toDb(Math.sqrt(sum / int16.length) / FULL_SCALE);
}

// Level of the sine at `hz` as an RMS (amplitude / sqrt 2): a sine/cosine projection, so noise at other
// frequencies adds almost nothing. The same arithmetic as tone_dbfs in src/mpm/kit/wavio.py.
export function toneDbfs(int16, sampleRate, hz) {
  if (int16.length === 0) return FLOOR_DBFS;
  const step = (2 * Math.PI * hz) / sampleRate;
  let cosSum = 0;
  let sinSum = 0;
  for (let i = 0; i < int16.length; i++) {
    const angle = step * i;
    cosSum += int16[i] * Math.cos(angle);
    sinSum += int16[i] * Math.sin(angle);
  }
  return toDb((2 * Math.hypot(cosSum, sinSum)) / int16.length / Math.SQRT2 / FULL_SCALE);
}

export function takeStats(int16, sampleRate) {
  const peak = peakDbfs(int16);
  return {
    peakDbfs: peak,
    clipped: peak > CLIP_DBFS,
    tooQuiet: peak < QUIET_DBFS,
    durationS: int16.length / sampleRate,
  };
}

export function levelWarnings(stats) {
  const out = [];
  if (stats.clipped) out.push("Clipping: the recording is too loud. Move back from the microphone or speak more softly, then re-record.");
  if (stats.tooQuiet) out.push("Too quiet: move closer to the microphone or speak up, then re-record.");
  return out;
}

export function fmtDb(db, digits = 2) {
  return db.toFixed(digits);
}
