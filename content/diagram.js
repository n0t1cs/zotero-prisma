/*
 * PRISMA 2020 flow diagram as a standalone SVG string (no DOM needed).
 * Layout follows the PRISMA 2020 template for new reviews that searched databases, registers
 * and other sources (Page MJ et al., BMJ 2021;372:n71).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PrismaDiagram = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const FONT = "Arial, Helvetica, sans-serif";
  const FS = 12;
  const LH = 15;
  const PAD = 8;
  const CHAR_W = 6.3;
  const PHASE_W = 26;
  const ARROW_GAP = 36;
  const ROW_GAP = 28;

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function wrap(text, maxChars) {
    // split on ordinary spaces only, so "(n\u00a0=\u00a0X)" never breaks
    const words = String(text).split(/[ \t\r\n]+/).filter(Boolean);
    const lines = [];
    let cur = "";
    for (let w of words) {
      while (w.length > maxChars) {
        if (cur) { lines.push(cur); cur = ""; }
        lines.push(w.slice(0, maxChars - 1) + "-");
        w = w.slice(maxChars - 1);
      }
      if (!cur) cur = w;
      else if ((cur + " " + w).length <= maxChars) cur += " " + w;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  }

  /** spec lines: string | { t: string, indent?: number, bold?: boolean } */
  function makeBox(x, w, spec) {
    const maxChars = Math.max(10, Math.floor((w - 2 * PAD) / CHAR_W));
    const lines = [];
    for (const s of spec) {
      const o = typeof s === "string" ? { t: s } : s;
      const ind = o.indent || 0;
      const sub = wrap(o.t, maxChars - ind * 2);
      sub.forEach((t, i) => lines.push({ t, indent: ind + (i > 0 && ind ? 0.5 : 0), bold: o.bold }));
    }
    return { x, w, lines, h: lines.length * LH + 2 * PAD, y: 0 };
  }

  function boxSVG(b) {
    const out = [`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#ffffff" stroke="#000000" stroke-width="1"/>`];
    out.push(`<text font-family="${FONT}" font-size="${FS}" fill="#000000">`);
    b.lines.forEach((l, i) => {
      const x = b.x + PAD + l.indent * 12;
      const y = b.y + PAD + (i + 1) * LH - 4;
      out.push(`<tspan x="${x}" y="${y}"${l.bold ? ' font-weight="bold"' : ""}>${esc(l.t)}</tspan>`);
    });
    out.push("</text>");
    return out.join("");
  }

  function arrow(points) {
    const d = points.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");
    return `<path d="${d}" fill="none" stroke="#000000" stroke-width="1.2" marker-end="url(#prisma-arrow)"/>`;
  }

  const n = (v) => `(n\u00a0=\u00a0${v})`;

  /**
   * flow: result of PrismaCore.computeFlow
   * opts: { title?: string, showOther?: boolean (default: auto) }
   */
  function render(flow, opts) {
    opts = opts || {};
    const m = flow.main;
    const o = flow.other;
    const showOther = opts.showOther != null ? opts.showOther : o.identified > 0;

    const X0 = 10 + PHASE_W + 14;
    const W = 270;
    const mainProcX = X0;
    const mainSideX = mainProcX + W + ARROW_GAP;
    const otherProcX = mainSideX + W + 50;
    const otherSideX = otherProcX + W + ARROW_GAP;
    const totalW = (showOther ? otherSideX + W : mainSideX + W) + 10;

    // ---- boxes
    const idSpec = ["Records identified from*:", `Databases ${n(m.identifiedDatabases)}`];
    for (const d of m.databases) idSpec.push({ t: `${d.name} ${n(d.n)}`, indent: 1 });
    idSpec.push(`Registers ${n(m.identifiedRegisters)}`);
    for (const r of m.registers) idSpec.push({ t: `${r.name} ${n(r.n)}`, indent: 1 });

    const B = {
      mId: makeBox(mainProcX, W, idSpec),
      mRemoved: makeBox(mainSideX, W, [
        "Records removed before screening:",
        { t: `Duplicate records removed ${n(m.duplicates)}`, indent: 1 },
        { t: `Records marked as ineligible by automation tools ${n(m.automation)}`, indent: 1 },
        { t: `Records removed for other reasons ${n(m.otherRemoved)}`, indent: 1 },
      ]),
      mScreened: makeBox(mainProcX, W, ["Records screened", n(m.screened)]),
      mExcluded: makeBox(mainSideX, W, ["Records excluded**", n(m.taExcluded)]),
      mSought: makeBox(mainProcX, W, ["Reports sought for retrieval", n(m.sought)]),
      mNotRetr: makeBox(mainSideX, W, ["Reports not retrieved", n(m.notRetrieved)]),
      mAssessed: makeBox(mainProcX, W, ["Reports assessed for eligibility", n(m.assessed)]),
      mFtExcl: makeBox(mainSideX, W, ["Reports excluded:"].concat(
        m.excludedReasons.length
          ? m.excludedReasons.map((r) => ({ t: `${r.reason} ${n(r.n)}`, indent: 1 }))
          : [{ t: n(0), indent: 1 }])),
      included: makeBox(mainProcX, W, [
        "Studies included in review", n(flow.included.studies),
        "Reports of included studies", n(flow.included.reports),
      ]),
    };
    if (showOther) {
      const oSpec = ["Records identified from:"];
      const labels = { website: "Websites", organisation: "Organisations", citation: "Citation searching", other: "Other sources" };
      for (const t of ["website", "organisation", "citation", "other"]) {
        if (t === "other" && !o.byType.other) continue;
        oSpec.push(`${labels[t]} ${n(o.byType[t])}`);
        for (const s of o.sources.filter((x) => x.type === t && x.name !== labels[t])) {
          oSpec.push({ t: `${s.name} ${n(s.n)}`, indent: 1 });
        }
      }
      B.oId = makeBox(otherProcX, W, oSpec);
      B.oSought = makeBox(otherProcX, W, ["Reports sought for retrieval", n(o.sought)]);
      B.oNotRetr = makeBox(otherSideX, W, ["Reports not retrieved", n(o.notRetrieved)]);
      B.oAssessed = makeBox(otherProcX, W, ["Reports assessed for eligibility", n(o.assessed)]);
      B.oFtExcl = makeBox(otherSideX, W, ["Reports excluded:"].concat(
        o.excludedReasons.length
          ? o.excludedReasons.map((r) => ({ t: `${r.reason} ${n(r.n)}`, indent: 1 }))
          : [{ t: n(0), indent: 1 }]));
    }

    // ---- rows
    const titleH = opts.title ? 26 : 0;
    const headerY = 10 + titleH;
    const headerH = 34;
    const rows = [
      ["mId", "mRemoved", "oId"],
      ["mScreened", "mExcluded"],
      ["mSought", "mNotRetr", "oSought", "oNotRetr"],
      ["mAssessed", "mFtExcl", "oAssessed", "oFtExcl"],
      ["included"],
    ];
    const rowY = [];
    let y = headerY + headerH + 20;
    for (const row of rows) {
      const boxes = row.map((k) => B[k]).filter(Boolean);
      const h = Math.max(...boxes.map((b) => b.h));
      rowY.push({ y, h });
      for (const b of boxes) b.y = y;
      y += h + ROW_GAP;
    }
    const totalH = y - ROW_GAP + 40;

    // ---- svg
    const s = [];
    s.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">`);
    s.push(`<defs><marker id="prisma-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#000000"/></marker></defs>`);
    s.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" fill="#ffffff"/>`);
    if (opts.title) {
      s.push(`<text x="${totalW / 2}" y="24" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="bold" fill="#000000">${esc(opts.title)}</text>`);
    }

    // headers
    const header = (x, w, fill, label) => {
      s.push(`<rect x="${x}" y="${headerY}" width="${w}" height="${headerH}" rx="6" fill="${fill}" stroke="#000000" stroke-width="1"/>`);
      s.push(`<text x="${x + w / 2}" y="${headerY + headerH / 2 + 4}" text-anchor="middle" font-family="${FONT}" font-size="${FS + 1}" font-weight="bold" fill="#000000">${esc(label)}</text>`);
    };
    header(mainProcX, mainSideX + W - mainProcX, "#f9d26b", "Identification of studies via databases and registers");
    if (showOther) header(otherProcX, otherSideX + W - otherProcX, "#d9d9d9", "Identification of studies via other methods");

    // phase bars
    const phase = (label, y0, y1) => {
      const h = y1 - y0;
      const cx = 10 + PHASE_W / 2;
      const cy = y0 + h / 2;
      s.push(`<rect x="10" y="${y0}" width="${PHASE_W}" height="${h}" rx="6" fill="#a9c8e8" stroke="#000000" stroke-width="1"/>`);
      s.push(`<text x="${cx}" y="${cy}" transform="rotate(-90 ${cx} ${cy})" text-anchor="middle" dominant-baseline="middle" font-family="${FONT}" font-size="${FS + 1}" font-weight="bold" fill="#000000">${esc(label)}</text>`);
    };
    phase("Identification", rowY[0].y, rowY[0].y + rowY[0].h);
    phase("Screening", rowY[1].y, rowY[3].y + rowY[3].h);
    phase("Included", rowY[4].y, rowY[4].y + rowY[4].h);

    for (const b of Object.values(B)) s.push(boxSVG(b));

    // arrows: main column
    const cx = (b) => b.x + b.w / 2;
    const down = (a, b) => s.push(arrow([[cx(a), a.y + a.h], [cx(b), b.y]]));
    const right = (a, b) => {
      const yy = a.y + Math.min(a.h, b.h) / 2;
      s.push(arrow([[a.x + a.w, yy], [b.x, yy]]));
    };
    down(B.mId, B.mScreened);
    down(B.mScreened, B.mSought);
    down(B.mSought, B.mAssessed);
    down(B.mAssessed, B.included);
    right(B.mId, B.mRemoved);
    right(B.mScreened, B.mExcluded);
    right(B.mSought, B.mNotRetr);
    right(B.mAssessed, B.mFtExcl);
    if (showOther) {
      down(B.oId, B.oSought);
      down(B.oSought, B.oAssessed);
      right(B.oSought, B.oNotRetr);
      right(B.oAssessed, B.oFtExcl);
      const inc = B.included;
      const ty = inc.y + inc.h / 2;
      s.push(arrow([[cx(B.oAssessed), B.oAssessed.y + B.oAssessed.h], [cx(B.oAssessed), ty], [inc.x + inc.w, ty]]));
    }

    // footnotes
    const fy = totalH - 22;
    s.push(`<text font-family="${FONT}" font-size="10" fill="#333333">`
      + `<tspan x="10" y="${fy}">*Records identified per database/register. **Records excluded by reviewers at title/abstract screening.</tspan>`
      + `<tspan x="10" y="${fy + 13}">Template: PRISMA 2020 flow diagram (Page MJ, et al. BMJ 2021;372:n71), CC BY 4.0.</tspan></text>`);
    s.push("</svg>");
    return s.join("");
  }

  return { render, wrap };
});
