// Feature checks with plain-English messages. Browser only.

export function micProblems() {
  const out = [];
  if (!window.isSecureContext) out.push("This page is not in a secure context. Open it from the https:// address, or from http://localhost.");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) out.push("This browser has no microphone API (getUserMedia).");
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) out.push("This browser has no Web Audio (AudioContext).");
  else if (!window.AudioWorkletNode || !("audioWorklet" in AC.prototype)) {
    out.push("This browser has no AudioWorklet. Use a current Safari, Chrome or Edge.");
  }
  return out.concat(storageProblems());
}

export function storageProblems() {
  const out = [];
  if (!window.indexedDB) out.push("This browser has no IndexedDB, so takes cannot be saved. Leave private browsing mode and try again.");
  if (!(window.crypto && window.crypto.subtle)) out.push("This browser has no crypto.subtle (needs https:// or localhost).");
  if (!window.Blob) out.push("This browser has no Blob support.");
  return out;
}

export function showProblems(root, problems) {
  const box = document.createElement("div");
  box.className = "banner error";
  box.setAttribute("role", "alert");
  const h = document.createElement("strong");
  h.textContent = "This page cannot run here:";
  const ul = document.createElement("ul");
  for (const p of problems) {
    const li = document.createElement("li");
    li.textContent = p;
    ul.append(li);
  }
  box.append(h, ul);
  root.prepend(box);
}
