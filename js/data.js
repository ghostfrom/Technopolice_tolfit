// Дані: читання data/tolfit_data.xlsx (бібліотека SheetJS підключена в index.html)
// і перетворення в об'єкт Database, який використовують калькулятори.
import { GRADES, HOLE_LETTERS, SHAFT_LETTERS, findRange, calcIT } from "./core.js";

const ALIASES = {
  it: ["it", "допуски it"],
  dev: ["deviations", "відхилення", "основні відхилення"],   // старий «довгий» формат
  mat: ["materials", "матеріали"],
  hard: ["hardness", "твердість"],
};
const SKIP_SHEETS = ["readme"];

const isEmpty = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const isDash = (v) => typeof v === "string" && /^[\s—–-]*$/.test(v);
const norm = (k) => String(k).trim().toLowerCase();
const lowKeys = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [norm(k), v]));

function num(v) {
  if (isEmpty(v)) return null;
  // Прибираємо будь-які пробіли (звичайні, нерозривні, вузькі), напр. «1 000» → 1000.
  const x = typeof v === "number" ? v : Number(String(v).replace(/[\s   ]+/g, "").replace(",", ".").replace("+", ""));
  if (Number.isNaN(x)) throw new Error(`'${v}' - не число`);
  return x;
}

function needNum(v, name) {
  const x = num(v);
  if (x === null) throw new Error(`порожнє поле ${name}`);
  return x;
}

function grade(v) {
  if (isEmpty(v)) return null;
  let s = String(v).trim().toUpperCase().replace("IT", "");
  if (s.endsWith(".0")) s = s.slice(0, -2);
  if (!GRADES.includes(s)) throw new Error(`невідомий квалітет '${v}'`);
  return s;
}

export class Database {
  constructor({ it, dev, devPairs, materials, hardness, errors }) {
    this.it = it; this.dev = dev; this.devPairs = devPairs; this.materials = materials;
    this.hardness = hardness; this.errors = errors;
  }
  itOverride(lo, hi, g) {
    const v = this.it.get(`${lo}|${hi}|${g}`);
    return v === undefined ? null : v;
  }
  // Таблиці відхилень (формат «Понад / До вкл. / A9 …»): [нижнє, верхнє] у мкм або null.
  devPair(letter, g, d) {
    for (const p of this.devPairs) {
      if (p.letter === letter && p.grade === g && d <= p.to && (d > p.from || (p.from === 1 && d >= 1))) {
        return [p.lower, p.upper];
      }
    }
    return null;
  }
  // Старий формат (лист deviations: літера, інтервал, діапазон квалітетів, es/ei).
  deviationsFor(letter, d) {
    return this.dev.filter((r) => r.letter === letter && r.to >= d && (r.from < d || (d === 1 && r.from === 1)));
  }
  // ---- довідники для випадних списків (усе береться з Excel) ----
  // H, JS (отвір) і h, js (вал) рахуються за формулами: доступні завжди і для всіх квалітетів.
  isFormulaLetter(l) { return ["H", "JS", "h", "js"].includes(l); }
  // Літери полів допуску, знайдені в Excel (+ H/JS або h/js), у стандартному порядку.
  letterList(hole) {
    const set = new Set([...this.devPairs.map((p) => p.letter), ...this.dev.map((r) => r.letter)]);
    for (const l of hole ? ["H", "JS"] : ["h", "js"]) set.add(l);
    const base = hole ? HOLE_LETTERS : SHAFT_LETTERS;
    const rank = (l) => { const i = base.indexOf(l); return i < 0 ? 1000 : i; };
    return [...set].filter((l) => (hole ? l === l.toUpperCase() : l === l.toLowerCase()))
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }
  // Квалітети, для яких в Excel є значення для цієї літери.
  gradesFor(letter) {
    if (this.isFormulaLetter(letter)) return [...GRADES];
    const s = new Set(this.devPairs.filter((p) => p.letter === letter).map((p) => p.grade));
    for (const r of this.dev) {
      if (r.letter !== letter) continue;
      const lo = r.gmin ? GRADES.indexOf(r.gmin) : 0, hi = r.gmax ? GRADES.indexOf(r.gmax) : GRADES.length - 1;
      GRADES.slice(lo, hi + 1).forEach((g) => s.add(g));
    }
    return GRADES.filter((g) => s.has(g));
  }
  // Інтервали розмірів [від, до], для яких є значення (суміжні інтервали склеєні).
  sizeRanges(letter, g) {
    if (this.isFormulaLetter(letter)) return [[1, 3150]];
    const gi = GRADES.indexOf(g);
    const rs = this.devPairs.filter((p) => p.letter === letter && p.grade === g).map((p) => [p.from, p.to]);
    for (const r of this.dev) {
      if (r.letter !== letter) continue;
      const lo = r.gmin ? GRADES.indexOf(r.gmin) : 0, hi = r.gmax ? GRADES.indexOf(r.gmax) : GRADES.length - 1;
      if (gi >= lo && gi <= hi) rs.push([r.from, r.to]);
    }
    rs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [];
    for (const [a, b] of rs) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]);
    }
    return merged;
  }
  fmtRanges(rs) { return rs.map(([a, b]) => `${a}–${b}`).join(", "); }
  materialNames() { return this.materials.map((m) => m.name).sort(); }
  material(name) { return this.materials.find((m) => m.name === name) || null; }
  hardnessRows() { return [...this.hardness].sort((a, b) => a[0] - b[0]); }
  counts() {
    return { it: this.it.size, dev: this.dev.length + this.devPairs.length, mat: this.materials.length, hard: this.hardness.length };
  }
}

