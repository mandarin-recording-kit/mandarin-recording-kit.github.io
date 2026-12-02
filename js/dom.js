// Small DOM helpers. Browser only.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v); // the page policy blocks style attributes, not CSSOM
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Appends the children that exist. Node.append turns null into the text "null", so a conditional child
// (`cond ? node : null`) must not be passed to it directly; h() already skips them.
export function put(el, ...children) {
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

// Keys typed into form controls must not trigger shortcuts.
export function typingTarget(e) {
  const t = e.target;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
}

export function readFileBytes(file) {
  return file.arrayBuffer().then((b) => new Uint8Array(b));
}

export function localGet(key, fallback = null) {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

export function localSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage can be blocked; the page works without it */
  }
}

// Download through a Blob and an anchor with the download attribute.
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

export function canShareFile(blob, name, type) {
  try {
    const file = new File([blob], name, { type });
    return navigator.canShare && navigator.share && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

// Share sheet fallback (iOS Safari): the person can pick "Save to Files".
export async function shareFile(blob, name, type) {
  const file = new File([blob], name, { type });
  await navigator.share({ files: [file], title: name });
}
