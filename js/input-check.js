// Is the chosen microphone one a paid session must not use? Pure logic, no DOM.
// A Bluetooth headset runs the microphone at a low call rate (observed: 24000 Hz in a 48000 Hz file, label "AirPods"),
// which loses the sound the model needs. Labels are the browser's own and vary (Safari "AirPods", Chrome "AirPods (Bluetooth)"),
// so the label test is a list of common words and the rate test is the sure signal where the browser reports a rate.
export const MIN_INPUT_RATE = 44100;
const EXTERNAL_LABEL = /airpods|bluetooth|headset|hands[- ]?free|earbuds?|\bbuds|beats|bose|wh-1000|wf-1000|hfp|a2dp/i;

// A short reason, or null when the microphone is fine (or tells nothing).
export function inputProblem(label, sampleRate) {
  if (EXTERNAL_LABEL.test(label || "")) return `The microphone "${label}" looks like a Bluetooth earphone or headset. 麦克风“${label}”看起来是蓝牙耳机或耳机麦克风。`;
  if (typeof sampleRate === "number" && sampleRate > 0 && sampleRate < MIN_INPUT_RATE) {
    return `The microphone "${label || "(no name)"}" delivers only ${sampleRate} Hz, which is a headset's call quality. 该麦克风只有 ${sampleRate} Hz，这是耳机通话的音质。`;
  }
  return null;
}

export const INPUT_ADVICE =
  "Disconnect the Bluetooth earphones or headset and use this device's own microphone (pick it in the list below if the page lists more than one, or reload the page). " +
  "请断开蓝牙耳机，改用本设备自带的麦克风（页面列出多个麦克风时请在下面的列表中选择，或重新加载页面）。";