// «+295+270», «+21 0», «0-21», «-20 -41», «+7,5-7,5» -> [верхнє, нижнє] (мкм).
// Якщо нуль «приліпився» без пробілу («+210» замість «+21 0»), розділяємо за допомогою допуску IT.
function parsePair(raw, itValue) {
  if (typeof raw === "number") {
    throw new Error(`число ${raw}: потрібні два значення (верхнє і нижнє відхилення) ТЕКСТОМ, напр. +21 0. ` +
      "Імовірно, Excel перетворив запис на формулу - задайте для клітинок текстовий формат");
  }
  const s = String(raw).trim().replace(/[−–]/g, "-").replace(/,/g, ".");
  const re = /[+-]?\d+(?:\.\d+)?/g;
  const toks = s.match(re) || [];
  if (s.replace(re, "").replace(/[\s;/]+/g, "") !== "" || toks.length === 0) {
    throw new Error(`не вдалося прочитати «${raw}»`);
  }
  let up, low;
  if (toks.length === 2) {
    [up, low] = toks.map(Number);
  } else if (toks.length === 1) {
    const v = Number(toks[0]);
    if (!(v > 0 && Number.isInteger(v) && v % 10 === 0) || itValue == null || Math.abs(v / 10 - itValue) > Math.max(3, 0.05 * itValue)) {
      throw new Error(`не вдалося розділити «${raw}» на верхнє і нижнє відхилення, запишіть через пробіл (напр. +21 0)`);
    }
    up = v / 10; low = 0;
  } else {
    throw new Error(`у «${raw}» має бути рівно два значення, а знайдено ${toks.length}`);
  }
  if (up < low) throw new Error(`у «${raw}» верхнє відхилення менше нижнього (першим пишіть верхнє)`);
  return [up, low];
}

