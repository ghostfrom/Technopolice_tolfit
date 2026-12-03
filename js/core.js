// Розрахункове ядро (без інтерфейсу): допуски IT, відхилення/посадки,
// режими різання, твердість, фаски й радіуси ЧПК.
// Це переписані на JavaScript модулі Python-версії; логіка та формули ті самі.

// ---------------------------------------------------------------- допуски IT
export const RANGES = [
  [1, 3], [3, 6], [6, 10], [10, 18], [18, 30], [30, 50], [50, 80], [80, 120],
  [120, 180], [180, 250], [250, 315], [315, 400], [400, 500], [500, 630],
  [630, 800], [800, 1000], [1000, 1250], [1250, 1600], [1600, 2000],
  [2000, 2500], [2500, 3150],
];
export const GRADES = ["01", "0", ...Array.from({ length: 18 }, (_, i) => String(i + 1))];
const MULT = { 5: 7, 6: 10, 7: 16, 8: 25, 9: 40, 10: 64, 11: 100, 12: 160, 13: 250, 14: 400, 15: 640, 16: 1000, 17: 1600, 18: 2500 };
const LOW = ["01", "0", "1", "2", "3", "4"];

export function findRange(d) {
  if (!(d >= 1) || d > 3150) throw new Error("Номінальний розмір має бути від 1 до 3150 мм");
  if (d <= 3) return RANGES[0];
  for (const [lo, hi] of RANGES) if (lo < d && d <= hi) return [lo, hi];
  throw new Error("Розмір поза інтервалами");
}

function unitI(D) {
  return D <= 500 ? 0.45 * Math.cbrt(D) + 0.001 * D : 0.004 * D + 2.1;
}

const fr = (x, n = 0) => { const k = 10 ** n; return Math.floor(x * k + 0.5) / k; };

function roundIT(x, g) {
  if (LOW.includes(g)) return fr(x, 1);
  if (x < 100) return fr(x);
  if (x <= 250) return fr(x / 5) * 5;
  return fr(x / 10) * 10;
}

// Допуск IT (мкм) за формулами; null - якщо формули для цього випадку немає.
export function calcIT(lo, hi, g) {
  if (!GRADES.includes(g)) throw new Error(`Невідомий квалітет: ${g}`);
  const D = Math.sqrt(lo * hi);
  if (hi > 500) {
    if (LOW.includes(g)) return null;
    return roundIT(MULT[parseInt(g, 10)] * unitI(D), g);
  }
  let raw;
  if (g === "01") raw = 0.3 + 0.008 * D;
  else if (g === "0") raw = 0.5 + 0.012 * D;
  else if (g === "1") raw = 0.8 + 0.02 * D;
  else if (["2", "3", "4"].includes(g)) {
    const it1 = 0.8 + 0.02 * D, it5 = MULT[5] * unitI(D);
    raw = it1 * Math.pow(it5 / it1, (parseInt(g, 10) - 1) / 4);
  } else raw = MULT[parseInt(g, 10)] * unitI(D);
  return roundIT(raw, g);
}

// Допуск IT: спершу з таблиці Excel (якщо є), інакше за формулою.
export function getIT(d, g, db) {
  const [lo, hi] = findRange(d);
  const v = db ? db.itOverride(lo, hi, g) : null;
  if (v != null) return v;
  const c = calcIT(lo, hi, g);
  if (c == null) {
    throw new Error(`Для розміру ${d} мм квалітет IT${g} не розраховується формулою. Додайте значення в таблицю IT (Excel).`);
  }
  return c;
}

export function itTable(d, db) {
  return GRADES.map((g) => { try { return [g, getIT(d, g, db)]; } catch { return [g, null]; } });
}

// ------------------------------------------------------- відхилення та посадки
export const HOLE_LETTERS = ["A", "B", "C", "CD", "D", "E", "EF", "F", "FG", "G", "H", "JS", "J", "K", "M", "N", "P", "R", "S", "T", "U", "V", "X", "Y", "Z", "ZA", "ZB", "ZC"];
export const SHAFT_LETTERS = HOLE_LETTERS.map((x) => x.toLowerCase());

