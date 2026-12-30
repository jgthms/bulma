/**
 * Liquid + Jekyll filters, implemented to match the behaviour of the Ruby
 * originals for the features used by the Bulma docs (and the common ones).
 */

export interface FilterHost {
  markdown?: (input: string) => string;
}

export function emptyFallback(value: any, fallback: any = ""): any {
  return value === undefined || value === null ? fallback : value;
}

export class Filters {
  markdown?: (input: string) => string;
  constructor(host: FilterHost = {}) {
    this.markdown = host.markdown;
  }

  // ---- string / html helpers ------------------------------------------------
  append(input: any, suffix: any) {
    return toStr(input) + toStr(suffix);
  }
  prepend(input: any, prefix: any) {
    return toStr(prefix) + toStr(input);
  }
  downcase(input: any) {
    return toStr(input).toLowerCase();
  }
  upcase(input: any) {
    return toStr(input).toUpperCase();
  }
  capitalize(input: any) {
    const s = toStr(input);
    return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1).toLowerCase();
  }
  strip(input: any) {
    return toStr(input).trim();
  }
  lstrip(input: any) {
    return toStr(input).replace(/^\s+/, "");
  }
  rstrip(input: any) {
    return toStr(input).replace(/\s+$/, "");
  }
  strip_newlines(input: any) {
    return toStr(input).replace(/\r?\n/g, "");
  }
  newline_to_br(input: any) {
    return toStr(input).replace(/\r?\n/g, "<br />\n");
  }
  remove(input: any, part: any) {
    return toStr(input).split(toStr(part)).join("");
  }
  remove_first(input: any, part: any) {
    return toStr(input).replace(toStr(part), "");
  }
  replace(input: any, search: any, replacement: any) {
    return toStr(input).split(toStr(search)).join(toStr(replacement));
  }
  replace_first(input: any, search: any, replacement: any) {
    return toStr(input).replace(toStr(search), toStr(replacement));
  }
  escape(input: any) {
    if (input === null || input === undefined) return "";
    return toStr(input)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  escape_once(input: any) {
    return toStr(input)
      .replace(/&(?![a-zA-Z#][a-zA-Z0-9]*;)/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  xml_escape(input: any) {
    if (input === null || input === undefined) return "";
    return toStr(input)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }
  cgi_escape(input: any) {
    return encodeURIComponent(toStr(input))
      .replace(/%20/g, "+")
      .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  }
  uri_escape(input: any) {
    return encodeURI(toStr(input)).replace(/%20/g, "%20").replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  }
  url_encode(input: any) {
    return this.cgi_escape(input);
  }
  url_decode(input: any) {
    try {
      return decodeURIComponent(toStr(input).replace(/\+/g, "%20"));
    } catch {
      return toStr(input);
    }
  }
  strip_html(input: any) {
    return toStr(input)
      .replace(/<script[\s\S]*?<\/script>/gim, "")
      .replace(/<!--[\s\S]*?-->/gm, "")
      .replace(/<style[\s\S]*?<\/style>/gim, "")
      .replace(/<[\s\S]*?>/gm, "");
  }
  normalize_whitespace(input: any) {
    return toStr(input).replace(/\s+/g, " ").trim();
  }
  truncate(input: any, length: any = 50, ellipsis: any = "...") {
    const s = input === null || input === undefined ? "" : toStr(input);
    const len = Number(length);
    const end = toStr(ellipsis);
    if (s.length <= len) return s;
    return s.slice(0, Math.max(0, len - end.length)) + end;
  }
  truncatewords(input: any, words: any = 15, ellipsis: any = "...") {
    const s = toStr(input);
    const count = Number(words);
    const arr = s.split(/\s+/);
    if (arr.length <= count) return s;
    return arr.slice(0, count).join(" ") + toStr(ellipsis);
  }
  split(input: any, separator: any) {
    const s = toStr(input);
    const sep = toStr(separator);
    if (sep === "") return [...s];
    const parts = s.split(sep);
    while (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
    return parts;
  }
  slice(input: any, offset: any, length: any = 1) {
    const len = Number(length) || 0;
    const off = Number(offset) || 0;
    if (Array.isArray(input)) {
      const start = off < 0 ? input.length + off : off;
      return input.slice(start, start + len);
    }
    const s = toStr(input);
    const start = off < 0 ? s.length + off : off;
    return s.slice(start, start + len);
  }
  size(input: any) {
    if (input === null || input === undefined) return 0;
    if (typeof input === "string" || Array.isArray(input)) return input.length;
    if (input instanceof Map) return input.size;
    if (typeof input === "object") return Object.keys(input).length;
    return 0;
  }
  slugify(input: any, mode: any = "default", cased: any = false) {
    let s = toStr(input);
    const m = toStr(mode) || "default";
    if (m === "raw") {
      // nothing before trimming
    } else if (m === "pretty") {
      s = s.replace(/[^\p{L}\p{N}._~!$&'()+,;=:@-]+/gu, "-");
    } else if (m === "ascii") {
      s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      s = s.replace(/[^a-zA-Z0-9]+/g, "-");
    } else if (m === "latin") {
      s = s.replace(/[^\p{L}\p{N}]+/gu, "-");
    } else if (m === "raw") {
      // unchanged
    } else {
      s = s.replace(/[^\p{L}\p{N}]+/gu, "-");
    }
    s = s.replace(/^-+|-+$/g, "");
    if (!isTruthy(cased)) s = s.toLowerCase();
    return s;
  }
  markdownify(input: any) {
    const s = toStr(input);
    if (!this.markdown) throw new Error("markdownify filter is not configured");
    return this.markdown(s);
  }
  smartify(input: any) {
    return toStr(input);
  }
  number_of_words(input: any) {
    const s = toStr(input).trim();
    return s === "" ? 0 : s.split(/\s+/).length;
  }
  array_to_sentence_string(input: any, connector: any = "and") {
    const arr = Array.isArray(input) ? input.map(toStr) : [];
    if (arr.length === 0) return "";
    if (arr.length === 1) return arr[0];
    return arr.slice(0, -1).join(", ") + `, ${toStr(connector)} ` + arr[arr.length - 1];
  }

  // ---- numbers --------------------------------------------------------------
  plus(input: any, operand: any) {
    return toNumber(input) + toNumber(operand);
  }
  minus(input: any, operand: any) {
    return toNumber(input) - toNumber(operand);
  }
  times(input: any, operand: any) {
    return toNumber(input) * toNumber(operand);
  }
  divided_by(input: any, operand: any) {
    const a = toNumber(input);
    const b = toNumber(operand);
    if (Number.isInteger(a) && Number.isInteger(b)) return Math.floor(a / b);
    return a / b;
  }
  modulo(input: any, operand: any) {
    const a = toNumber(input);
    const b = toNumber(operand);
    if (b === 0) throw new Error("divided by 0");
    return ((a % b) + b) % b;
  }
  abs(input: any) {
    return Math.abs(toNumber(input));
  }
  ceil(input: any) {
    return Math.ceil(toNumber(input));
  }
  floor(input: any) {
    return Math.floor(toNumber(input));
  }
  round(input: any, digits: any = 0) {
    const d = Number(digits) || 0;
    const f = Math.pow(10, d);
    return Math.round(toNumber(input) * f) / f;
  }
  at_least(input: any, min: any) {
    return Math.max(toNumber(input), toNumber(min));
  }
  at_most(input: any, max: any) {
    return Math.min(toNumber(input), toNumber(max));
  }
  to_integer(input: any) {
    const n = Number(input);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }

  // ---- arrays ---------------------------------------------------------------
  join(input: any, glue: any = " ") {
    if (!Array.isArray(input)) return toStr(input);
    return input.map(toStr).join(toStr(glue));
  }
  first(input: any) {
    if (Array.isArray(input)) return input[0];
    if (typeof input === "string") return input[0];
    return undefined;
  }
  last(input: any) {
    if (Array.isArray(input)) return input[input.length - 1];
    if (typeof input === "string") return input[input.length - 1];
    return undefined;
  }
  reverse(input: any) {
    if (Array.isArray(input)) return input.slice().reverse();
    return [...toStr(input)].reverse().join("");
  }
  uniq(input: any, property?: any) {
    if (!Array.isArray(input)) return input;
    const seen = new Set<string>();
    const out: any[] = [];
    for (const item of input) {
      const key = property ? JSON.stringify(getProp(item, property)) : JSON.stringify(item);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  }
  compact(input: any, property?: any) {
    if (!Array.isArray(input)) return input;
    return input.filter((i) => (property ? getProp(i, property) != null : i != null));
  }
  concat(input: any, other: any) {
    const a = Array.isArray(input) ? input : [input];
    return a.concat(other);
  }
  map(input: any, property: any) {
    if (!Array.isArray(input)) return [];
    return input.map((item) => getProp(item, property));
  }
  where(input: any, property: any, target?: any) {
    if (!Array.isArray(input)) return [];
    return input.filter((item) => {
      const v = getProp(item, property);
      if (target === undefined) return Boolean(Array.isArray(v) ? v.length : v);
      return v === target;
    });
  }
  sort(input: any, property?: any) {
    if (!Array.isArray(input)) return input;
    const arr = input.slice();
    arr.sort((a, b) => {
      const x = property ? getProp(a, property) : a;
      const y = property ? getProp(b, property) : b;
      if (x === y) return 0;
      return x > y ? 1 : -1;
    });
    return arr;
  }
  sort_natural(input: any, property?: any) {
    if (!Array.isArray(input)) return input;
    const arr = input.slice();
    arr.sort((a, b) => {
      const x = String(property ? getProp(a, property) : a).toLowerCase();
      const y = String(property ? getProp(b, property) : b).toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return arr;
  }
  push(input: any, item: any) {
    return [...(Array.isArray(input) ? input : []), item];
  }
  pop(input: any) {
    return Array.isArray(input) ? input.slice(0, -1) : [];
  }
  shift(input: any) {
    return Array.isArray(input) ? input.slice(1) : [];
  }
  unshift(input: any, item: any) {
    return [item, ...(Array.isArray(input) ? input : [])];
  }
  sum(input: any, property?: any) {
    if (!Array.isArray(input)) return 0;
    return input.reduce((acc, item) => acc + Number(property ? getProp(item, property) : item), 0);
  }
  default(input: any, fallback: any, allowFalse: any = false) {
    const isFalseAllowed = isTruthy(allowFalse);
    if (input === null || input === undefined) return fallback;
    if (input === false && !isFalseAllowed) return fallback;
    if (typeof input === "string" && input.length === 0) return fallback;
    if (Array.isArray(input) && input.length === 0) return fallback;
    if (input instanceof Map && input.size === 0) return fallback;
    if (typeof input === "object" && !Array.isArray(input) && Object.keys(input).length === 0 && input.constructor === Object) {
      return fallback;
    }
    return input;
  }
  jsonify(input: any) {
    return JSON.stringify(input ?? null);
  }
  jsonify_pretty(input: any) {
    return JSON.stringify(input ?? null, null, 2);
  }

  // ---- dates ----------------------------------------------------------------
  date(input: any, format: any) {
    const d = toDate(input);
    if (!d) return toStr(input);
    return strftime(d, toStr(format));
  }
  date_to_xmlschema(input: any) {
    const d = toDate(input);
    if (!d) return "";
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const hh = pad(Math.floor(Math.abs(off) / 60));
    const mm = pad(Math.abs(off) % 60);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${hh}:${mm}`;
  }
  date_to_rfc822(input: any) {
    const d = toDate(input);
    if (!d) return "";
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const hh = pad(Math.floor(Math.abs(off) / 60));
    const mm = pad(Math.abs(off) % 60);
    return `${days[d.getDay()]}, ${pad(d.getDate())} ${months[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${sign}${hh}${mm}`;
  }
  date_to_string(input: any) {
    const d = toDate(input);
    if (!d) return "";
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${pad(d.getDate())} ${months[d.getMonth()]} ${d.getFullYear()}`;
  }
  inspect(input: any) {
    return JSON.stringify(input);
  }
}

function toStr(v: any): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return v.map(toStr).join("");
  if (v instanceof Date) return v.toString();
  return String(v);
}

function toNumber(v: any): number {
  if (typeof v === "number") return v;
  if (v === null || v === undefined) return 0;
  const s = String(v).trim();
  if (s === "") return 0;
  const n = Number(s);
  return Number.isNaN(n) ? 0 : n;
}

function isTruthy(v: any): boolean {
  return !(v === null || v === undefined || v === false);
}

function getProp(item: any, property: any): any {
  if (item === null || item === undefined) return undefined;
  if (item instanceof Map) return item.get(property);
  if (typeof item === "object") {
    const key = String(property);
    if (Object.prototype.hasOwnProperty.call(item, key)) return item[key];
  }
  return undefined;
}

function pad(n: number, width = 2): string {
  return String(Math.abs(n)).padStart(width, "0");
}

export function toDate(value: any): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    // Liquid treats integers as unix timestamps
    const d = new Date(value * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string") {
    const s = value.trim();
    if (s === "" || s === "now" || s === "today") return new Date();
    // Date-only strings are interpreted as local midnight (like Ruby Time.parse)
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const m2 = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (m2) {
      return new Date(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]), Number(m2[4]), Number(m2[5]), Number(m2[6] ?? 0));
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A pragmatic subset of Ruby's Time#strftime. */
export function strftime(d: Date, fmt: string): string {
  let out = "";
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch !== "%") {
      out += ch;
      continue;
    }
    let noPad = false;
    let j = i + 1;
    if (fmt[j] === "-") {
      noPad = true;
      j++;
    }
    const code = fmt[j];
    if (code === undefined) {
      out += "%";
      break;
    }
    i = j;
    const num = (n: number, w: number) => (noPad ? String(n) : pad(n, w));
    switch (code) {
      case "Y":
        out += String(d.getFullYear()).padStart(4, "0");
        break;
      case "y":
        out += pad(d.getFullYear() % 100);
        break;
      case "m":
        out += num(d.getMonth() + 1, 2);
        break;
      case "d":
        out += num(d.getDate(), 2);
        break;
      case "e":
        out += noPad ? String(d.getDate()) : String(d.getDate()).padStart(2, " ");
        break;
      case "j": {
        const start = new Date(d.getFullYear(), 0, 1);
        const doy = Math.floor((d.getTime() - start.getTime()) / 86400000) + 1;
        out += noPad ? String(doy) : pad(doy, 3);
        break;
      }
      case "H":
        out += num(d.getHours(), 2);
        break;
      case "k":
        out += String(d.getHours()).padStart(2, " ");
        break;
      case "I": {
        const h = d.getHours() % 12 || 12;
        out += num(h, 2);
        break;
      }
      case "l": {
        const h = d.getHours() % 12 || 12;
        out += noPad ? String(h) : String(h).padStart(2, " ");
        break;
      }
      case "M":
        out += num(d.getMinutes(), 2);
        break;
      case "S":
        out += num(d.getSeconds(), 2);
        break;
      case "L":
        out += pad(d.getMilliseconds(), 3);
        break;
      case "p":
        out += d.getHours() < 12 ? "AM" : "PM";
        break;
      case "P":
        out += d.getHours() < 12 ? "am" : "pm";
        break;
      case "B":
        out += MONTHS[d.getMonth()];
        break;
      case "b":
      case "h":
        out += MONTHS[d.getMonth()].slice(0, 3);
        break;
      case "A":
        out += DAYS[d.getDay()];
        break;
      case "a":
        out += DAYS[d.getDay()].slice(0, 3);
        break;
      case "w":
        out += String(d.getDay());
        break;
      case "u":
        out += String(d.getDay() || 7);
        break;
      case "s":
        out += String(Math.floor(d.getTime() / 1000));
        break;
      case "z": {
        const off = -d.getTimezoneOffset();
        const sign = off >= 0 ? "+" : "-";
        out += sign + pad(Math.floor(Math.abs(off) / 60)) + pad(Math.abs(off) % 60);
        break;
      }
      case "Z":
        out += Intl.DateTimeFormat("en-US", { timeZoneName: "short" })
          .formatToParts(d)
          .find((p) => p.type === "timeZoneName")?.value ?? "UTC";
        break;
      case "F":
        out += `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        break;
      case "T":
        out += `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        break;
      case "R":
        out += `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        break;
      case "D":
        out += `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${pad(d.getFullYear() % 100)}`;
        break;
      case "n":
        out += "\n";
        break;
      case "t":
        out += "\t";
        break;
      case "%":
        out += "%";
        break;
      default:
        out += "%" + code;
    }
  }
  return out;
}