// sheets: { "назва листа": [ {заголовок: значення}, ... ] } (заголовки з регістром як в Excel!)
export function parseSheets(sheets) {
  const errors = [];
  const named = {};
  for (const [n, rows] of Object.entries(sheets)) named[norm(n)] = rows;
  const pickName = (key) => ALIASES[key].find((n) => named[n]);
  const pick = (key) => { const n = pickName(key); return n ? named[n].map(lowKeys) : null; };
  const used = new Set(["it", "mat", "hard"].map(pickName).filter(Boolean));
  const each = (rows, label, fn) => {
    const out = [];
    (rows || []).forEach((r, idx) => {
      try { out.push(fn(r)); } catch (e) { errors.push(`${label}, рядок ${idx + 2}: ${e.message}`); }
    });
    return out;
  };

  const it = new Map();
  // Формат: колонки «Понад, мм», «До вкл., мм», IT1 … IT18
  //   IT1-IT11 у мкм, IT12-IT18 у мм (переводимо в мкм); «—» або порожньо в «Понад» = 1 мм.
  // Старий формат: size_from, size_to, grade, value_um.
  each(pick("it"), "IT", (r) => {
    const keys = Object.keys(r);
    if ("grade" in r) {
      const lo = needNum(r.size_from, "size_from"), hi = needNum(r.size_to, "size_to");
      const gr = grade(r.grade);
      if (!gr) throw new Error("порожній квалітет");
      it.set(`${lo}|${hi}|${gr}`, needNum(r.value_um, "value_um"));
      return;
    }
    const kFrom = keys.find((k) => /^(понад|від|size_from)/.test(k));
    const kTo = keys.find((k) => /^(до|size_to)/.test(k));
    if (!kFrom || !kTo) throw new Error("не знайдено колонки «Понад, мм» / «До вкл., мм»");
    const rawFrom = r[kFrom];
    const lo = isEmpty(rawFrom) || isDash(String(rawFrom)) ? 1 : needNum(rawFrom, kFrom);
    const hi = needNum(r[kTo], kTo);
    for (const k of keys) {
      const m = /^it\s*(01|0|[1-9]|1[0-8])$/.exec(k);
      if (!m || isEmpty(r[k])) continue;
      const gr = m[1];
      let v = needNum(r[k], k);
      if (parseInt(gr, 10) >= 12) v = Math.round(v * 1000 * 1000) / 1000; // мм -> мкм
      it.set(`${lo}|${hi}|${gr}`, v);
    }
  });

  // Допуск IT для розміру hi (мм): потрібен ЛИШЕ щоб розділити «приліплений» нуль (+210 → +21 0).
  // Ніяких перевірок відхилень проти таблиці IT не робиться - таблиці відхилень вважаються еталоном.
  const itFor = (hi, gr) => {
    try {
      const [rlo, rhi] = findRange(hi);
      const own = it.get(`${rlo}|${rhi}|${gr}`);
      return own !== undefined ? own : calcIT(rlo, rhi, gr);
    } catch { return null; }
  };

  // Таблиці відхилень отворів/валів: ...«Понад, мм | До вкл., мм | A9 | A10 | … | B11»
  // Літера велика = отвір, мала = вал. Комірка = «верхнє нижнє» у мкм; порожня = не передбачено.
  // Таблиць на аркуші може бути кілька підряд: заголовок «Понад, мм» повторюється перед кожною.
  const devPairs = [];
  let tablesSeen = false;
  const parseDevTables = (rows, label) => {
    if (!rows.length) return;
    let kFrom = null, kTo = null, cols = [];
    const setHeader = (labels) => {   // labels: {ключ колонки: текст заголовка}
      kFrom = Object.keys(labels).find((k) => /^(понад|від|size_from)/i.test(labels[k])) ?? null;
      kTo = Object.keys(labels).find((k) => /^(до(\s|,|$)|size_to)/i.test(labels[k])) ?? null;
      cols = [];
      for (const [k, lb] of Object.entries(labels)) {
        if (/^[A-Za-z]{1,2}\s*\d{1,2}$/.test(lb)) tablesSeen = true;
        const m = /^([A-Za-z]{1,2})\s*(\d{1,2})$/.exec(lb);
        if (!m) continue;
        const letter = m[1];
        if (letter !== letter.toLowerCase() && letter !== letter.toUpperCase()) {
          errors.push(`${label}: заголовок «${lb}» - літера має бути або вся велика (отвір), або вся мала (вал)`);
          continue;
        }
        try { cols.push({ key: k, letter, grade: grade(m[2]), label: lb }); } catch (e) {
          errors.push(`${label}: заголовок «${lb}» - ${e.message}`);
        }
      }
    };
    setHeader(Object.fromEntries(Object.keys(rows[0]).map((k) => [k, String(k).trim()])));
    rows.forEach((r, idx) => {
      const rowNo = idx + 2;
      if (kFrom && typeof r[kFrom] === "string" && /^(понад|від)/i.test(r[kFrom].trim())) {
        setHeader(Object.fromEntries(Object.keys(r).map((k) => [k, String(r[k] ?? "").trim()])));
        return;                                   // це новий рядок заголовка
      }
      if (!kFrom || !kTo || !cols.length) return;
      let lo, hi;
      try {
        lo = isEmpty(r[kFrom]) || isDash(String(r[kFrom])) ? 1 : needNum(r[kFrom], "Понад, мм");
        hi = needNum(r[kTo], "До вкл., мм");
      } catch (e) { errors.push(`${label}, рядок ${rowNo}: ${e.message}`); return; }
      for (const c of cols) {
        const raw = r[c.key];
        if (isEmpty(raw) || isDash(raw)) continue;     // значення не передбачено
        try {
          const [up, low] = parsePair(raw, itFor(hi, c.grade));
          devPairs.push({ letter: c.letter, grade: c.grade, from: lo, to: hi, lower: low, upper: up });
        } catch (e) { errors.push(`${label}, рядок ${rowNo}, ${c.label}: ${e.message}`); }
      }
    });
  };

  // Старий «довгий» формат відхилень (лист deviations із колонками letter, kind, value_um ...)
  let dev = [];
  for (const [rawName, rows] of Object.entries(sheets)) {
    const n = norm(rawName);
    if (used.has(n) || SKIP_SHEETS.includes(n) || !rows.length) continue;
    if ("letter" in lowKeys(rows[0])) {
      dev = dev.concat(each(rows.map(lowKeys), rawName, (r) => {
        const letter = String(r.letter ?? "").trim();
        const kind = String(r.kind ?? "").trim().toLowerCase();
        if (!["ei", "es"].includes(kind)) throw new Error("kind має бути ei або es");
        if (!letter || (letter !== letter.toLowerCase() && letter !== letter.toUpperCase())) {
          throw new Error("літера має бути або вся велика, або вся мала");
        }
        return {
          letter, from: needNum(r.size_from, "size_from"), to: needNum(r.size_to, "size_to"),
          gmin: grade(r.grade_min), gmax: grade(r.grade_max), kind, value: needNum(r.value_um, "value_um"),
        };
      }));
    } else {
      parseDevTables(rows, rawName);
    }
  }

  const materials = each(pick("mat"), "materials", (r) => {
    const name = String(r.name ?? "").trim();
    if (!name) throw new Error("порожня назва");
    return { name, vcTurn: num(r.vc_turn), vcMill: num(r.vc_mill), vcDrill: num(r.vc_drill), kc: num(r.kc) };
  });

  const hardness = each(pick("hard"), "hardness", (r) => [num(r.hrc), num(r.hv), num(r.hb)])
    .filter((x) => x.some((v) => v !== null));

  if (!pick("it") && !pick("mat") && !pick("hard") && !dev.length && !devPairs.length && !tablesSeen) {
    errors.push("У файлі не знайдено жодної таблиці (IT, відхилень, materials, hardness)");
  }
  return new Database({ it, dev: dev.filter(Boolean), devPairs, materials, hardness, errors });
}

export function emptyDatabase(error) {
  return new Database({ it: new Map(), dev: [], devPairs: [], materials: [], hardness: [], errors: error ? [error] : [] });
}

export async function loadDatabase(url) {
  if (typeof XLSX === "undefined") {
    throw new Error("Не завантажилась бібліотека читання Excel (перевірте інтернет-з'єднання)");
  }
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Не знайдено файл даних ${url} (код ${resp.status})`);
  const wb = XLSX.read(await resp.arrayBuffer(), { type: "array" });
  const sheets = {};
  for (const name of wb.SheetNames) {
    // Заголовки лишаємо як є: регістр літери (A9 / a9) визначає отвір чи вал.
    sheets[name.trim()] = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null, raw: true })
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v])));
  }
  return parseSheets(sheets);
}