function lookupDev(db, d, letter, grade) {
  const gi = GRADES.indexOf(grade);
  for (const r of db.deviationsFor(letter, d)) {
    const lo = r.gmin ? GRADES.indexOf(r.gmin) : -1e6;
    const hi = r.gmax ? GRADES.indexOf(r.gmax) : 1e6;
    if (lo <= gi && gi <= hi) return [r.kind, r.value];
  }
  return null;
}

// Повідомлення, коли в таблицях немає значення: підказує, що саме доступне.
export function missingDevMessage(db, d, letter, grade) {
  const rs = db.sizeRanges(letter, grade);
  if (rs.length) {
    return `Для ${letter}${grade} немає значення для Ø${d} мм. Доступні розміри: ${db.fmtRanges(rs)} мм.`;
  }
  const gs = db.gradesFor(letter);
  if (gs.length) {
    return `Квалітет ${grade} для поля ${letter} відсутній у таблицях. Доступні квалітети для ${letter}: ${gs.join(", ")}.`;
  }
  return `Поле допуску ${letter} відсутнє в таблицях Excel.`;
}

// Старий формат: основне відхилення з листа deviations + допуск IT.
function devFromDb(db, d, letter, grade) {
  const f = lookupDev(db, d, letter, grade);
  if (!f) throw new Error(missingDevMessage(db, d, letter, grade));
  const it = getIT(d, grade, db);
  const [kind, v] = f;
  return kind === "ei" ? [v, v + it] : [v - it, v];
}

// Спершу таблиця з Excel (готові [нижнє, верхнє]), потім формули для H/JS і старий формат.
// Повертає [EI, ES] у мкм для отвору.
export function holeDev(db, d, letter, grade) {
  const t = db.devPair(letter, grade, d);
  if (t) return t;
  if (letter === "H") return [0, getIT(d, grade, db)];
  if (letter === "JS") { const it = getIT(d, grade, db); return [-it / 2, it / 2]; }
  return devFromDb(db, d, letter, grade);
}

// Повертає [ei, es] у мкм для вала.
export function shaftDev(db, d, letter, grade) {
  const t = db.devPair(letter, grade, d);
  if (t) return t;
  if (letter === "h") return [-getIT(d, grade, db), 0];
  if (letter === "js") { const it = getIT(d, grade, db); return [-it / 2, it / 2]; }
  return devFromDb(db, d, letter, grade);
}

export function calcFit(d, EI, ES, ei, es) {
  const Smax = ES - ei, Smin = EI - es;
  const kind = Smin >= 0 ? "З зазором" : Smax <= 0 ? "З натягом" : "Перехідна";
  return {
    Smax, Smin, kind, Tfit: Smax - Smin,
    Dmax: d + ES / 1000, Dmin: d + EI / 1000, dmax: d + es / 1000, dmin: d + ei / 1000,
  };
}

export function fmtDev(v) {
  if (Math.abs(v) < 1e-9) return "0";
  const s = (v / 1000).toFixed(3);
  return v > 0 ? "+" + s : s;
}

// ------------------------------------------------------------ режими різання
const rpm = (vc, D) => (1000 * vc) / (Math.PI * D);

export function turning({ D, vc, f, ap, L, kc, eta = 0.85 }) {
  const n = rpm(vc, D), vf = f * n, Fc = kc * ap * f;
  return { n, vf, T: L / vf, Q: vc * f * ap, Fc, P: (Fc * vc) / (60000 * eta) };
}

export function milling({ D, vc, fz, z, ap, ae, L, kc, eta = 0.85 }) {
  const n = rpm(vc, D), vf = fz * z * n, Q = (ap * ae * vf) / 1000;
  return { n, vf, T: L / vf, Q, P: (Q * kc) / (60000 * eta) };
}

export function drilling({ D, vc, f, L }) {
  const n = rpm(vc, D), vf = f * n;
  return { n, vf, T: L / vf, Q: (Math.PI * D * D / 4 * vf) / 1000 };
}

// ------------------------------------------------------------------ твердість
export const SCALES = ["HRC", "HV", "HB"];
const IDX = { HRC: 0, HV: 1, HB: 2 };

