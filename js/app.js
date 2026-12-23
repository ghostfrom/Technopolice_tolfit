// Інтерфейс: головний екран із плитками → калькулятор.
import * as C from "./core.js";
import { loadDatabase, emptyDatabase } from "./data.js";
import * as T from "./threads.js?v=14";
import { addDefaultMaterials } from "./materials.js?v=14";
import * as GC from "./gcode.js?v=14";
import * as HD from "./hardness.js?v=14";
import * as RG from "./roughness.js?v=16";

// ===================== НАЛАШТУВАННЯ (змінюйте тут) =====================
const APP_NAME = "ТолФіт-Технополіс";
const DATA_URL = "data/tolfit_data.xlsx";
// Калькулятори: [ключ, назва, опис, теги-«пілюлі»]
const CALCS = [
  ["tol", "Допуск розміру", "Граничні відхилення отвору чи вала за полем допуску та квалітетом.", ["ES · EI", "Dmax · Dmin"]],
  ["fit", "Посадки", "Зазори й натяги, тип посадки та граничні розміри отвору і вала.", ["Із зазором", "З натягом", "Перехідна"]],
  ["it", "Допуски IT", "Стандартні допуски IT01–IT18 для будь-якого розміру до 3150 мм.", ["IT01–IT18", "до 3150 мм"]],
  ["cut", "Режими різання", "Обороти, подача, основний час і потужність для обробки на верстатах.", ["Точіння", "Фрезерування", "Свердління"]],
  ["hard", "Твердість HV · HBW · HRC", "Перетворення між HV, HBW, HRC і межею міцності Rm за ISO 18265 з інтерполяцією та повною таблицею.", ["HV", "HBW", "HRC", "Rm"]],
  ["cnc", "Фаски та радіуси ЧПК", "Координати, I/K та фрагмент програми G01/G02/G03 для токарки.", ["Фаска", "Радіус", "G02 / G03"]],
  ["thread", "Довідник різьб", "Метричні, дюймові UN, конічні NPT і R/Rc, трубна G: розміри, допуски, внутрішні й зовнішні.", ["Метричні", "Дюймові", "Конічні"]],
  ["gcode", "Генератор G-коду", "Токарна й фрезерна обробка: ISO-код для Fanuc, Siemens, Mitsubishi, Haas із ескізом траєкторії.", ["Токарна", "Фрезерна", "ISO G-код"]],
  ["rough", "Довідник шорсткості", "Ra, Rz, класи ∇ і ISO N, способи обробки, рекомендована шорсткість за допуском і подача для потрібної Ra.", ["Ra · Rz", "Класи ∇ / N", "Подача"]],
];
// ========================================================================

const $ = (s) => document.querySelector(s);
const mainEl = $("#app"), backBtn = $("#back"), pill = $("#pill");
let app = mainEl;   // куди малює поточний екран (на сторінці калькулятора - його блок)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const g = (x, d = 3) => String(+Number(x).toFixed(d)); // число без зайвих нулів
let db = emptyDatabase();

