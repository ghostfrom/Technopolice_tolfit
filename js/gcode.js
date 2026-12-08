// Генератор керуючих програм (ISO G-код) для токарної та фрезерної обробки.
// Стійки описані в CONTROLS нижче: щоб додати свою, скопіюйте один із записів і змініть рядки.
import { chamferFace, filletFace, filletShoulder } from "./core.js";

const p2 = (n) => String(n).padStart(2, "0");
const RAD = Math.PI / 180;

// ---------- опис стійок ----------
const fanucLike = ({ name, prog, rev, latheTool, note }) => ({
  name, note, dot: true, com: (t) => `(${t})`,
  head: (title) => ["%", `${prog} (${title})`], tail: ["%"],
  latheInit: () => [`G21 G18 G40 ${rev}`], millInit: () => ["G21 G17 G40 G49 G80 G90 G94", "G54"],
  latheTool: latheTool || ((t) => `T${p2(t)}${p2(t)}`), millTool: (t) => [`T${t} M06`], lenComp: (t, z) => `G00 G43 H${t} Z${z}`, lenOff: "G49",
  limit: (s) => `G50 S${s}`, css: (v) => `G96 S${v} M03`, rpm: (n) => `G97 S${n} M03`, mill: (n) => `S${n} M03`,
  coolOn: "M08", coolOff: "M09", refLathe: ["G28 U0", "G28 W0"], refMill: ["G91 G28 Z0", "G91 G28 X0 Y0", "G90"], stop: ["M05", "M30"],
  canned: true,
});
export const CONTROLS = {
  "Fanuc": fanucLike({ name: "Fanuc", prog: "O1000", rev: "G99" }),
  "Mitsubishi (M70/M80)": fanucLike({ name: "Mitsubishi", prog: "O1000", rev: "G95" }),
  "Haas": fanucLike({ name: "Haas", prog: "O01000", rev: "G99" }),
  "Siemens (Sinumerik 828D/840D)": {
    name: "Siemens", dot: false, com: (t) => `; ${t}`,
    head: (title) => [`; ${title}`], tail: [],
    latheInit: (o) => ["G18 G90 G71 G95 G40", o.diam ? "DIAMON" : "DIAMOF"], millInit: () => ["G17 G90 G71 G40 G94", "G54"],
    latheTool: (t) => `T${t} D1`, millTool: (t) => [`T${t} D1`, "M6"], lenComp: null, lenOff: null,
    limit: (s) => `LIMS=${s}`, css: (v) => `G96 S${v} M3`, rpm: (n) => `G97 S${n} M3`, mill: (n) => `S${n} M3`,
    coolOn: "M8", coolOff: "M9", refLathe: ["G74 X1=0 Z1=0"], refMill: ["G74 Z1=0", "G74 X1=0 Y1=0"], stop: ["M5", "M30"],
    canned: false,
  },
};

