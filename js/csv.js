// RFC 4180 CSV parse and write. Pure functions, no DOM.

export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ",") endField();
    else if (c === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
    } else if (c === "\n") endRow();
    else field += c;
    i++;
  }
  if (inQuotes) throw new Error("CSV ends inside a quoted field");
  if (field !== "" || row.length > 0) endRow();
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

// Header row becomes the keys. Throws on a row with a different column count.
export function parseCsvObjects(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error("CSV is empty");
  const header = rows[0];
  return {
    header,
    records: rows.slice(1).map((r, n) => {
      if (r.length !== header.length) {
        throw new Error(`CSV row ${n + 2} has ${r.length} fields, the header has ${header.length}`);
      }
      return Object.fromEntries(header.map((h, k) => [h, r[k]]));
    }),
  };
}

function quote(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header, records) {
  const lines = [header.map(quote).join(",")];
  for (const rec of records) lines.push(header.map((h) => quote(rec[h])).join(","));
  return lines.join("\r\n") + "\r\n";
}