export function hardnessConvert(rows, src, value, dst) {
  if (src === dst) return value;
  const i = IDX[src], j = IDX[dst];
  const pts = rows.filter((r) => r[i] != null && r[j] != null).map((r) => [r[i], r[j]]).sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) throw new Error(`У таблиці твердості мало даних для пари ${src} → ${dst}. Додайте рядки на лист 'hardness' в Excel.`);
  const lo = pts[0][0], hi = pts[pts.length - 1][0];
  if (value < lo || value > hi) throw new Error(`${src} = ${value} поза діапазоном таблиці (${lo}…${hi})`);
  for (let k = 0; k < pts.length - 1; k++) {
    const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
    if (x0 <= value && value <= x1) return x1 === x0 ? y0 : y0 + ((y1 - y0) * (value - x0)) / (x1 - x0);
  }
  throw new Error("Значення не знайдено в таблиці");
}

// {шкала: значення|null} для двох інших шкал; якщо обидві неможливі - кидає помилку.
export function hardnessAll(rows, src, value) {
  const out = {};
  let firstErr = null;
  for (const dst of SCALES) {
    if (dst === src) continue;
    try { out[dst] = hardnessConvert(rows, src, value, dst); } catch (e) { out[dst] = null; firstErr = firstErr || e; }
  }
  if (Object.values(out).every((v) => v == null)) throw firstErr;
  return out;
}

// ---------------------------------------------------- фаски й радіуси (токарка)
const f3 = (x) => { const s = x.toFixed(3); return s === "-0.000" ? "0.000" : s; };
const gcode = (cmd, { x, z, i, k } = {}) =>
  [cmd, x != null && `X${f3(x)}`, z != null && `Z${f3(z)}`, i != null && `I${f3(i)}`, k != null && `K${f3(k)}`].filter(Boolean).join(" ");
// Опукла дуга: задній револьвер - G03, передній - G02; увігнута - навпаки.
const dirCmd = (convex, rear) => (convex === rear ? "G03" : "G02");

// Зовнішня фаска на торці вала діаметром D. size - катет по Z (byX=false) або по радіусу.
export function chamferFace(D, size, angleDeg = 45, byX = false, z0 = 0) {
  if (!(angleDeg > 0 && angleDeg < 90)) throw new Error("Кут фаски має бути між 0° та 90°");
  const t = Math.tan((angleDeg * Math.PI) / 180);
  const legR = byX ? size : size * t;
  const legZ = byX ? size / t : size;
  if (2 * legR >= D) throw new Error("Фаска завелика: радіальний катет має бути менший за D/2");
  const xs = D - 2 * legR, ze = z0 - legZ;
  return {
    start: [xs, z0], end: [D, ze], legZ, legR, legD: 2 * legR, length: Math.hypot(legZ, legR),
    gcode: [`(Фаска ${+legZ.toFixed(3)} x ${angleDeg} град.)`, gcode("G01", { x: xs, z: z0 }), gcode("G01", { x: D, z: ze })],
  };
}

// Зовнішнє заокруглення кромки торця вала діаметром D.
export function filletFace(D, R, z0 = 0, rear = true) {
  if (!(R > 0) || 2 * R >= D) throw new Error("Радіус має бути > 0 і менший за D/2");
  const cmd = dirCmd(true, rear), xs = D - 2 * R, ze = z0 - R;
  return {
    start: [xs, z0], end: [D, ze], center: [xs, ze], I: 0, K: -R, cmd,
    gcode: [`(Радіус R${R} на торці)`, gcode("G01", { x: xs, z: z0 }), gcode(cmd, { x: D, z: ze, i: 0, k: -R }),
      `(${cmd} X${f3(D)} Z${f3(ze)} R${f3(R)} - те саме через R)`],
  };
}

// Галтель у внутрішньому куті уступа: d - менший діаметр, zs - Z торця уступа.
export function filletShoulder(d, R, zs, rear = true) {
  if (!(R > 0)) throw new Error("Радіус має бути більше 0");
  const cmd = dirCmd(false, rear), zStart = zs + R, xEnd = d + 2 * R;
  return {
    start: [d, zStart], end: [xEnd, zs], center: [xEnd, zStart], I: R, K: 0, cmd,
    gcode: [`(Галтель R${R} у куті уступа)`, gcode("G01", { x: d, z: zStart }), gcode(cmd, { x: xEnd, z: zs, i: R, k: 0 }),
      `(${cmd} X${f3(xEnd)} Z${f3(zs)} R${f3(R)} - те саме через R)`],
  };
}
