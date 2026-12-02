// Дані: читання data/tolfit_data.xlsx (бібліотека SheetJS підключена в index.html)
// і перетворення в об'єкт Database, який використовують калькулятори.
import { GRADES } from "./core.js";

const ALIASES = {
  it: ["it", "допуски it"],
  dev: ["deviations", "відхилення", "основні відхилення"],
  mat: ["materials", "матеріали"],
  hard: ["hardness", "твердість"],
};

const isEmpty = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function num(v) {
  if (isEmpty(v)) return null;
  const x = typeof v === "number" ? v : Number(String(v).trim().replace(",", ".").replace("+", ""));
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
  constructor({ it, dev, materials, hardness, errors }) {
    this.it = it; this.dev = dev; this.materials = materials; this.hardness = hardness; this.errors = errors;
  }
  itOverride(lo, hi, g) {
    const v = this.it.get(`${lo}|${hi}|${g}`);
    return v === undefined ? null : v;
  }
  deviationsFor(letter, d) {
    return this.dev.filter((r) => r.letter === letter && r.to >= d && (r.from < d || (d === 1 && r.from === 1)));
  }
  letters() { return [...new Set(this.dev.map((r) => r.letter))]; }
  materialNames() { return this.materials.map((m) => m.name).sort(); }
  material(name) { return this.materials.find((m) => m.name === name) || null; }
  hardnessRows() { return [...this.hardness].sort((a, b) => a[0] - b[0]); }
  counts() {
    return { it: this.it.size, dev: this.dev.length, mat: this.materials.length, hard: this.hardness.length };
  }
}

// sheets: { "назва листа в нижньому регістрі": [ {колонка: значення}, ... ] }
export function parseSheets(sheets) {
  const errors = [];
  const pick = (key) => {
    for (const n of ALIASES[key]) if (sheets[n]) return sheets[n];
    return null;
  };
  const each = (rows, label, fn) => {
    const out = [];
    (rows || []).forEach((r, idx) => {
      try { out.push(fn(r)); } catch (e) { errors.push(`${label}, рядок ${idx + 2}: ${e.message}`); }
    });
    return out;
  };

  const it = new Map();
  // Формат 1 (ваш): колонки «Понад, мм», «До вкл., мм», IT1 … IT18
  //   IT1-IT11 у мкм, IT12-IT18 у мм (переводимо в мкм); «—» або порожньо в «Понад» = 1 мм.
  // Формат 2 (старий): size_from, size_to, grade, value_um.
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
    const lo = isEmpty(rawFrom) || /^[—–-]+$/.test(String(rawFrom).trim()) ? 1 : needNum(rawFrom, kFrom);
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

  const dev = each(pick("dev"), "deviations", (r) => {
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
  });

  const materials = each(pick("mat"), "materials", (r) => {
    const name = String(r.name ?? "").trim();
    if (!name) throw new Error("порожня назва");
    return { name, vcTurn: num(r.vc_turn), vcMill: num(r.vc_mill), vcDrill: num(r.vc_drill), kc: num(r.kc) };
  });

  const hardness = each(pick("hard"), "hardness", (r) => [num(r.hrc), num(r.hv), num(r.hb)])
    .filter((x) => x.some((v) => v !== null));

  if (!pick("it") && !pick("dev") && !pick("mat") && !pick("hard")) {
    errors.push("У файлі не знайдено листів IT / deviations / materials / hardness");
  }
  return new Database({ it, dev: dev.filter(Boolean), materials, hardness, errors });
}

export function emptyDatabase(error) {
  return new Database({ it: new Map(), dev: [], materials: [], hardness: [], errors: error ? [error] : [] });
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
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null, raw: true });
    sheets[name.trim().toLowerCase()] = rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase(), v])));
  }
  return parseSheets(sheets);
}