// ---------- «програма»: збирає кадри й траєкторію для ескізу ----------
class Prog {
  constructor(ctl, o) {
    this.c = ctl; this.o = o; this.lines = []; this.segs = []; this.warn = []; this.f = null;
    this.pos = { x: null, y: null, z: null }; this.shapes = []; this.pts = [];
  }
  n(v) {
    let s = (+v).toFixed(3).replace(/\.?0+$/, "");
    if (s === "" || s === "-0") s = "0";
    if (this.c.dot && !s.includes(".")) s += ".";
    return s;
  }
  com(t) { this.lines.push(this.c.com(t)); }
  raw(s) { this.lines.push(s); }
  // координати для ескізу: токарна (Z, X-діаметр), фрезерна (X, Y)
  plot() { return this.o.lathe ? [this.pos.z, this.pos.x] : [this.pos.x, this.pos.y]; }
  move(code, ax, f) {
    const before = this.plot().slice();
    const parts = [code], isArc = code === "G02" || code === "G03";
    for (const k of ["X", "Y", "Z"]) {
      const v = ax[k]; if (v == null) continue;
      const cur = this.pos[k.toLowerCase()];
      if (!isArc && cur != null && Math.abs(cur - v) < 1e-9) continue;          // вісь не змінилась
      parts.push(k + this.n(k === "X" && this.o.lathe && !this.o.diam ? v / 2 : v));
      this.pos[k.toLowerCase()] = v;
    }
    if (parts.length === 1 && !isArc) return before;                          // нічого не рухається
    for (const k of ["I", "J", "K"]) if (ax[k] != null) parts.push(k + this.n(ax[k]));
    if (f != null && f !== this.f && code !== "G00") { parts.push("F" + this.n(f)); this.f = f; }
    this.lines.push(parts.join(" "));
    return before;
  }
  rapid(x, z, y) {                       // токарна: rapid(X, Z); фрезерна: rapid(X, Y, Z) через rapidXYZ
    const b = this.move("G00", this.o.lathe ? { X: x, Z: z } : { X: x, Y: y, Z: z });
    this.seg(b, true);
  }
  feed(x, z, f, y) {
    const b = this.move("G01", this.o.lathe ? { X: x, Z: z } : { X: x, Y: y, Z: z }, f);
    this.seg(b, false);
  }
  seg(before, rapid) {
    const a = this.plot();
    if (before[0] == null || before[1] == null || a[0] == null || a[1] == null) return;
    if (Math.abs(a[0] - before[0]) < 1e-9 && Math.abs(a[1] - before[1]) < 1e-9) return;
    this.segs.push({ a: before, b: a.slice(), rapid });
  }
  // дуга: cmd = G02/G03; I,J,K — відносно початку дуги
  arc(cmd, ax, f) {
    const b = this.plot().slice();
    const start = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
    this.move(cmd, ax, f);
    const end = this.plot();
    // центр і вибірка точок для ескізу
    let c, p0 = b, p1 = end;
    if (this.o.lathe) c = [start.z + (ax.K ?? 0), start.x + (ax.I ?? 0) * 2];   // I — радіус, ескіз у діаметрах
    else c = [start.x + (ax.I ?? 0), start.y + (ax.J ?? 0)];
    const sy = this.o.lathe ? 0.5 : 1;                                          // для токарної X у діаметрах
    const ang = (p) => Math.atan2((p[1] - c[1]) * sy, p[0] - c[0]);
    const r = Math.hypot(p0[0] - c[0], (p0[1] - c[1]) * sy);
    const a0 = ang(p0); let d = ang(p1) - a0;
    const full = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6;
    if (this.o.lathe) { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; }   // коротка дуга
    else if (full) d = cmd === "G03" ? 2 * Math.PI : -2 * Math.PI;
    else { if (cmd === "G03") while (d <= 0) d += 2 * Math.PI; else while (d >= 0) d -= 2 * Math.PI; }
    let prev = p0;
    for (let i = 1; i <= 24; i++) {
      const a = a0 + (d * i) / 24, q = [c[0] + r * Math.cos(a), c[1] + (r * Math.sin(a)) / sy];
      this.segs.push({ a: prev, b: q, rapid: false }); prev = q;
    }
  }
}
// фрезерні допоміжні
const xyz = (P, x, y, z) => { const b = P.move("G00", { X: x, Y: y, Z: z }); P.seg(b, true); };
const fxyz = (P, x, y, z, f) => { const b = P.move("G01", { X: x, Y: y, Z: z }, f); P.seg(b, false); };

function check(cond, msg) { if (!cond) throw new Error(msg); }

