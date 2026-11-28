// Short browser and OS summary for the manifest. No unique identifiers.
export function browserSummary(ua) {
  ua = ua || "";
  let os = "unknown OS";
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Macintosh|Mac OS X/.test(ua)) os = "macOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Linux|CrOS/.test(ua)) os = "Linux";
  let name = "unknown browser";
  let m;
  if ((m = ua.match(/(?:Edg|EdgiOS)\/(\d+)/))) name = `Edge ${m[1]}`;
  else if ((m = ua.match(/(?:Chrome|CriOS)\/(\d+)/))) name = `Chrome ${m[1]}`;
  else if ((m = ua.match(/(?:Firefox|FxiOS)\/(\d+)/))) name = `Firefox ${m[1]}`;
  else if ((m = ua.match(/Version\/(\d+(?:\.\d+)?).*Safari/))) name = `Safari ${m[1]}`;
  return `${name} on ${os}`;
}