// ---------- допоміжні конструктори HTML ----------
const opts = (list, sel) => list.map((o) => `<option${o === sel ? " selected" : ""}>${esc(o)}</option>`).join("");
const sel = (id, label, list, v) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${opts(list, v)}</select></div>`;
const inp = (id, label, v = "", unit = "") =>
  `<div class="field"><label for="${id}">${label}${unit ? `, ${unit}` : ""}</label><input id="${id}" type="text" inputmode="decimal" value="${esc(v)}"></div>`;
const rowHtml = (a, b) => `<div class="row"><span>${a}</span><span>${b}</span></div>`;
const card = (title, rows, cls = "c-primary") => `<div class="card ${cls}"><h3>${title}</h3>${rows.map(([a, b]) => rowHtml(a, b)).join("")}</div>`;
const val = (id) => $("#" + id).value;
const num = (id, name, positive = true) => {
  const x = Number(String(val(id)).trim().replace(",", "."));
  if (String(val(id)).trim() === "" || Number.isNaN(x)) throw new Error(`Поле «${name}» має бути числом`);
  if (positive && x <= 0) throw new Error(`Поле «${name}» має бути більше 0`);
  return x;
};
// Обгортка розрахунку: показує результат або повідомлення про помилку.
function run(outId, fn) {
  const out = $("#" + outId);
  try { out.innerHTML = fn(); } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}
// Літери, квалітети й доступні розміри беруться з Excel (див. Database у data.js).
const holeLetters = () => db.letterList(true);
const shaftLetters = () => db.letterList(false);
// <option> квалітетів для літери: лише ті, що є в Excel; поточний лишається, якщо доступний.
const gradeOpts = (letter, cur) => {
  const gs = db.gradesFor(letter);
  return opts(gs, gs.includes(cur) ? cur : gs.includes("7") ? "7" : gs[0]);
};
const availText = (letter, grade) => {
  const rs = db.sizeRanges(letter, grade);
  return rs.length ? `Для ${letter}${grade} доступні розміри: ${db.fmtRanges(rs)} мм` : `Для ${letter}${grade} немає значень у таблицях`;
};
const bind = (id, fn) => $("#" + id).addEventListener("click", fn);

// ---------- екрани калькуляторів ----------
const screens = {
  tol() {
    app.innerHTML = `
      <div class="form">${sel("part", "Деталь", ["Отвір", "Вал"], "Отвір")}${sel("letter", "Поле допуску", holeLetters(), "H")}${sel("grade", "Квалітет", db.gradesFor("H"), "7")}</div>
      <p class="muted small" id="avail"></p>
      <div class="form">${inp("size", "Номінальний розмір", "30", "мм")}</div>
      <button class="btn" id="go">Розрахувати</button><div id="out"></div>`;
    const hint = () => { $("#avail").textContent = availText(val("letter"), val("grade")); };
    const refreshGrades = () => { $("#grade").innerHTML = gradeOpts(val("letter"), val("grade")); hint(); };
    $("#part").addEventListener("change", () => {
      const hole = val("part") === "Отвір";
      $("#letter").innerHTML = opts(hole ? holeLetters() : shaftLetters(), hole ? "H" : "h");
      refreshGrades();
    });
    $("#letter").addEventListener("change", refreshGrades);
    $("#grade").addEventListener("change", hint);
    hint();
    bind("go", () => run("out", () => {
      const d = num("size", "Номінальний розмір"), hole = val("part") === "Отвір", lt = val("letter"), gr = val("grade");
      const [lo, up] = hole ? C.holeDev(db, d, lt, gr) : C.shaftDev(db, d, lt, gr);
      const it = up - lo;   // допуск = різниця відхилень (збігається з таблицею відхилень)
      return card(`Ø${g(d)}${lt}${gr}`, [
        [`Допуск IT${gr}`, `${g(it, 1)} мкм`],
        [hole ? "ES" : "es", `${C.fmtDev(up)} мм`], [hole ? "EI" : "ei", `${C.fmtDev(lo)} мм`],
        [hole ? "Dmax" : "dmax", `${(d + up / 1000).toFixed(3)} мм`], [hole ? "Dmin" : "dmin", `${(d + lo / 1000).toFixed(3)} мм`],
      ]);
    }));
  },

  fit() {
    const sl0 = shaftLetters().includes("f") ? "f" : shaftLetters()[0];   // вал за замовчуванням
    app.innerHTML = `
      <div class="form">${inp("size", "Номінальний розмір", "30", "мм")}</div>
      <div class="form">${sel("hl", "Отвір", holeLetters(), "H")}${sel("hg", "Квалітет отвору", db.gradesFor("H"), "7")}</div>
      <p class="muted small" id="availH"></p>
      <div class="form">${sel("sl", "Вал", shaftLetters(), sl0)}${sel("sg", "Квалітет вала", db.gradesFor(sl0), "7")}</div>
      <p class="muted small" id="availS"></p>
      <button class="btn" id="go">Розрахувати</button><div id="out"></div>`;
    const hintH = () => { $("#availH").textContent = availText(val("hl"), val("hg")); };
    const hintS = () => { $("#availS").textContent = availText(val("sl"), val("sg")); };
    $("#hl").addEventListener("change", () => { $("#hg").innerHTML = gradeOpts(val("hl"), val("hg")); hintH(); });
    $("#sl").addEventListener("change", () => { $("#sg").innerHTML = gradeOpts(val("sl"), val("sg")); hintS(); });
    $("#hg").addEventListener("change", hintH);
    $("#sg").addEventListener("change", hintS);
    hintH(); hintS();
    bind("go", () => run("out", () => {
      const d = num("size", "Номінальний розмір");
      const [EI, ES] = C.holeDev(db, d, val("hl"), val("hg")), [ei, es] = C.shaftDev(db, d, val("sl"), val("sg"));
      const r = C.calcFit(d, EI, ES, ei, es);
      const cls = { "З зазором": "c-blue", "З натягом": "c-red", "Перехідна": "c-orange" }[r.kind];
      const gap = r.kind === "З зазором" ? [["Smax", r.Smax], ["Smin", r.Smin]]
        : r.kind === "З натягом" ? [["Nmax", -r.Smin], ["Nmin", -r.Smax]] : [["Smax", r.Smax], ["Nmax", -r.Smin]];
      return card(`Ø${g(d)} ${val("hl")}${val("hg")}/${val("sl")}${val("sg")} — ${r.kind}`,
          [...gap.map(([n, v]) => [n, `${g(v)} мкм`]), ["Допуск посадки", `${g(r.Tfit)} мкм`]], cls)
        + card("Отвір", [["ES", `${C.fmtDev(ES)} мм`], ["EI", `${C.fmtDev(EI)} мм`], ["Dmax / Dmin", `${r.Dmax.toFixed(3)} / ${r.Dmin.toFixed(3)}`]], "")
        + card("Вал", [["es", `${C.fmtDev(es)} мм`], ["ei", `${C.fmtDev(ei)} мм`], ["dmax / dmin", `${r.dmax.toFixed(3)} / ${r.dmin.toFixed(3)}`]], "");
    }));
  },

  it() {
    app.innerHTML = `
      <div class="form">${inp("size", "Номінальний розмір", "30", "мм")}${sel("grade", "Квалітет IT", C.GRADES, "7")}</div>
      <button class="btn" id="go">Розрахувати</button><div id="out"></div>`;
    bind("go", () => run("out", () => {
      const d = num("size", "Номінальний розмір"), [lo, hi] = C.findRange(d), v = C.getIT(d, val("grade"), db);
      const rows = C.itTable(d, db).map(([gr, x]) => `<tr><td>IT${gr}</td><td>${x == null ? "—" : g(x)}</td></tr>`).join("");
      return card(`IT${val("grade")} = ${g(v)} мкм = ${(v / 1000).toFixed(4)} мм`, [["Інтервал", `${g(lo)}–${g(hi)} мм`]])
        + `<div class="card"><table><thead><tr><th>Квалітет</th><th>мкм</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }));
  },

  cut() {
    const ops = ["Точіння", "Фрезерування", "Свердління"], mats = db.materialNames();
    app.innerHTML = `
      <div class="form">${sel("op", "Операція", ops, "Точіння")}${sel("mat", "Матеріал", ["—", ...mats], "—")}</div>
      <div class="form">
        <span id="f_D">${inp("D", "Діаметр D", "50", "мм")}</span>${inp("vc", "Швидкість vc", "150", "м/хв")}
        <span id="f_f">${inp("f", "Подача", "0.2", "мм/об")}</span><span id="f_z">${inp("z", "Кількість зубів z", "4")}</span>
        <span id="f_ap">${inp("ap", "Глибина ap", "2", "мм")}</span><span id="f_ae">${inp("ae", "Ширина ae", "10", "мм")}</span>
        ${inp("L", "Довжина обробки L", "100", "мм")}
        <span id="f_kc">${inp("kc", "Питома сила kc", "2000", "Н/мм²")}</span><span id="f_eta">${inp("eta", "ККД верстата", "0.85")}</span>
      </div>
      <p class="muted small">Вибір матеріалу підставляє орієнтовні vc і kc (твердосплавний інструмент); значення можна змінити вручну. Власні матеріали додаються на листі «materials» в Excel.</p>
      <button class="btn" id="go">Розрахувати</button><div id="out"></div>`;
    const show = {
      "Точіння": ["f_ap", "f_kc", "f_eta"], "Фрезерування": ["f_z", "f_ap", "f_ae", "f_kc", "f_eta"], "Свердління": [],
    };
    const layout = () => {
      const op = val("op");
      for (const id of ["f_z", "f_ap", "f_ae", "f_kc", "f_eta"]) $("#" + id).hidden = !show[op].includes(id);
      $("#f_D label").textContent = { "Точіння": "Діаметр заготовки D, мм", "Фрезерування": "Діаметр фрези D, мм", "Свердління": "Діаметр свердла D, мм" }[op];
      $("#f_f label").textContent = op === "Фрезерування" ? "Подача fz, мм/зуб" : "Подача s, мм/об";
      $("#out").innerHTML = "";
      fill();
    };
    const fill = () => {
      const m = db.material(val("mat"));
      if (!m) return;
      const vc = { "Точіння": m.vcTurn, "Фрезерування": m.vcMill, "Свердління": m.vcDrill }[val("op")];
      if (vc) $("#vc").value = g(vc);
      if (m.kc) $("#kc").value = g(m.kc);
    };
    $("#op").addEventListener("change", layout);
    $("#mat").addEventListener("change", fill);
    layout();
    bind("go", () => run("out", () => {
      const op = val("op"), D = num("D", "D"), vc = num("vc", "vc"), f = num("f", "Подача"), L = num("L", "L");
      let r, extra = [];
      if (op === "Точіння") {
        r = C.turning({ D, vc, f, ap: num("ap", "ap"), L, kc: num("kc", "kc"), eta: num("eta", "ККД") });
        extra = [["Потужність різання", `${r.P.toFixed(2)} кВт`], ["Сила різання Fc", `${r.Fc.toFixed(0)} Н`]];
      } else if (op === "Фрезерування") {
        r = C.milling({ D, vc, fz: f, z: num("z", "z"), ap: num("ap", "ap"), ae: num("ae", "ae"), L, kc: num("kc", "kc"), eta: num("eta", "ККД") });
        extra = [["Потужність різання", `${r.P.toFixed(2)} кВт`]];
      } else r = C.drilling({ D, vc, f, L });
      return card(op, [["Обороти n", `${r.n.toFixed(0)} об/хв`], ["Подача хвилинна vf", `${r.vf.toFixed(1)} мм/хв`],
        ["Основний час T", `${r.T.toFixed(2)} хв`], ["Продуктивність Q", `${r.Q.toFixed(1)} см³/хв`], ...extra]);
    }));
  },

  hard() {
    const scales = ["HV", "HBW", "HRC", "Rm (МПа)"], key = (t) => t.split(" ")[0];
    const examples = [["300 HBW", "HBW", 300], ["190 HBW", "HBW", 190], ["40 HRC", "HRC", 40], ["45 HRC", "HRC", 45], ["700 HV", "HV", 700], ["1000 МПа", "Rm", 1000]];
    app.innerHTML = `
      <div class="form">${sel("src", "Виміряно за шкалою", scales, "HV")}${inp("v", "Значення", "400")}</div>
      <p class="muted small">Шкалу візьміть зі звіту випробування чи приладу: HV10, HBW 10/3000 або HRC.</p>
      <div class="chips">${examples.map(([t, sc, v]) => `<button type="button" class="chip" data-sc="${sc}" data-v="${v}">${t}</button>`).join("")}</div>
      <div id="out"></div>
      <div class="form"><button class="btn btn-mini" id="h_reset">Скинути</button><button class="btn btn-mini" id="h_copy">Скопіювати результат</button></div>
      <details class="card"><summary>Повна таблиця ISO 18265 (80–900 HV)</summary><div class="tscroll" id="h_table"></div></details>
      <div class="card"><h3>Що означають значення в таблиці й на картках</h3><dl class="defs">
        <dt>HV10 (Віккерс)</dt><dd>В поверхню вдавлюють алмазну піраміду з навантаженням 10 кгс і міряють діагоналі відбитка. Твердість — це навантаження, поділене на площу відбитка. Шкала працює для будь-якої твердості, тому в таблиці вона основна (ISO 6507-1).</dd>
        <dt>HBW 10/3000 (Брінелль)</dt><dd>Твердосплавну кульку Ø10 мм вдавлюють із силою 3000 кгс і міряють діаметр відбитка. Великий відбиток усереднює структуру, тому метод добре підходить для прокату, поковок і відливок із грубою структурою (ISO 6506-1). Для твердості понад 650 HV не застосовують.</dd>
        <dt>HRC (Роквелл C)</dt><dd>Алмазний конус 120° вдавлюють спершу з малим навантаженням, потім із 150 кгс. Прилад показує глибину вдавлювання, відбиток міряти не треба, тому метод швидкий і зручний на дільниці (ISO 6508-1). Застосовують від ≈ 20 HRC; для м'якших матеріалів беруть HV або HBW.</dd>
        <dt>Rm, МПа</dt><dd>Орієнтовна межа міцності на розрив. Її оцінюють за твердістю (Rm ≈ 3,2 × HV). Це підказка для вибору режимів, а не заміна випробування на розтяг.</dd>
        <dt>Прочерк «—»</dt><dd>У цій частині діапазону шкала не застосовується: HRC нижче 20 (м'які матеріали) або HBW і Rm вище 650 HV.</dd></dl></div>
      <div class="card"><h3>Яке значення твердіше і чому</h3>
        <p><b>У шкалах HV, HBW і HRC більше число означає твердіше.</b> Твердість — це опір матеріалу вдавлюванню. Тверда сталь майже не продавлюється: за того самого навантаження відбиток у HV і HBW менший, а в HRC конус занурюється менше (число HRC — це 100 мінус глибина вдавлювання в одиницях по 0,002 мм).</p>
        <p><b>Числа різних шкал не можна порівнювати напряму.</b> 40 HRC — це приблизно 392 HV, а 200 HV — приблизно 190 HBW. Для цього й потрібен конвертер.</p>
        <p><b>Чому HRC лише для твердих матеріалів.</b> У м'якому матеріалі конус занурюється надто глибоко й шкала втрачає точність, тому нижче ≈ 240 HV колонка HRC у таблиці порожня.</p>
        <p><b>Чому на високій твердості HBW менше за HV</b> (650 HV ≈ 618 HBW): кулька сама трохи деформується й показує занижене значення. Тому понад 650 HBW метод не застосовують.</p>
        <p><b>Чому твердість пов'язана з міцністю.</b> Обидві величини показують опір пластичній деформації, тому вища твердість майже завжди означає вищу Rm.</p></div>
      <div class="card"><h3>Твердість у механообробці</h3>
        <p class="muted small">Чим твердіша заготовка, тим більша сила різання й температура в зоні різання, швидше зношується інструмент і тим нижчі допустимі швидкість різання та подача. Точні режими дивіться в калькуляторі <a class="lnk" href="#cut">«Режими різання»</a> і в каталозі інструмента.</p>
        <div class="tscroll" style="max-height:none"><table class="gtab"><thead><tr><th>HV (прибл.)</th><th>Група</th><th>Приклади матеріалів</th><th>Як це впливає на обробку</th></tr></thead><tbody>${HD.HARD_GROUPS.map((g, i, a) => `<tr><td>${i ? `${a[i - 1][0]}–${g[0] === Infinity ? "…" : g[0]}` : `до ${g[0]}`}</td><td>${g[1]}</td><td>${g[2]}</td><td>${g[3]}</td></tr>`).join("")}</tbody></table></div></div>
      <p class="muted small">Таблиця ISO 18265 діє для нелегованих і низьколегованих сталей. Між рядками значення інтерполюються лінійно. Для аустенітних (нержавіючих) сталей, чавунів і кольорових сплавів вона не підходить. Перетворення не замінює вимірювання в тій шкалі, яку вимагає креслення.</p>`;
    const tableHtml = (hl = []) => `<table><thead><tr><th>HV</th><th>HBW</th><th>HRC</th><th>Rm, МПа</th></tr></thead><tbody>${
      HD.ISO18265.map((r, i) => `<tr${hl.includes(i) ? ' class="hl"' : ""}>${r.map((x) => `<td>${x == null ? "—" : x}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    let last = "";
    const calc = () => {
      const out = $("#out"), sc = key(val("src"));
      let r;
      try { r = HD.convertHardness(sc, num("v", "Значення")); } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; last = ""; $("#h_table").innerHTML = tableHtml(); return; }
      const f = { HV: (x) => x.toFixed(0), HBW: (x) => x.toFixed(0), HRC: (x) => x.toFixed(1), Rm: (x) => x.toFixed(0) };
      const unit = { HV: "HV10", HBW: "HBW 10/3000", HRC: "HRC", Rm: "Rm, МПа" };
      out.innerHTML = `<div class="htiles">${HD.HSCALES.map((s) => `<div class="htile${s === sc ? " in" : ""}"><span>${unit[s]}</span><b>${r[s] == null ? "—" : f[s](r[s])}</b>${r[s] == null ? '<small>поза діапазоном шкали</small>' : s === sc ? "<small>введено</small>" : ""}</div>`).join("")}</div>`
        + (() => { const g = HD.hardGroup(r.HV); return `<div class="card"><h3>Для механообробки: група «${g[1]}»</h3><p><b>Приклади:</b> ${g[2]}</p><p>${g[3]}</p></div>`; })();
      last = HD.HSCALES.map((s) => (r[s] == null ? null : `${s === "Rm" ? "Rm" : s} ${f[s](r[s])}${s === "Rm" ? " МПа" : ""}`)).filter(Boolean).join(" | ") + " (ISO 18265)";
      $("#h_table").innerHTML = tableHtml(r.rows);
    };
    $("#src").addEventListener("change", calc); $("#v").addEventListener("input", calc);
    app.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
      $("#src").value = scales.find((x) => key(x) === b.dataset.sc); $("#v").value = b.dataset.v; calc();
    }));
    bind("h_reset", () => { $("#src").value = "HV"; $("#v").value = "400"; calc(); });
    bind("h_copy", () => {
      const btn = $("#h_copy"), done = () => { btn.textContent = "Скопійовано"; setTimeout(() => { btn.textContent = "Скопіювати результат"; }, 1500); };
      (navigator.clipboard?.writeText(last) || Promise.reject()).then(done, () => { btn.textContent = last || "—"; });
    });
    calc();
  },

  cnc() {
    const modes = ["Фаска на торці", "Радіус на торці", "Галтель у куті уступа"];
    app.innerHTML = `
      <div class="form">${sel("mode", "Тип елемента", modes, modes[0])}
        <span id="f_turret">${sel("turret", "Револьвер", ["Задній (X вгору)", "Передній (X вниз)"], "Задній (X вгору)")}</span></div>
      <div class="form"><span id="f_D">${inp("D", "Діаметр D", "40", "мм")}</span><span id="f_s">${inp("s", "Катет фаски", "1.5", "мм")}</span>
        <span id="f_by">${sel("by", "Катет задано", ["по осі Z", "по X (радіус)"], "по осі Z")}</span>
        <span id="f_ang">${inp("ang", "Кут фаски до осі", "45", "°")}</span><span id="f_z0">${inp("z0", "Z торця", "0", "мм")}</span></div>
      <button class="btn" id="go">Розрахувати</button><div id="out"></div>`;
    const layout = () => {
      const m = val("mode"), ch = m === modes[0], sh = m === modes[2];
      for (const id of ["f_by", "f_ang"]) $("#" + id).hidden = !ch;
      $("#f_turret").hidden = ch;
      $("#f_D label").textContent = (sh ? "Менший діаметр d" : "Діаметр D") + ", мм";
      $("#f_s label").textContent = ch ? "Катет фаски, мм" : "Радіус R, мм";
      $("#f_z0 label").textContent = (sh ? "Z уступа" : "Z торця") + ", мм";
      $("#out").innerHTML = "";
    };
    $("#mode").addEventListener("change", layout);
    layout();
    bind("go", () => run("out", () => {
      const m = val("mode"), rear = val("turret").startsWith("Задній");
      const D = num("D", "Діаметр"), s = num("s", "Розмір"), z0 = num("z0", "Z", false);
      const xz = ([x, z]) => `${x.toFixed(3)} / ${z.toFixed(3)}`;
      let rows, r;
      if (m === modes[0]) {
        r = C.chamferFace(D, s, num("ang", "Кут"), val("by").startsWith("по X"), z0);
        rows = [["Початок X / Z", xz(r.start)], ["Кінець X / Z", xz(r.end)], ["Катет по Z / по радіусу", `${r.legZ.toFixed(3)} / ${r.legR.toFixed(3)}`],
          ["Катет по X (на діаметр)", `${r.legD.toFixed(3)} мм`], ["Довжина фаски", `${r.length.toFixed(3)} мм`]];
      } else {
        r = m === modes[1] ? C.filletFace(D, s, z0, rear) : C.filletShoulder(D, s, z0, rear);
        rows = [["Початок дуги X / Z", xz(r.start)], ["Кінець дуги X / Z", xz(r.end)], ["Центр X(діам.) / Z", xz(r.center)],
          ["I (по радіусу) / K", `${r.I.toFixed(3)} / ${r.K.toFixed(3)}`], ["Напрямок дуги", r.cmd]];
      }
      return card(m, rows) + `<p class="small">Фрагмент програми (X — діаметр):</p><pre class="code">${esc(r.gcode.join("\n"))}</pre>
        <p class="muted small">Перевірте напрямок G02/G03 для вашої схеми верстата та використовуйте G41/G42 для компенсації радіуса вершини.</p>`;
    }));
  },
  thread() {
    const fams = ["Метрична (ISO, M)", "Дюймова UNC / UNF", "Конічна NPT", "Конічна R / Rc (трубна 55°)", "Трубна циліндрична G"];
    app.innerHTML = `<div class="form">${sel("fam", "Тип різьби", fams, fams[0])}</div><div id="tf"></div>`;
    const f3 = (x) => x.toFixed(3), f4 = (x) => x.toFixed(4), pair = (a, d = 3) => `${a[0].toFixed(d)} / ${a[1].toFixed(d)} мм`;
    const um = (x) => `${x > 0 ? "+" : ""}${x} мкм`;
    const kinds = ["Зовнішня (болт, вал)", "Внутрішня (гайка, отвір)"];
    const note = (t) => `<p class="muted small">${t}</p>`;
    const host = () => $("#tf");

    const metric = () => {
      const sizes = T.METRIC.map((m) => m[0]);
      host().innerHTML = `
        <div class="form">${sel("msize", "Діаметр", sizes.map((d) => "M" + d), "M10")}${sel("mpitch", "Крок", [], "")}${sel("mkind", "Різьба", kinds, kinds[0])}</div>
        <div class="form">${sel("mfield", "Поле допуску", [], "")}${sel("mg2", "Квалітет середнього діаметра", [], "")}${sel("mgd", "Квалітет зовн. (d) / внутр. (D1)", [], "")}</div>
        <button class="btn" id="go">Показати</button><div id="out"></div>`;
      const row = () => T.METRIC.find((m) => "M" + m[0] === val("msize"));
      const pitchList = () => { const r = row(); return [[r[1], "крупний"], ...r[2].map((p) => [p, "дрібний"])]; };
      const fillPitch = () => { $("#mpitch").innerHTML = pitchList().map(([p, t]) => `<option value="${p}">${p} мм (${t})</option>`).join(""); fillKind(); };
      const fillKind = () => {
        const ext = val("mkind") === kinds[0], P = Number(val("mpitch"));
        $("#mfield").innerHTML = opts(ext ? T.M_EXT_FIELDS(P) : T.M_INT_FIELDS, ext ? "g" : "H");
        $("#mg2").innerHTML = opts((ext ? T.M_GRADES.d2ext : T.M_GRADES.D2int).map(String), "6");
        $("#mgd").innerHTML = opts((ext ? T.M_GRADES.dext : T.M_GRADES.D1int).map(String), "6");
      };
      $("#msize").addEventListener("change", fillPitch);
      $("#mpitch").addEventListener("change", fillKind);
      $("#mkind").addEventListener("change", fillKind);
      fillPitch();
      bind("go", () => run("out", () => {
        const d = row()[0], P = Number(val("mpitch")), ext = val("mkind") === kinds[0];
        const r = T.metric({ d, P, ext, field: val("mfield"), g2: Number(val("mg2")), gd: Number(val("mgd")) });
        const main = ext
          ? card(r.name + " — зовнішня", [["Великий діаметр d (max / min)", pair(r.major)], ["Середній діаметр d2 (max / min)", pair(r.pitch)],
            ["Верхнє відхилення es", um(r.dev)], ["Допуск d (Td)", `${r.Td} мкм`], ["Допуск d2 (Td2)", `${r.Td2} мкм`]])
          : card(r.name + " — внутрішня", [["Середній діаметр D2 (min / max)", pair(r.pitch)], ["Малий діаметр D1 (min / max)", pair(r.minor)],
            ["Великий діаметр D (min)", `${f3(r.majorMin)} мм`], ["Нижнє відхилення EI", um(r.dev)], ["Допуск D2 (TD2)", `${r.TD2} мкм`], ["Допуск D1 (TD1)", `${r.TD1} мкм`]]);
        return main + card("Профіль (номінальний)", [["Кут профілю", "60°"], ["Крок P", `${P} мм`], ["Висота H = 0,866·P", `${f3(r.H)} мм`],
          ["Глибина профілю h3 (болт)", `${f3(r.depth)} мм`], ["Середній діаметр d2", `${f3(r.d2)} мм`], ["Малий діаметр d1 = D1", `${f3(r.d1)} мм`],
          ["Діаметр під мітчик ≈ d − P", `${r.drill.toFixed(2)} мм`]], "")
          + note("Допуски обчислені за формулами ISO 965-1 (довжина згвинчування N) і округлені до ряду R40; можуть відрізнятися від таблиць стандарту на один крок ряду. Для відповідальних деталей звіряйте з ISO 965-1 / ДСТУ ISO 965-1. Рекомендовані класи: 6g (болт), 6H (гайка).");
      }));
    };

    const inch = () => {
      host().innerHTML = `
        <div class="form">${sel("userie", "Серія", ["UNC (крупна)", "UNF (дрібна)"], "UNC (крупна)")}${sel("usize", "Розмір", [], "")}${sel("ukind", "Різьба", kinds, kinds[0])}${sel("ucls", "Клас", [], "")}</div>
        <button class="btn" id="go">Показати</button><div id="out"></div>`;
      const list = () => (val("userie").startsWith("UNC") ? T.UNC : T.UNF);
      const fillSize = () => { $("#usize").innerHTML = list().map(([n, , tpi], i) => `<option value="${i}">${n}-${tpi}</option>`).join(""); $("#usize").value = val("userie").startsWith("UNC") ? "9" : "10"; };
      const fillCls = () => { $("#ucls").innerHTML = opts(val("ukind") === kinds[0] ? T.UN_CLASSES.ext : T.UN_CLASSES.int, val("ukind") === kinds[0] ? "2A" : "2B"); };
      $("#userie").addEventListener("change", fillSize); $("#ukind").addEventListener("change", fillCls);
      fillSize(); fillCls();
      bind("go", () => run("out", () => {
        const [lab, D, n] = list()[Number(val("usize"))], cls = val("ucls"), r = T.unThread(D, n, cls), mm = (x) => (x * T.MM).toFixed(3);
        const pr = (a) => `${f4(a[0])} / ${f4(a[1])} in  (${mm(a[0])} / ${mm(a[1])} мм)`;
        const rows = r.ext
          ? [["Великий діаметр (max / min)", pr(r.major)], ["Середній діаметр (max / min)", pr(r.pitch)], ["Допуск середнього діаметра", `${f4(r.T2)} in`], ["Допуск (зазор) allowance", `${f4(r.allow)} in`]]
          : [["Середній діаметр (min / max)", pr(r.pitch)], ["Малий діаметр D1 (min, номін.)", `${f4(r.D1)} in (${mm(r.D1)} мм)`], ["Допуск середнього діаметра", `${f4(r.T2)} in`]];
        return card(`${lab}-${n} ${val("userie").slice(0, 3)}-${cls}`, rows)
          + card("Профіль (номінальний)", [["Великий діаметр", `${f4(D)} in (${mm(D)} мм)`], ["Ниток на дюйм", `${n}`], ["Крок P", `${(T.MM / n).toFixed(3)} мм`],
            ["Кут профілю", "60°"], ["Свердло під мітчик (≈75 %)", `${r.drill.toFixed(2)} мм`]], "")
          + note("Розрахунок за формулами ASME B1.1 (довжина згвинчування = D). Класи: 1 — вільна посадка, 2 — загальна, 3 — точна; A — зовнішня, B — внутрішня. Номери #0–#12 — діаметри за таблицею стандарту.");
      }));
    };

    const npt = () => {
      host().innerHTML = `<div class="form">${sel("nsize", "Розмір", T.NPT.map((x) => x[0] + "″"), "1/2″")}</div><button class="btn" id="go">Показати</button><div id="out"></div>`;
      bind("go", () => run("out", () => {
        const [lab, n, OD, E0, L1, L2, drill] = T.NPT.find((x) => x[0] + "″" === val("nsize")), mm = (x) => (x * T.MM).toFixed(2);
        const E1 = E0 + 0.0625 * L1, E2 = E0 + 0.0625 * L2;
        return card(`${lab}″ NPT — зовнішня й внутрішня`, [["Ниток на дюйм", `${n}`], ["Крок P", `${(T.MM / n).toFixed(3)} мм`], ["Зовн. діаметр труби OD", `${f3(OD)} in (${mm(OD)} мм)`],
          ["Середній діаметр E0 (малий торець)", `${f4(E0)} in (${mm(E0)} мм)`], ["Довжина L1 (затяжка від руки)", `${f3(L1)} in (${mm(L1)} мм)`],
          ["Середній діаметр E1 (площина L1)", `${f4(E1)} in (${mm(E1)} мм)`], ["Довжина L2 (повна різьба)", `${f4(L2)} in (${mm(L2)} мм)`],
          ["Середній діаметр E2 (кінець різьби)", `${f4(E2)} in (${mm(E2)} мм)`], ["Свердло під конічну розгортку", drill]])
          + card("Загальне", [["Конусність", "1:16 по діаметру (кут 1°47′)"], ["Кут профілю", "60°"], ["Висота профілю", `${(0.8 * T.MM / n).toFixed(3)} мм (0,8·P)`]], "")
          + note("ANSI/ASME B1.20.1. E1 = E0 + 0,0625·L1, E2 = E0 + 0,0625·L2. NPTF (сухе ущільнення) має ті ж розміри, але жорсткіші допуски вершин і впадин. Контроль — калібрами-кільцем і пробкою.");
      }));
    };

    const bsp = (cyl) => {
      host().innerHTML = `<div class="form">${sel("bsize", "Розмір", T.BSP.filter((x) => !cyl || x[0] !== "1/16").map((x) => x[0] + "″"), "1/2″")}${cyl ? sel("bclass", "Клас зовнішньої", ["A", "B"], "A") : ""}</div><button class="btn" id="go">Показати</button><div id="out"></div>`;
      bind("go", () => run("out", () => {
        const [lab, n, d, d2, d1, L] = T.BSP.find((x) => x[0] + "″" === val("bsize")), P = T.MM / n, h = 0.640327 * P;
        const basic = [["Ниток на дюйм", `${n}`], ["Крок P", `${P.toFixed(3)} мм`], ["Висота профілю h = 0,6403·P", `${h.toFixed(3)} мм`], ["Кут профілю", "55°"]];
        if (!cyl) {
          return card(`${lab}″ — R (зовнішня) / Rc (внутрішня)`, [["Великий діаметр d (базова площина)", `${f3(d)} мм`], ["Середній діаметр d2", `${f3(d2)} мм`], ["Малий діаметр d1", `${f3(d1)} мм`],
            ["Базова відстань від торця", `${L} мм`], ...basic, ["Конусність", "1:16 по діаметру"]])
            + note("ISO 7-1 (ГОСТ 6211). Розміри дано в базовій площині. R — зовнішня конічна, Rc — внутрішня конічна, Rp — внутрішня циліндрична (з'єднується з R). Допуск положення базової площини дивіться в ISO 7-1.");
        }
        const [tA, tMaj, tMin] = T.G_TOL[n], B = val("bclass") === "B", t2 = B ? 2 * tA : tA;
        const mm3 = (x) => x.toFixed(3);
        return card(`G ${lab} — зовнішня, клас ${val("bclass")}`, [["Великий діаметр d (max / min)", `${mm3(d)} / ${mm3(d - tMaj / 1000)} мм`], ["Середній діаметр d2 (max / min)", `${mm3(d2)} / ${mm3(d2 - t2 / 1000)} мм`], ["Допуск d2", `${t2} мкм`]])
          + card(`G ${lab} — внутрішня (один клас)`, [["Середній діаметр D2 (min / max)", `${mm3(d2)} / ${mm3(d2 + tA / 1000)} мм`], ["Малий діаметр D1 (min / max)", `${mm3(d1)} / ${mm3(d1 + tMin / 1000)} мм`], ["Допуск D2", `${tA} мкм`]], "")
          + card("Профіль (номінальний)", [...basic, ["Великий діаметр d", `${f3(d)} мм`], ["Малий діаметр d1", `${f3(d1)} мм`]], "")
          + note("ISO 228-1 (ГОСТ 6357): різьба без ущільнення по профілю, клас A — точніший, B — грубіший (допуск d2 удвічі більший). Значення допусків з довідника; для відповідальних випадків звіряйте зі стандартом.");
      }));
    };

    const draw = () => { const i = fams.indexOf(val("fam")); [metric, inch, npt, () => bsp(false), () => bsp(true)][i](); };
    $("#fam").addEventListener("change", draw);
    draw();
  },
  gcode() {
    const ctls = Object.keys(GC.CONTROLS), types = ["Токарна обробка", "Фрезерна обробка"];
    app.innerHTML = `
      <div class="form">${sel("gc_type", "Вид обробки", types, types[0])}${sel("gc_ctl", "Стійка (система ЧПК)", ctls, ctls[0])}</div>
      <div class="form" id="gc_lathe">${sel("gc_diam", "Програмування X", ["Діаметр (X = Ø)", "Радіус (X = R)"], "Діаметр (X = Ø)")}${sel("gc_turret", "Револьвер", ["Задній (X вгору)", "Передній (X вниз)"], "Задній (X вгору)")}</div>
      <div class="form">${sel("gc_op", "Операція", [], "")}</div>
      <h3>Параметри операції</h3><div class="form" id="gc_fields"></div>
      <h3>Режими та налаштування</h3><div class="form" id="gc_set"></div>
      <button class="btn" id="go">Згенерувати код</button><div id="out"></div>`;
    const isLathe = () => val("gc_type") === types[0];
    const ops = () => (isLathe() ? GC.TURN_OPS : GC.MILL_OPS);
    const fillOps = () => {
      $("#gc_lathe").hidden = !isLathe();
      $("#gc_op").innerHTML = Object.entries(ops()).map(([k, o]) => `<option value="${k}">${esc(o.title)}</option>`).join("");
      fillFields(); fillSet();
    };
    const fillFields = () => { $("#gc_fields").innerHTML = ops()[val("gc_op")].fields.map(([id, label, v, unit]) => inp("g_" + id, label, v, unit)).join(""); $("#out").innerHTML = ""; };
    const fillSet = () => {
      const c = GC.CONTROLS[val("gc_ctl")], num2 = sel("gc_nums", "Нумерація кадрів (N)", ["Ні", "Так"], "Ні");
      $("#gc_set").innerHTML = isLathe()
        ? sel("gc_spin", "Шпиндель", ["G96 — постійна швидкість різання", "G97 — постійні оберти"], "G96 — постійна швидкість різання")
          + inp("gc_vc", "Швидкість різання vc (G96)", 150, "м/хв") + inp("gc_n", "Оберти n (G97)", 800, "об/хв") + inp("gc_limit", "Ліміт обертів (G96)", 3000, "об/хв")
          + inp("gc_tool", "Номер інструмента (T)", 1) + sel("gc_cool", "Охолодження", ["Так", "Ні"], "Так") + inp("gc_clr", "Відступ від заготовки по X (радіус)", 2, "мм") + inp("gc_zcl", "Відступ від торця по Z", 2, "мм") + num2
        : inp("gc_n", "Оберти шпинделя S", 3000, "об/хв") + inp("gc_tool", "Номер інструмента (T)", 1) + sel("gc_cool", "Охолодження", ["Так", "Ні"], "Так")
          + sel("gc_dir", "Напрямок фрезерування", ["Попутне (climb)", "Зустрічне (conventional)"], "Попутне (climb)") + inp("gc_safe", "Безпечна висота Z", 50, "мм") + inp("gc_ret", "Площина відведення Z", 2, "мм")
          + (c.canned ? sel("gc_canned", "Цикли свердління G81/G83", ["Так", "Ні (розгорнути рухами)"], "Так") : "") + num2;
    };
    $("#gc_type").addEventListener("change", fillOps); $("#gc_op").addEventListener("change", fillFields); $("#gc_ctl").addEventListener("change", fillSet);
    fillOps();

    const readSettings = () => {
      const c = { ctl: val("gc_ctl"), numbers: val("gc_nums") === "Так", cool: val("gc_cool") === "Так", tool: num("gc_tool", "Номер інструмента") };
      if (isLathe()) return { ...c, diam: val("gc_diam").startsWith("Діаметр"), rear: val("gc_turret").startsWith("Задній"), css: val("gc_spin").startsWith("G96"),
        vc: num("gc_vc", "vc"), n: num("gc_n", "n"), limit: num("gc_limit", "Ліміт обертів"), clr: num("gc_clr", "Відступ по X", false), zcl: num("gc_zcl", "Відступ по Z", false) };
      return { ...c, n: num("gc_n", "Оберти"), climb: val("gc_dir").startsWith("Попутне"), safe: num("gc_safe", "Безпечна висота", false), retract: num("gc_ret", "Площина відведення", false),
        canned: $("#gc_canned") ? val("gc_canned") === "Так" : false };
    };
    bind("go", () => run("out", () => {
      const op = ops()[val("gc_op")], p = {};
      for (const [id, label, , , neg] of op.fields) p[id] = num("g_" + id, label, !neg);
      const st = readSettings(), res = op.run(p, st), text = res.lines.join("\n");
      window.__gc = text;
      const warns = res.warn.map((w) => `<div class="error">${esc(w)}</div>`).join("");
      return warns + `<div class="card"><h3>${esc(op.title)} — ${esc(GC.CONTROLS[st.ctl].name)}</h3>
          <div class="pvbox">${GC.previewSvg(res, st)}</div>
          <p class="muted small">Суцільна лінія — робочі ходи, пунктир — швидкі переміщення. ${res.lathe ? "Ескіз показує верхню половину заготовки в координатах Z–X." : "Вигляд зверху в координатах X–Y."}</p></div>
        <p class="small">Керуюча програма:</p><pre class="code" id="gc_code">${esc(text)}</pre>
        <div class="form"><button class="btn btn-mini" id="gc_copy">Копіювати код</button><button class="btn btn-mini" id="gc_dl">Завантажити .nc</button></div>
        <p class="muted small">Програма — заготовка для перевірки, а не готовий до запуску файл. Перевірте нулі (G54), корекції, довжину інструмента, напрямок G02/G03 і кадри входу/виходу для своєї схеми верстата, спершу виконайте її у холостому ході. Стійки описано в <code>js/gcode.js</code>, їх можна змінювати.</p>`;
    }));
    $("#out").addEventListener("click", (e) => {
      if (e.target.id === "gc_copy") {
        const t = window.__gc || "";
        (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => { e.target.textContent = "Скопійовано"; }, () => { const r = document.createRange(); r.selectNodeContents($("#gc_code")); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); e.target.textContent = "Виділено — натисніть Ctrl+C"; });
      } else if (e.target.id === "gc_dl") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([window.__gc || ""], { type: "text/plain" })); a.download = "program.nc"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 500);
      }
    });
  },
  rough() {
    const kinds = [["Ra, мкм", "Ra"], ["Rz, мкм", "Rz"], ["Клас ∇ (ГОСТ 2789, 1–14)", "cls"], ["Клас ISO N (1–12)", "n"]];
    const f2 = (x) => String(+x.toPrecision(3));
    const chips = [0.4, 0.8, 1.6, 3.2, 6.3, 12.5];
    app.innerHTML = `
      <h3>Перетворення шорсткості</h3>
      <div class="form">${sel("rk", "Відомо", kinds.map((k) => k[0]), kinds[0][0])}${inp("rv", "Значення", "1.6")}</div>
      <div class="chips">${chips.map((v) => `<button type="button" class="chip" data-v="${v}">Ra ${v}</button>`).join("")}</div>
      <div id="rout"></div>

      <h3>Шорсткість за допуском розміру</h3>
      <p class="muted small">Загальне правило: Ra не більше ≈ 0,05 від допуску розміру. Для точних посадок беруть удвічі менше, для вільніших у два рази більше.</p>
      <div class="form">${inp("td", "Номінальний розмір", "30", "мм")}${sel("tg", "Квалітет IT", C.GRADES, "7")}</div>
      <div id="tout"></div>

      <h3>Подача для потрібної Ra при точінні</h3>
      <p class="muted small">Теоретична шорсткість від подачі й радіуса вершини пластини: Ra = f² / (32·r), Rz = f² / (8·r). Реальна Ra зазвичай вища через вібрації, знос і властивості матеріалу, тому беріть подачу з запасом.</p>
      <div class="form">${inp("tf", "Подача f", "0.2", "мм/об")}${inp("tr", "Радіус вершини r", "0.8", "мм")}${inp("tra", "Потрібна Ra", "1.6", "мкм")}</div>
      <div id="fout"></div>

      <details class="card"><summary>Способи обробки: яку Ra можна отримати</summary><div class="tscroll" style="max-height:none"><table class="gtab"><thead><tr><th>Обробка</th><th>Ra, мкм</th></tr></thead><tbody>${
        RG.PROCESSES.map(([n, a, b]) => `<tr><td>${n}</td><td>${f2(a)}–${f2(b)}</td></tr>`).join("")}</tbody></table></div></details>
      <details class="card"><summary>Яка шорсткість потрібна елементам деталі</summary><div class="tscroll" style="max-height:none"><table class="gtab"><thead><tr><th>Елемент</th><th>Ra, мкм</th><th>Примітка</th></tr></thead><tbody>${
        RG.FEATURES.map(([n, r, t]) => `<tr><td>${n}</td><td>${r}</td><td>${t}</td></tr>`).join("")}</tbody></table></div></details>
      <details class="card"><summary>Класи шорсткості: ∇ за ГОСТ 2789 та ISO N</summary><div class="tscroll" style="max-height:none"><table class="gtab"><thead><tr><th>Клас ∇</th><th>Нормована величина, мкм</th></tr></thead><tbody>${
        RG.GOST_CLASSES.map(([c, t]) => `<tr><td>∇${c}</td><td>${t}</td></tr>`).join("")}</tbody></table>
        <table class="gtab" style="margin-top:14px"><thead><tr><th>Клас ISO N</th><th>Ra, мкм</th></tr></thead><tbody>${RG.ISO_N.map(([n, r]) => `<tr><td>N${n}</td><td>${r}</td></tr>`).join("")}</tbody></table></div></details>
      <div class="card"><h3>Як читати позначення шорсткості на кресленні</h3><dl class="defs">
        <dt>Знак √ (галочка)</dt><dd>Основний знак. Якщо біля нього стоїть значення, наприклад Ra 1,6, то це найбільше допустиме середнє арифметичне відхилення профілю.</dd>
        <dt>Знак з полицею</dt><dd>Поверхню потрібно обробити зі зніманням матеріалу (точінням, фрезеруванням, шліфуванням тощо) до вказаної шорсткості.</dd>
        <dt>Знак з колом</dt><dd>Поверхню залишають без зняття матеріалу: як у прокаті, поковці чи відливці. Шорсткість при цьому не перевіряють.</dd>
        <dt>Знак у кутку креслення</dt><dd>«Решта поверхонь»: значення діє для всіх поверхонь, де шорсткість не вказана окремо.</dd>
        <dt>Ra і Rz</dt><dd><b>Ra</b> — середнє арифметичне відхилення профілю, найуживаніший показник. <b>Rz</b> — висота нерівностей за десятьма точками (за ISO 4287 — найбільша висота профілю); чутливіша до окремих подряпин. Для переходу беруть Rz ≈ 4·Ra, але це орієнтовно.</dd>
        <dt>Класи ∇</dt><dd>Старі класи за ГОСТ 2789-73 і шкала ISO N нині замінені прямим записом Ra/Rz, але на старих кресленнях трапляються часто.</dd></dl></div>
      <p class="muted small">Усі значення довідкові й орієнтовні: співвідношення Ra та Rz залежить від виду обробки. Вимоги до відповідальних поверхонь беріть з креслення й чинних стандартів (ISO 4287, ISO 4288, ISO 1302, ГОСТ 2789).</p>`;
    const showErr = (id, e) => { $("#" + id).innerHTML = `<div class="error">${esc(e.message)}</div>`; };
    const calcR = () => {
      try {
        const kind = kinds.find((k) => k[0] === val("rk"))[1], v = num("rv", "Значення"), ra = RG.toRa(kind, v), r = RG.fromRa(ra);
        const procs = RG.PROCESSES.filter(([, a, b]) => ra >= a - 1e-9 && ra <= b + 1e-9).map((x) => x[0]);
        $("#rout").innerHTML = `<div class="htiles"><div class="htile"><span>Ra, мкм</span><b>${f2(r.Ra)}</b></div><div class="htile"><span>Rz ≈, мкм</span><b>${f2(r.Rz)}</b></div>
          <div class="htile"><span>Клас ∇ (ГОСТ 2789)</span><b>∇${r.cls}</b></div><div class="htile"><span>Клас ISO N</span><b>${r.n ? "N" + r.n : "—"}</b></div></div>`
          + `<div class="card"><h3>Чим можна отримати Ra ${f2(ra)}</h3>${procs.length ? `<p>${procs.join("; ")}.</p>` : "<p>У таблиці способів такої шорсткості немає.</p>"}</div>`
          + (kind === "cls" ? `<p class="muted small">Для класу ∇${Math.round(v)} показано верхню межу шорсткості.</p>` : "");
      } catch (e) { showErr("rout", e); }
    };
    const calcT = () => {
      try {
        const d = num("td", "Номінальний розмір"), T = C.getIT(d, val("tg"), db);
        if (!(T > 0)) throw new Error("Для цього розміру й квалітету допуск не визначено");
        const n = RG.stdBelow(0.05 * T), fine = RG.stdBelow(0.025 * T), coarse = RG.stdBelow(0.1 * T);
        $("#tout").innerHTML = card(`Ø${g(d)} IT${val("tg")}: допуск ${g(T, 1)} мкм`, [["Рекомендована Ra (≈ 0,05·IT)", `не більше ${f2(n)} мкм`], ["Для підвищеної точності", `не більше ${f2(fine)} мкм`], ["Для менш відповідальних поверхонь", `не більше ${f2(coarse)} мкм`]]);
      } catch (e) { showErr("tout", e); }
    };
    const calcF = () => {
      try {
        const f = num("tf", "Подача"), r = num("tr", "Радіус вершини"), ra = num("tra", "Потрібна Ra");
        $("#fout").innerHTML = card("Результат", [["Теоретична Ra при заданій подачі", `${f2(RG.turnRa(f, r))} мкм`], ["Теоретична Rz при заданій подачі", `${f2(RG.turnRz(f, r))} мкм`],
          [`Найбільша подача для Ra ${f2(ra)} мкм`, `${f2(RG.feedForRa(ra, r))} мм/об`]]);
      } catch (e) { showErr("fout", e); }
    };
    $("#rk").addEventListener("change", calcR); $("#rv").addEventListener("input", calcR);
    app.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => { $("#rk").value = kinds[0][0]; $("#rv").value = b.dataset.v; calcR(); }));
    $("#td").addEventListener("input", calcT); $("#tg").addEventListener("change", calcT);
    ["tf", "tr", "tra"].forEach((id) => $("#" + id).addEventListener("input", calcF));
    calcR(); calcT(); calcF();
  },
};

// ---------- головна сторінка ----------
const STEPS = [
  ["Оберіть калькулятор", "Допуски, посадки, IT, режими різання, твердість, фаски, різьби або генератор G-коду.", "grid"],
  ["Введіть параметри", "Вкажіть розмір, поле допуску й квалітет, режими обробки або розмір різьби: усі потрібні списки вже в калькуляторі.", "sliders"],
  ["Отримайте результат", "Відхилення, зазори й натяги, обороти, час і фрагмент програми для верстата.", "check"],
];
const STEP_ICONS = {
  grid: '<rect x="55" y="60" width="13" height="13" rx="2"/><rect x="72" y="60" width="13" height="13" rx="2"/><rect x="55" y="77" width="13" height="13" rx="2"/><rect x="72" y="77" width="13" height="13" rx="2"/>',
  sliders: '<path d="M54 64h32M54 75h32M54 86h32"/><circle cx="62" cy="64" r="3.2"/><circle cx="77" cy="75" r="3.2"/><circle cx="66" cy="86" r="3.2"/>',
  check: '<circle cx="70" cy="75" r="16"/><path d="M62.5 75.5L68 81l10-12"/>',
};
const stepSvg = (icon, first, last) => `<div class="s-col">
  <i class="cl${first ? " off" : ""}"></i>
  <svg class="s-ico" viewBox="0 0 140 140" aria-hidden="true">
    <circle class="s-dash" cx="70" cy="70" r="64"/><circle class="s-ring" cx="70" cy="70" r="52"/>
    <circle class="s-dot" cx="70" cy="6" r="2.6"/><circle class="s-dot" cx="70" cy="134" r="2.6"/><circle class="s-dot" cx="6" cy="70" r="2.6"/><circle class="s-dot" cx="134" cy="70" r="2.6"/>
    <g class="s-icon" transform="translate(0 -5)">${STEP_ICONS[icon]}</g></svg>
  <i class="cl${last ? " off" : ""}"></i></div>`;

// Кнопки-«пілюлі» під заголовком на головній: [калькулятор, підпис]
const HERO_TAGS = [["tol", "Допуски"], ["it", "Допуски IT"], ["fit", "Посадки"], ["cut", "Режими різання"], ["hard", "Твердість"], ["cnc", "Фаски ЧПК"], ["thread", "Різьби"], ["gcode", "G-код"], ["rough", "Шорсткість"]];
const two = (i) => String(i + 1).padStart(2, "0");

function buildRuler() {
  const r = $("#ruler");
  if (!r) return;
  const step = 240, n = Math.ceil(innerWidth / step) + 1;
  r.innerHTML = Array.from({ length: n }, (_, k) => k ? `<span style="left:${k * step}px">${k * 50}</span>` : "").join("");
}

function home() {
  document.body.dataset.page = "home";
  backBtn.hidden = true;
  app = mainEl;
  const n = db.counts();
  const stats = [[CALCS.length, "калькуляторів"], [n.dev, "значень відхилень"], [n.it, "значень допусків IT"], [n.mat, "матеріалів різання"]];
  mainEl.innerHTML = `
    <section class="hero">
      <div class="hero-bg"></div>
      <div class="wrap hero-in">
        <div>
          <h1 class="hero-title">Точні <span class="dim">розрахунки допусків і режимів</span> для металообробки</h1>
          <div class="tags">${HERO_TAGS.map(([k, t]) => `<a href="#${k}">${t}</a>`).join("")}</div>
          <p class="hero-sub">для технологів, конструкторів і верстатників</p>
        </div>
        <ol class="steps brk" id="how">
          ${STEPS.map(([t, d, ic], i) => `<li class="step">${stepSvg(ic, i === 0, i === STEPS.length - 1)}
            <div><div class="sn">${two(i)}</div><h3 class="s-title">${t}</h3><p class="s-text">${d}</p></div></li>`).join("")}
        </ol>
      </div>
      <div class="ruler" id="ruler"></div>
    </section>

    <section class="stats">${stats.map(([v, l]) => `<div class="stat"><span class="stat-num">${v}</span><div class="stat-line"></div><span class="stat-label">${l}</span></div>`).join("")}</section>

    <section class="sec-light" id="calcs"><div class="wrap">
      <p class="eyebrow">Калькулятори</p>
      <h2 class="h2">Усі розрахунки механообробки — <em>в&nbsp;одному місці</em></h2>
      <div class="rows">${CALCS.map(([k, t, d, tags], i) => `
        <button class="crow" data-k="${k}"><span class="cn">${two(i)}</span>
          <span><span class="ct">${t}</span><span class="ctags">${tags.map((x) => `<span class="tag">${x}</span>`).join("")}</span></span>
          <span class="cd">${d}<span class="go">Відкрити →</span></span></button>`).join("")}</div>
    </div></section>

    <section class="sec-dark" id="data"><div class="wrap data-in">
      <div><p class="eyebrow on-d">Дані</p><h2 class="h2">Значення — <em>зі стандартів</em></h2></div>
      <div><p class="lead">Допуски IT та граничні відхилення отворів і валів взяті зі стандарту ISO 286. Допуски й розміри різьб — за ISO 965-1, ISO 7-1, ISO 228-1, ASME B1.1 і ANSI B1.20.1. Для відповідальних деталей звіряйте результат із чинним стандартом.</p></div>
    </div></section>`;
  mainEl.querySelectorAll(".crow").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.k; }));
  buildRuler();
}

// ---------- сторінка калькулятора ----------
function calcPage(key) {
  const i = CALCS.findIndex((x) => x[0] === key), [, title, desc] = CALCS[i];
  document.body.dataset.page = "calc";
  backBtn.hidden = false;
  mainEl.innerHTML = `
    <section class="band"><div class="hero-bg"></div><div class="wrap">
      <p class="eyebrow on-d">Калькулятор ${two(i)}</p><h1 class="band-title">${title}</h1><p class="band-sub">${desc}</p>
    </div></section>
    <section class="calc-sec"><div class="calc-wrap" id="calcHost"></div></section>`;
  app = $("#calcHost");
  try { screens[key](); } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="error">Не вдалося відкрити калькулятор: ${esc(e.message)}. Найімовірніше, на GitHub завантажено не всі файли з архіву (перевірте папку js: core.js, data.js, threads.js, materials.js, gcode.js, hardness.js) або браузер тримає старі. Оновіть сторінку через Ctrl+F5.</div>`;
  }
  document.title = `${title} — ${APP_NAME}`;
}

function route() {
  const key = location.hash.slice(1);
  if (CALCS.some((x) => x[0] === key)) calcPage(key);
  else { home(); document.title = `${APP_NAME} — калькулятори для механообробки`; }
  window.scrollTo(0, 0);
  updateChrome();
}

// ---------- шапка: світла/темна капсула та підсвітка розділу ----------
function updateChrome() {
  const darkTop = document.querySelector(".hero, .band");
  pill.classList.toggle("on-dark", !!darkTop && darkTop.getBoundingClientRect().bottom > 76);
  let cur = "";
  if (document.body.dataset.page === "home" && scrollY > 120) {
    for (const id of ["how", "calcs", "data"]) {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top < innerHeight * 0.4) cur = id;
    }
  }
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.anchor === cur));
}
window.addEventListener("scroll", updateChrome, { passive: true });
window.addEventListener("resize", () => { updateChrome(); buildRuler(); });