// ---------- каркас токарної програми ----------
function lathe(s, title, body) {
  const c = CONTROLS[s.ctl], P = new Prog(c, { lathe: true, diam: s.diam });
  P.lines.push(...c.head(title));
  P.com(title.toUpperCase());
  P.lines.push(...c.latheInit({ diam: s.diam }));
  P.raw(c.latheTool(s.tool));
  if (s.css) { P.raw(c.limit(s.limit)); P.raw(c.css(s.vc)); } else P.raw(c.rpm(s.n));
  body(P);                                   // охолодження вмикає тіло перед першим різанням
  return finish(P, c, s, c.refLathe);
}
function finish(P, c, s, ref) {
  if (s.cool) P.raw(c.coolOff);
  if (c.lenOff && !P.o.lathe) P.raw(c.lenOff);
  P.lines.push(...ref); P.lines.push(...c.stop); P.lines.push(...c.tail);
  return { lines: s.numbers ? numbered(P.lines) : P.lines, segs: P.segs, shapes: P.shapes, warn: P.warn, lathe: P.o.lathe };
}
function numbered(lines) {                     // нумерація кадрів: N20, N30, ...; службові рядки без номера
  let n = 10;
  return lines.map((l) => (/^(%|O\d|;|\()/.test(l) ? l : `N${(n += 10)} ${l}`));
}
const cool = (P, s) => { if (s.cool) P.raw(P.c.coolOn); };

// ---------- токарні операції ----------
export const TURN_OPS = {
  face: {
    title: "Торцювання",
    fields: [["D", "Діаметр заготовки Ø", 50, "мм"], ["Dend", "Торцювати до діаметра Ø (0 — до центру)", 0, "мм", "neg"],
      ["Zs", "Z поверхні заготовки (з припуском)", 2, "мм", "neg"], ["Zf", "Z готового торця", 0, "мм", "neg"],
      ["ap", "Глибина різання за прохід ap", 1, "мм"], ["fin", "Припуск на чистовий прохід", 0.2, "мм", "neg"],
      ["fr", "Подача чорнова", 0.2, "мм/об"], ["ff", "Подача чистова", 0.1, "мм/об"]],
    run(p, s) {
      check(p.D > p.Dend && p.Dend >= 0, "Діаметр заготовки має бути більший за кінцевий діаметр");
      check(p.Zs > p.Zf, "Z заготовки має бути більше за Z готового торця");
      return lathe(s, "Facing", (P) => {
        const xc = p.D + 2 * s.clr;
        P.shapes.push({ kind: "stock", z0: p.Zf - 0.001, z1: p.Zs, d: p.D });
        const lv = []; let z = p.Zs;
        while (z - p.ap > p.Zf + p.fin + 1e-9) { z -= p.ap; lv.push([z, p.fr]); }
        if (p.fin > 1e-9 && z > p.Zf + p.fin + 1e-9) lv.push([p.Zf + p.fin, p.fr]);
        lv.push([p.Zf, p.ff]);
        P.rapid(xc, p.Zs + s.zcl); cool(P, s);
        for (const [zz, f] of lv) { P.rapid(xc, zz); P.feed(p.Dend, zz, f); P.rapid(null, zz + 0.5); P.rapid(xc, null); }
      });
    },
  },
  od: {
    title: "Проточка діаметра", fields: profileFields(false),
    run: (p, s) => lathe(s, "OD turning", (P) => turnProfile(P, s, p, false)),
  },
  bore: {
    title: "Розточка діаметра", fields: profileFields(true, true),
    run: (p, s) => lathe(s, "Boring", (P) => turnProfile(P, s, p, true)),
  },
  odcone: {
    title: "Проточка конуса", fields: profileFields(false, false, true),
    run: (p, s) => lathe(s, "OD taper", (P) => turnProfile(P, s, p, false)),
  },
  bcone: {
    title: "Розточка конуса", fields: profileFields(true, true, true),
    run: (p, s) => lathe(s, "Boring taper", (P) => turnProfile(P, s, p, true)),
  },
  gext: {
    title: "Зовнішня канавка",
    fields: grooveFields("Ø заготовки", "Ø дна канавки"),
    run: (p, s) => lathe(s, "OD groove", (P) => groove(P, s, p, false)),
  },
  gint: {
    title: "Внутрішня канавка",
    fields: grooveFields("Ø отвору", "Ø дна канавки", 30, 36),
    run: (p, s) => lathe(s, "ID groove", (P) => groove(P, s, p, true)),
  },
  gface: {
    title: "Торцева канавка",
    fields: [["Din", "Внутрішній діаметр канавки Ø", 20, "мм"], ["Dout", "Зовнішній діаметр канавки Ø", 30, "мм"], ["Wt", "Ширина різця (радіальна)", 3, "мм"],
      ["Z0", "Z поверхні торця", 0, "мм", "neg"], ["Zd", "Z дна канавки", -4, "мм", "neg"], ["pk", "Глибина за одне заглиблення (0 — за раз)", 1.5, "мм", "neg"], ["f", "Подача", 0.05, "мм/об"]],
    run: (p, s) => lathe(s, "Face groove", (P) => faceGroove(P, s, p)),
  },
  chamfer: {
    title: "Фаска на торці",
    fields: [["D", "Діаметр Ø", 40, "мм"], ["size", "Розмір фаски (катет)", 1.5, "мм"], ["ang", "Кут фаски до осі", 45, "°"], ["byX", "Катет заданий по X (радіальний)? 0 — по Z, 1 — по X", 0, "", "neg"],
      ["z0", "Z торця", 0, "мм", "neg"], ["f", "Подача", 0.1, "мм/об"]],
    run: (p, s) => lathe(s, "Chamfer", (P) => {
      const r = chamferFace(p.D, p.size, p.ang, p.byX >= 1, p.z0), xc = p.D + 2 * s.clr;
      P.shapes.push({ kind: "stock", z0: p.z0 - 10, z1: p.z0, d: p.D });
      P.rapid(xc, p.z0 + s.zcl); cool(P, s); P.rapid(r.start[0], p.z0 + s.zcl); P.feed(r.start[0], r.start[1], p.f); P.feed(r.end[0], r.end[1], p.f);
      P.rapid(xc, null); P.rapid(null, p.z0 + s.zcl);
    }),
  },
  fillet: {
    title: "Радіус на торці",
    fields: [["D", "Діаметр Ø", 40, "мм"], ["R", "Радіус R", 2, "мм"], ["z0", "Z торця", 0, "мм", "neg"], ["f", "Подача", 0.1, "мм/об"]],
    run: (p, s) => lathe(s, "Face radius", (P) => {
      const r = filletFace(p.D, p.R, p.z0, s.rear), xc = p.D + 2 * s.clr;
      P.shapes.push({ kind: "stock", z0: p.z0 - 10, z1: p.z0, d: p.D });
      P.rapid(xc, p.z0 + s.zcl); cool(P, s); P.rapid(r.start[0], p.z0 + s.zcl); P.feed(r.start[0], r.start[1], p.f);
      P.arc(r.cmd, { X: r.end[0], Z: r.end[1], I: r.I, K: r.K }, p.f);
      P.rapid(xc, null); P.rapid(null, p.z0 + s.zcl);
    }),
  },
  shoulder: {
    title: "Галтель у куті уступа",
    fields: [["d", "Менший діаметр d", 30, "мм"], ["R", "Радіус R", 2, "мм"], ["zs", "Z торця уступа", -20, "мм", "neg"], ["f", "Подача", 0.1, "мм/об"]],
    run: (p, s) => lathe(s, "Shoulder fillet", (P) => {
      const r = filletShoulder(p.d, p.R, p.zs, s.rear), xc = p.d + 2 * p.R + 2 * s.clr;
      P.shapes.push({ kind: "stock", z0: p.zs, z1: p.zs + 20, d: p.d }, { kind: "stock", z0: p.zs - 10, z1: p.zs, d: p.d + 20 });
      P.rapid(p.d, r.start[1] + s.zcl); cool(P, s); P.feed(r.start[0], r.start[1], p.f);
      P.arc(r.cmd, { X: r.end[0], Z: r.end[1], I: r.I, K: r.K }, p.f);
      P.rapid(xc, null); P.rapid(null, r.start[1] + s.zcl);
    }),
  },
};
function profileFields(int, _b, cone) {
  const d0 = int ? ["D0", "Діаметр отвору заготовки Ø", 20, "мм"] : ["D0", "Діаметр заготовки Ø", 50, "мм"];
  const xs = cone ? [["Xs", "Ø на початку (біля Z старту)", int ? 30 : 30, "мм"], ["Xe", "Ø в кінці (біля Z кінця)", int ? 40 : 40, "мм"]] : [["Xs", int ? "Кінцевий діаметр отвору Ø" : "Кінцевий діаметр Ø", int ? 30 : 30, "мм"]];
  return [d0, ...xs, ["Zs", "Z початку різання", 0, "мм", "neg"], ["Ze", "Z кінця різання", -30, "мм", "neg"],
    ["ap", "Глибина різання на сторону ap", 1.5, "мм"], ["fin", "Припуск на чистовий прохід (на сторону)", 0.2, "мм", "neg"],
    ["fr", "Подача чорнова", 0.25, "мм/об"], ["ff", "Подача чистова", 0.1, "мм/об"]];
}
function grooveFields(a, b, d0 = 40, db = 34) {
  return [["D0", a, d0, "мм"], ["Db", b, db, "мм"], ["Zr", "Z правого краю канавки", -10, "мм", "neg"], ["W", "Ширина канавки", 4, "мм"], ["Wt", "Ширина різця", 3, "мм"],
    ["refRight", "Опорна точка різця: 0 — лівий кут, 1 — правий кут", 0, "", "neg"], ["pk", "Глибина за одне заглиблення (0 — за раз)", 2, "мм", "neg"], ["f", "Подача", 0.05, "мм/об"]];
}

// циліндр/конус (зовнішній або внутрішній)
function turnProfile(P, s, p, int) {
  const Xs = p.Xs, Xe = p.Xe ?? p.Xs, sg = int ? -1 : 1;
  const Xmin = Math.min(Xs, Xe), Xmax = Math.max(Xs, Xe);
  check(p.Zs > p.Ze, "Z початку має бути більше за Z кінця (різання йде в бік патрона, у мінус)");
  if (!int) check(p.D0 > Xmin, "Діаметр заготовки має бути більший за кінцевий діаметр");
  else check(p.D0 < Xmax, "Діаметр отвору заготовки має бути менший за кінцевий діаметр");
  const fd = 2 * p.fin, oMax = int ? Xmax - p.D0 : p.D0 - Xmin;
  const passes = [];
  for (let o = oMax - 2 * p.ap; o > fd + 1e-9; o -= 2 * p.ap) passes.push([o, p.fr]);
  if (fd > 1e-9 && (passes.length ? passes[passes.length - 1][0] : oMax) > fd + 1e-9) passes.push([fd, p.fr]);
  passes.push([0, p.ff]);
  const cuts = (x) => sg * (p.D0 - x) > 1e-9;
  const xcl = int ? Math.max(p.D0 - 2 * s.clr, 0.5) : p.D0 + 2 * s.clr, zc = p.Zs + s.zcl;
  P.shapes.push({ kind: int ? "bore" : "stock", z0: p.Ze, z1: p.Zs, d: p.D0 });
  P.shapes.push({ kind: "final", pts: [[p.Zs, Xs], [p.Ze, Xe]] });
  let first = true;
  for (const [o, f] of passes) {
    let xa = Xs + sg * o, za = p.Zs, xb = Xe + sg * o, zb = p.Ze;
    const ca = cuts(xa), cb = cuts(xb);
    if (!ca && !cb) continue;
    const za0 = za;
    if (!ca) { const t = (p.D0 - xa) / (xb - xa); za = za0 + t * (zb - za0); xa = p.D0; }
    else if (!cb) { const t = (p.D0 - xa) / (xb - xa); zb = za0 + t * (zb - za0); xb = p.D0; }
    if (first) { P.rapid(xcl, zc); cool(P, s); first = false; }
    P.rapid(xcl, za); P.feed(xa, za, f); P.feed(xb, zb, f); P.rapid(xcl, null); P.rapid(null, zc);
  }
  if (first) P.warn.push("Знімати нічого: перевірте діаметри заготовки й готової деталі.");
}

function groove(P, s, p, int) {
  const sg = int ? -1 : 1;
  check(int ? p.Db > p.D0 : p.D0 > p.Db, int ? "Діаметр дна має бути більший за діаметр отвору" : "Діаметр дна має бути менший за діаметр заготовки");
  check(p.W > 0 && p.Wt > 0, "Ширина канавки й різця мають бути більше 0");
  if (p.W < p.Wt - 1e-9) P.warn.push(`Канавка (${p.W} мм) вужча за різець (${p.Wt} мм): різець зробить канавку своєю шириною.`);
  const Zl = p.Zr - p.W, ls = [];
  if (p.W <= p.Wt + 1e-9) ls.push(Zl);
  else { const step = 0.8 * p.Wt; for (let l = Zl; l < p.Zr - p.Wt - 1e-9; l += step) ls.push(l); ls.push(p.Zr - p.Wt); }
  const off = p.refRight >= 1 ? p.Wt : 0;
  const xcl = int ? Math.max(p.D0 - 2 * s.clr, 0.5) : p.D0 + 2 * s.clr, zc = p.Zr + s.zcl + p.Wt;
  P.shapes.push({ kind: int ? "bore" : "stock", z0: Zl - 10, z1: p.Zr + 10, d: p.D0 });
  P.shapes.push({ kind: "groove", z0: Zl, z1: p.Zr, d: p.Db, d0: p.D0 });
  P.rapid(xcl, zc); cool(P, s);
  const pk2 = p.pk > 0 ? 2 * p.pk : Infinity, back = 1;      // повернення на 0.5 мм по радіусу (1 мм по діаметру)
  for (const l of ls) {
    const z = l + off; let cur = p.D0;
    P.rapid(xcl, z); P.rapid(p.D0 + sg * 1, null);
    while (Math.abs(p.Db - cur) > 1e-9) {
      cur -= sg * Math.min(Math.abs(p.Db - cur), pk2);
      P.feed(cur, z, p.f);
      if (Math.abs(p.Db - cur) > 1e-9) { P.rapid(cur + sg * back, null); }
    }
    P.rapid(xcl, null);
  }
  P.rapid(null, zc);
}

function faceGroove(P, s, p) {
  check(p.Dout > p.Din && p.Din >= 0, "Зовнішній діаметр має бути більший за внутрішній");
  check(p.Zd < p.Z0, "Дно канавки має бути нижче (менше Z) за торець");
  const W = (p.Dout - p.Din) / 2, rs = [];
  if (W <= p.Wt + 1e-9) rs.push((p.Din + p.Dout) / 4);
  else { const step = 0.8 * p.Wt, r0 = p.Din / 2 + p.Wt / 2, r1 = p.Dout / 2 - p.Wt / 2; for (let r = r0; r < r1 - 1e-9; r += step) rs.push(r); rs.push(r1); }
  if (W < p.Wt - 1e-9) P.warn.push(`Канавка (${W} мм) вужча за різець (${p.Wt} мм).`);
  P.shapes.push({ kind: "stock", z0: p.Zd - 10, z1: p.Z0, d: p.Dout + 10 });
  P.shapes.push({ kind: "groove", z0: p.Zd, z1: p.Z0, d: p.Dout, d0: p.Din });
  const zc = p.Z0 + s.zcl; let first = true;
  for (const r of rs) {
    if (first) { P.rapid(r * 2, zc); cool(P, s); first = false; } else P.rapid(r * 2, zc);
    let z = p.Z0;
    while (z - p.Zd > 1e-9) {
      z = p.pk > 0 ? Math.max(z - p.pk, p.Zd) : p.Zd;
      P.feed(r * 2, z, p.f);
      if (z - p.Zd > 1e-9) P.rapid(null, z + 0.5);
    }
    P.rapid(null, zc);
  }
}

// ---------- фрезерні операції ----------
function mill(s, title, body) {
  const c = CONTROLS[s.ctl], P = new Prog(c, { lathe: false });
  P.lines.push(...c.head(title));
  P.com(title.toUpperCase());
  P.lines.push(...c.millInit());
  P.lines.push(...c.millTool(s.tool));
  P.raw(c.mill(s.n));
  body(P);
  xyz(P, null, null, s.safe);
  return finish(P, c, s, c.refMill);
}
const startAt = (P, s, x, y) => {
  xyz(P, x, y, null);
  if (P.c.lenComp) P.raw(P.c.lenComp(s.tool, P.n(s.safe))); else xyz(P, null, null, s.safe);
  if (s.cool) P.raw(P.c.coolOn);
  P.pos.z = s.safe;
};
const levels = (depth, ap) => { const a = []; for (let z = ap; z < depth - 1e-9; z += ap) a.push(-z); a.push(-depth); return a; };
const circlePts = (cx, cy, r, n) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);

