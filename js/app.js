// Інтерфейс: головний екран із плитками → калькулятор.
import * as C from "./core.js";
import { loadDatabase, emptyDatabase } from "./data.js";

// ===================== НАЛАШТУВАННЯ (змінюйте тут) =====================
const APP_NAME = "ТолФіт-Технополіс";
const DATA_URL = "data/tolfit_data.xlsx";
// Картки на головній: [ключ, назва, короткий опис]
const CALCS = [
  ["tol", "Допуск розміру", "Граничні відхилення отвору чи вала за полем допуску та квалітетом."],
  ["fit", "Посадки", "Зазори й натяги, тип посадки та граничні розміри отвору і вала."],
  ["it", "Допуски IT", "Стандартні допуски IT01–IT18 для будь-якого розміру до 3150 мм."],
  ["cut", "Режими різання", "Обороти, подача, основний час і потужність: точіння, фрезерування, свердління."],
  ["hard", "Твердість HV · HRC · HB", "Перетворення між шкалами твердості та таблиця відповідності."],
  ["cnc", "Фаски та радіуси ЧПК", "Координати, I/K та фрагмент програми G01/G02/G03 для токарки."],
];
// ========================================================================

const $ = (s) => document.querySelector(s);
const app = $("#app"), titleEl = $("#title"), backBtn = $("#back");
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
    const rows = db.hardnessRows();
    const table = rows.length
      ? `<div class="card"><table><thead><tr><th>HRC</th><th>HV</th><th>HB</th></tr></thead><tbody>${
        [...rows].reverse().map(([a, b, c]) => `<tr><td>${a == null ? "—" : g(a)}</td><td>${b == null ? "—" : g(b)}</td><td>${c == null ? "—" : g(c)}</td></tr>`).join("")
      }</tbody></table></div>`
      : `<p class="muted">Таблиця порожня: заповніть лист «hardness» у data/tolfit_data.xlsx</p>`;
    app.innerHTML = `
      <h3>Конвертер</h3>
      <div class="form">${sel("src", "З якої шкали", C.SCALES, "HRC")}${inp("v", "Значення", "45")}</div>
      <button class="btn" id="go">Перетворити</button><div id="out"></div>
      <h3>Таблиця</h3>${table}`;
    bind("go", () => run("out", () => {
      const v = num("v", "Значення"), src = val("src"), res = C.hardnessAll(rows, src, v);
      const f = (sc, x) => (x == null ? "—" : sc === "HRC" ? x.toFixed(1) : x.toFixed(0));
      return card(`${src} ${f(src, v)} ≈`, C.SCALES.filter((s) => s !== src).map((s) => [s, f(s, res[s])]))
        + `<p class="muted small">Наближено, інтерполяція за таблицею. Для відповідальних випадків звіряйте з ISO 18265 / ASTM E140.</p>`;
    }));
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
};

// ---------- навігація (адреса виду #tol, щоб працювала кнопка «Назад» браузера) ----------
function home() {
  document.body.dataset.page = "home";
  titleEl.textContent = APP_NAME; backBtn.hidden = true;
  const n = db.counts();
  const stats = [[CALCS.length, "калькуляторів"], [n.dev, "значень відхилень у таблицях"],
    [n.it, "значень допусків IT у таблицях"], [n.mat, "матеріалів для режимів різання"]];
  app.innerHTML = `
    <section class="hero">
      <p class="eyebrow">Допуски · Посадки · Режими різання</p>
      <h1 class="hero-title">Точні розрахунки для <em>механообробки</em></h1>
      <p class="hero-sub">Допуски й посадки, режими різання, твердість і фаски для токарки ЧПК. Усі таблиці беруться з вашого Excel-файлу.</p>
      <a class="btn cta" href="#calcs" id="cta">Обрати калькулятор</a>
      <ol class="steps">
        <li class="step"><b>01</b><span>Оберіть калькулятор</span></li>
        <li class="step"><b>02</b><span>Введіть параметри</span></li>
        <li class="step"><b>03</b><span>Отримайте результат</span></li>
      </ol>
    </section>
    <div class="stats">${stats.map(([v, l]) => `<div class="stat"><span class="stat-num">${v}</span><span class="stat-label">${l}</span></div>`).join("")}</div>
    <h2 class="section-title" id="calcs">Наші <em>калькулятори</em></h2>
    <div class="cards">${CALCS.map(([k, t, d], i) =>
      `<button class="dcard" data-k="${k}"><span class="num">${String(i + 1).padStart(2, "0")}</span><h3>${t}</h3><p>${d}</p><span class="go">Відкрити →</span></button>`).join("")}</div>`;
  app.querySelectorAll(".dcard").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.k; }));
  // «#calcs» - це не калькулятор, а якір на сторінці: прокручуємо вручну, не чіпаючи адресу
  $("#cta").addEventListener("click", (e) => { e.preventDefault(); $("#calcs").scrollIntoView({ behavior: "smooth" }); });
}

function route() {
  const key = location.hash.slice(1), c = CALCS.find((x) => x[0] === key);
  if (!c) { window.scrollTo(0, 0); return home(); }
  document.body.dataset.page = "calc";
  titleEl.textContent = c[1]; backBtn.hidden = false;
  screens[key]();
  window.scrollTo(0, 0);
}

backBtn.addEventListener("click", () => { location.hash = ""; });
window.addEventListener("hashchange", route);

// ---------- тема ----------
const root = document.documentElement;
root.dataset.theme = "dark";   // за замовчуванням темна тема
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch { /* ігноруємо */ }
$("#theme").addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch { /* ігноруємо */ }
});

// ---------- запуск ----------
document.title = `${APP_NAME} — калькулятори для механообробки`;
(async () => {
  const notice = $("#notice");
  try {
    db = await loadDatabase(DATA_URL);
    if (db.errors.length) { notice.hidden = false; notice.textContent = "Помилки в data/tolfit_data.xlsx: " + db.errors.slice(0, 3).join("; "); }
  } catch (e) {
    db = emptyDatabase();
    notice.hidden = false; notice.textContent = e.message + ". Калькулятори працюють без таблиць із Excel.";
  }
  route();
})();