// прокрутка до розділу; з іншої сторінки спершу повертаємось на головну
function goAnchor(id) {
  const scroll = () => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: id === "how" ? "center" : "start" });
  };
  if (document.body.dataset.page !== "home") { location.hash = ""; setTimeout(scroll, 80); } else scroll();
}
document.querySelectorAll("[data-anchor]").forEach((a) =>
  a.addEventListener("click", (e) => { e.preventDefault(); goAnchor(a.dataset.anchor); }));
$(".brand").addEventListener("click", (e) => {
  if (document.body.dataset.page === "home") { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});
backBtn.addEventListener("click", () => { location.hash = ""; });
window.addEventListener("hashchange", route);

// ---------- тема ----------
const root = document.documentElement;
root.dataset.theme = "light";   // за замовчуванням світла (темні блоки лишаються темними)
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch { /* ігноруємо */ }
$("#theme").addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch { /* ігноруємо */ }
});

// ---------- запуск ----------
document.title = `${APP_NAME} — калькулятори для механообробки`;
(async () => {
  const notice = $("#notice");
  notice.addEventListener("click", () => { notice.hidden = true; });
  try {
    db = await loadDatabase(DATA_URL);
    if (db.errors.length) { notice.hidden = false; notice.textContent = "Помилки в data/tolfit_data.xlsx: " + db.errors.slice(0, 3).join("; ") + " (натисніть, щоб закрити)"; }
  } catch (e) {
    db = emptyDatabase();
    notice.hidden = false; notice.textContent = e.message + ". Калькулятори працюють без таблиць із Excel.";
  }
  addDefaultMaterials(db);   // вбудовані матеріали доповнюють ті, що в Excel
  route();
})();