const millCommon = [["tD", "Діаметр фрези", 10, "мм"], ["depth", "Загальна глибина", 5, "мм"], ["ap", "Глибина за прохід ap", 2, "мм"],
  ["feed", "Подача різання", 400, "мм/хв"], ["fz", "Подача врізання по Z", 150, "мм/хв"]];
export const MILL_OPS = {
  face: {
    title: "Фрезерування площини",
    fields: [["Lx", "Довжина по X", 100, "мм"], ["Ly", "Ширина по Y", 60, "мм"], ["tD", "Діаметр фрези", 50, "мм"], ["stepPct", "Крок між проходами (% від діаметра)", 70, "%"],
      ["depth", "Загальна глибина зняття", 1, "мм"], ["ap", "Глибина за прохід ap", 0.5, "мм"], ["feed", "Подача різання", 600, "мм/хв"], ["fz", "Подача врізання по Z", 200, "мм/хв"]],
    run(p, s) {
      check(p.stepPct > 0 && p.stepPct <= 100, "Крок має бути від 0 до 100 %");
      return mill(s, "Face milling", (P) => {
        P.shapes.push({ kind: "rect", x0: 0, y0: 0, x1: p.Lx, y1: p.Ly });
        const step = (p.tD * p.stepPct) / 100, xa = -(p.tD / 2 + 2), xb = p.Lx + p.tD / 2 + 2, rows = [];
        for (let y = 0; ; y += step) { rows.push(Math.min(y, p.Ly)); if (y >= p.Ly - 1e-9 || y - step + p.tD / 2 >= p.Ly) break; }
        startAt(P, s, xa, rows[0]);
        for (const z of levels(p.depth, p.ap)) {
          let dir = 1;
          xyz(P, xa, rows[0], s.retract); fxyz(P, xa, rows[0], z, p.fz);
          rows.forEach((y, i) => { const x0 = dir > 0 ? xa : xb, x1 = dir > 0 ? xb : xa; if (i) { fxyz(P, x0, y, z, p.feed); } fxyz(P, x1, y, z, p.feed); dir = -dir; });
          xyz(P, null, null, s.retract);
        }
      });
    },
  },
  rect: {
    title: "Кишеня прямокутна",
    fields: [["Lx", "Довжина кишені по X", 40, "мм"], ["Ly", "Ширина кишені по Y", 25, "мм"], ["origin", "Початок координат: 0 — центр, 1 — лівий нижній кут", 0, "", "neg"],
      ...millCommon, ["stepPct", "Крок між проходами (% від діаметра)", 40, "%"], ["fin", "Припуск на чистовий прохід по стінках", 0.2, "мм", "neg"]],
    run(p, s) {
      const tr = p.tD / 2, ox = p.origin >= 1 ? 0 : -p.Lx / 2, oy = p.origin >= 1 ? 0 : -p.Ly / 2;
      check(p.Lx > p.tD + 2 * p.fin && p.Ly > p.tD + 2 * p.fin, "Кишеня занадто мала для такої фрези");
      return mill(s, "Rect pocket", (P) => {
        P.shapes.push({ kind: "rect", x0: ox, y0: oy, x1: ox + p.Lx, y1: oy + p.Ly });
        const xa = ox + tr + p.fin, xb = ox + p.Lx - tr - p.fin, ya = oy + tr + p.fin, yb = oy + p.Ly - tr - p.fin, step = (p.tD * p.stepPct) / 100, rows = [];
        for (let y = ya; y < yb - 1e-9; y += step) rows.push(y); rows.push(yb);
        const cx = (xa + xb) / 2, cy = (ya + yb) / 2;
        startAt(P, s, xa, ya);
        for (const z of levels(p.depth, p.ap)) {
          let dir = 1;
          xyz(P, xa, ya, s.retract); fxyz(P, xa, ya, z, p.fz);
          rows.forEach((y, i) => { const x1 = dir > 0 ? xb : xa; if (i) fxyz(P, dir > 0 ? xa : xb, y, z, p.feed); fxyz(P, x1, y, z, p.feed); dir = -dir; });
          if (p.fin > 1e-9 || true) {          // прохід по контуру (стінки)
            const w = ox + tr, e = ox + p.Lx - tr, b = oy + tr, t = oy + p.Ly - tr;
            const cyc = s.climb ? [[w, b], [e, b], [e, t], [w, t]] : [[w, b], [w, t], [e, t], [e, b]];
            const cur = [P.pos.x, P.pos.y];                                  // починаємо з найближчого кута, щоб не різати навскіс
            let k0 = 0; cyc.forEach((q, i) => { if (Math.hypot(q[0] - cur[0], q[1] - cur[1]) < Math.hypot(cyc[k0][0] - cur[0], cyc[k0][1] - cur[1])) k0 = i; });
            const ring = [...cyc.slice(k0), ...cyc.slice(0, k0), cyc[k0]];
            for (const q of ring) fxyz(P, q[0], q[1], z, p.feed);
          }
          xyz(P, null, null, s.retract);
        }
        void cx; void cy;
      });
    },
  },
  circ: {
    title: "Кишеня кругла",
    fields: [["Dp", "Діаметр кишені Ø", 40, "мм"], ["cx", "Центр X", 0, "мм", "neg"], ["cy", "Центр Y", 0, "мм", "neg"], ...millCommon,
      ["stepPct", "Крок між витками (% від діаметра)", 40, "%"], ["fin", "Припуск на чистовий прохід по стінці", 0.2, "мм", "neg"]],
    run(p, s) {
      check(p.Dp > p.tD + 2 * p.fin, "Кишеня занадто мала для такої фрези");
      return mill(s, "Circular pocket", (P) => {
        P.shapes.push({ kind: "circle", x: p.cx, y: p.cy, r: p.Dp / 2 });
        const tr = p.tD / 2, R = p.Dp / 2 - tr - p.fin, step = (p.tD * p.stepPct) / 100, arc = s.climb ? "G03" : "G02", rs = [];
        for (let r = step; r < R - 1e-9; r += step) rs.push(r); if (R > 1e-9) rs.push(R);
        startAt(P, s, p.cx, p.cy);
        for (const z of levels(p.depth, p.ap)) {
          xyz(P, p.cx, p.cy, s.retract); fxyz(P, p.cx, p.cy, z, p.fz);
          for (const r of rs) { fxyz(P, p.cx + r, p.cy, z, p.feed); P.arc(arc, { X: p.cx + r, Y: p.cy, I: -r, J: 0 }, p.feed); }
          const rw = p.Dp / 2 - tr;                    // стінка
          if (rw > R + 1e-9) { fxyz(P, p.cx + rw, p.cy, z, p.feed); P.arc(arc, { X: p.cx + rw, Y: p.cy, I: -rw, J: 0 }, p.feed); }
          xyz(P, p.cx, p.cy, z); xyz(P, null, null, s.retract);
        }
      });
    },
  },
  contour: {
    title: "Зовнішній контур (прямокутник)",
    fields: [["Lx", "Довжина деталі по X", 60, "мм"], ["Ly", "Ширина деталі по Y", 40, "мм"], ["origin", "Початок координат: 0 — центр, 1 — лівий нижній кут", 1, "", "neg"],
      ...millCommon, ["fin", "Додатковий припуск (0 — по розміру)", 0, "мм", "neg"]],
    run(p, s) {
      const tr = p.tD / 2 + p.fin, ox = p.origin >= 1 ? 0 : -p.Lx / 2, oy = p.origin >= 1 ? 0 : -p.Ly / 2;
      return mill(s, "Outer contour", (P) => {
        P.shapes.push({ kind: "rect", x0: ox, y0: oy, x1: ox + p.Lx, y1: oy + p.Ly });
        const w = ox - tr, e = ox + p.Lx + tr, b = oy - tr, t = oy + p.Ly + tr;
        const ring = s.climb ? [[w, b], [w, t], [e, t], [e, b], [w, b]] : [[w, b], [e, b], [e, t], [w, t], [w, b]];   // острів: climb — за годинниковою
        startAt(P, s, w, b);
        for (const z of levels(p.depth, p.ap)) {
          xyz(P, w, b, s.retract); fxyz(P, w, b, z, p.fz);
          for (const q of ring.slice(1)) fxyz(P, q[0], q[1], z, p.feed);
          xyz(P, null, null, s.retract);
        }
      });
    },
  },
  drill: {
    title: "Свердління отворів",
    fields: [["pattern", "Розташування: 0 — один отвір, 1 — по колу, 2 — сітка", 1, "", "neg"], ["x0", "X центра / першого отвору", 0, "мм", "neg"], ["y0", "Y центра / першого отвору", 0, "мм", "neg"],
      ["cnt", "По колу: кількість отворів", 6, "шт"], ["pcd", "По колу: діаметр розташування Ø", 50, "мм"], ["a0", "По колу: початковий кут", 0, "°", "neg"],
      ["nx", "Сітка: кількість по X", 3, "шт"], ["ny", "Сітка: кількість по Y", 2, "шт"], ["px", "Сітка: крок по X", 20, "мм"], ["py", "Сітка: крок по Y", 15, "мм"],
      ["depth", "Глибина отвору (від поверхні Z0)", 12, "мм"], ["q", "Глибина за одне врізання (0 — за раз)", 4, "мм", "neg"], ["feed", "Подача свердління", 100, "мм/хв"], ["tD", "Діаметр свердла (для ескізу)", 8, "мм"]],
    run(p, s) {
      const pts = [];
      if (p.pattern >= 2) { for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) pts.push([p.x0 + i * p.px, p.y0 + j * p.py]); }
      else if (p.pattern >= 1) { check(p.cnt >= 1, "Кількість отворів має бути ≥ 1"); for (let i = 0; i < p.cnt; i++) { const a = (p.a0 + (360 * i) / p.cnt) * RAD; pts.push([p.x0 + (p.pcd / 2) * Math.cos(a), p.y0 + (p.pcd / 2) * Math.sin(a)]); } }
      else pts.push([p.x0, p.y0]);
      return mill(s, "Drilling", (P) => {
        pts.forEach((q) => P.shapes.push({ kind: "circle", x: q[0], y: q[1], r: p.tD / 2 }));
        const R = s.retract, z = -p.depth, c = P.c;
        startAt(P, s, pts[0][0], pts[0][1]);
        if (s.canned && c.canned) {
          const cyc = p.q > 0 ? `G83 Q${P.n(p.q)}` : "G81";
          pts.forEach((q, i) => {
            if (i === 0) P.raw(`G98 ${cyc} X${P.n(q[0])} Y${P.n(q[1])} Z${P.n(z)} R${P.n(R)} F${P.n(p.feed)}`); else P.raw(`X${P.n(q[0])} Y${P.n(q[1])}`);
            if (i) P.segs.push({ a: pts[i - 1], b: q, rapid: true });
          });
          P.raw("G80");
        } else {
          pts.forEach((q) => {
            xyz(P, q[0], q[1], s.safe); xyz(P, null, null, R);
            let cur = 0;
            while (cur > z + 1e-9) { cur = p.q > 0 ? Math.max(cur - p.q, z) : z; fxyz(P, null, null, cur, p.feed); if (cur > z + 1e-9) { xyz(P, null, null, R); xyz(P, null, null, cur + 0.5); } }
            xyz(P, null, null, s.retract);
          });
        }
      });
    },
  },
};

// ---------- ескіз траєкторії (SVG) ----------
export function previewSvg(res, o) {
  const W = 560, H = 320, M = 28;
  const segs = res.segs; if (!segs.length) return "";
  let xs = [], ys = [];
  const add = (x, y) => { xs.push(x); ys.push(y); };
  segs.forEach((s) => { add(...s.a); add(...s.b); });
  const lathe = res.lathe;
  for (const sh of res.shapes) {
    if (sh.kind === "rect") { add(sh.x0, sh.y0); add(sh.x1, sh.y1); }
    else if (sh.kind === "circle") { add(sh.x - sh.r, sh.y - sh.r); add(sh.x + sh.r, sh.y + sh.r); }
    else if (lathe && sh.pts) sh.pts.forEach((q) => add(q[0], q[1]));
    else if (lathe && "z0" in sh) { add(sh.z0, 0); add(sh.z1, sh.d); }
  }
  if (lathe) add(0, 0);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (x1 - x0 < 1) x1 = x0 + 1; if (y1 - y0 < 1) y1 = y0 + 1;
  const sc = Math.min((W - 2 * M) / (x1 - x0), (H - 2 * M) / (y1 - y0));
  const ox = (W - sc * (x1 - x0)) / 2, oy = (H - sc * (y1 - y0)) / 2;
  const flip = lathe ? !!o.rear : true;                       // токарна: задній револьвер — X вгору; фрезерна: Y вгору
  const X = (v) => ox + (v - x0) * sc;
  const Y = (v) => (flip ? H - oy - (v - y0) * sc : oy + (v - y0) * sc);
  let g = "";
  for (const sh of res.shapes) {
    if (sh.kind === "rect") g += `<rect x="${X(sh.x0)}" y="${Y(sh.y1)}" width="${(sh.x1 - sh.x0) * sc}" height="${(sh.y1 - sh.y0) * sc}" class="pv-stock"/>`;
    else if (sh.kind === "circle") g += `<circle cx="${X(sh.x)}" cy="${Y(sh.y)}" r="${Math.max(sh.r * sc, 2)}" class="pv-hole"/>`;
    else if (lathe && sh.kind === "stock") g += `<rect x="${X(sh.z0)}" y="${Math.min(Y(0), Y(sh.d))}" width="${(sh.z1 - sh.z0) * sc}" height="${Math.abs(Y(sh.d) - Y(0))}" class="pv-stock"/>`;
    else if (lathe && sh.kind === "bore") g += `<rect x="${X(sh.z0)}" y="${Math.min(Y(0), Y(sh.d))}" width="${(sh.z1 - sh.z0) * sc}" height="${Math.abs(Y(sh.d) - Y(0))}" class="pv-bore"/>`;
    else if (lathe && sh.kind === "groove") g += `<rect x="${X(sh.z0)}" y="${Math.min(Y(sh.d0), Y(sh.d))}" width="${(sh.z1 - sh.z0) * sc}" height="${Math.max(Math.abs(Y(sh.d) - Y(sh.d0)), 3)}" class="pv-hole"/>`;
    else if (lathe && sh.kind === "final") g += `<polyline points="${sh.pts.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ")}" class="pv-final"/>`;
  }
  if (lathe) g += `<line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" class="pv-axis"/>`;
  for (const s of segs) g += `<line x1="${X(s.a[0])}" y1="${Y(s.a[1])}" x2="${X(s.b[0])}" y2="${Y(s.b[1])}" class="${s.rapid ? "pv-rapid" : "pv-feed"}"/>`;
  const lab = lathe ? `Z →   X ${o.rear ? "↑" : "↓"} (Ø)` : "X →   Y ↑";
  return `<svg viewBox="0 0 ${W} ${H}" class="pv" role="img" aria-label="Ескіз траєкторії">${g}<text x="10" y="${H - 8}" class="pv-t">${lab}</text></svg>`;
}
