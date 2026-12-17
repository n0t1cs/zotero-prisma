/*
 * Small SVG charts for the report's Analysis section, as strings (no DOM), so the same code draws
 * the on-screen chart (theme colours) and the exported file (light colours).
 *
 * Mark specs: bars at most 24px thick, 4px rounded data end, square at the baseline; hairline
 * recessive grid; text in text colours, never the bar colour; one number at a bar's end; every
 * mark carries data-tip for the hover/focus tooltip and an accessible label.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PrismaCharts = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Light colours for exported files. Bar and track validated as a one-hue ramp on white (track 2.02:1). */
  const LIGHT = {
    surface: "#ffffff", text: "#17191e", text2: "#5b6270", grid: "#e2e5ea",
    bar: "#3563d9", track: "#9fb6ee",
    font: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
  };
  const BAR = 24; // max column/bar thickness
  const R = 4; // rounded data end

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString("en-US");
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");

  /** Rough text width for layout (no DOM to measure with): average glyph ≈ 0.56 em. */
  const textWidth = (s, size) => String(s).length * size * 0.56;
  function fitText(s, size, maxW) {
    s = String(s);
    if (textWidth(s, size) <= maxW) return s;
    const n = Math.max(1, Math.floor(maxW / (size * 0.56)) - 1);
    return `${s.slice(0, n).trimEnd()}…`;
  }

  /** Clean axis ticks from 0: a 1/2/5 step giving at most `max` + one step, about 4 ticks. */
  function ticks(maxValue) {
    const max = Math.max(1, maxValue);
    const raw = max / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw && Number.isInteger(s)) || Math.ceil(raw);
    const out = [];
    for (let v = 0; v <= max + step - 1e-9 && out.length < 12; v += step) {
      out.push(v);
      if (v >= max) break;
    }
    return out;
  }

  /** Column with a rounded top (data end), square at the baseline. */
  function colPath(x, y, w, h) {
    const r = Math.min(R, w / 2, h);
    return `M${x},${y + h}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h}Z`;
  }

  /** Horizontal bar with a rounded right end (data end), square at the baseline (left). */
  function barPath(x, y, w, h) {
    const r = Math.min(R, h / 2, w);
    return `M${x},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h - r}A${r},${r} 0 0 1 ${x + w - r},${y + h}H${x}Z`;
  }

  function open(width, height, c, label) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}" font-family="${esc(c.font)}">`
      + `<rect class="chart-bg" width="${width}" height="${height}" fill="${c.surface}"/>`;
  }

  function hit(x, y, w, h, tip) {
    return `<rect class="hit" x="${x}" y="${y}" width="${Math.max(1, w)}" height="${Math.max(1, h)}" fill="transparent" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}"/>`;
  }

  /**
   * Columns over an ordered axis (years). bars: [{ label, n }]. Up to 16 columns each carries its
   * value on the cap and the value axis is left out; more columns get a value axis instead.
   */
  function columnChart(bars, o = {}) {
    const c = Object.assign({}, LIGHT, o.colors);
    const width = Math.max(240, Math.round(o.width || 520));
    const height = Math.round(o.height || 220);
    const unit = o.unit || ["report", "reports"];
    const labelCaps = bars.length <= 16;
    const max = Math.max(0, ...bars.map((b) => b.n));
    const tk = labelCaps ? [0, Math.max(1, max)] : ticks(max);
    const top = tk[tk.length - 1];
    const left = labelCaps ? 8 : Math.max(24, textWidth(fmt(top), 11) + 12);
    const right = 8;
    const topPad = labelCaps ? 20 : 10;
    const bottom = 26;
    const pw = width - left - right;
    const ph = height - topPad - bottom;
    const base = topPad + ph;
    const band = bars.length ? pw / bars.length : pw;
    const cw = Math.max(2, Math.min(BAR, band * 0.62));
    const y = (v) => base - (v / top) * ph;
    const every = Math.max(1, Math.ceil(bars.length / Math.max(1, Math.floor(pw / 44))));
    let s = open(width, height, c, o.title || "Column chart");
    if (!labelCaps) {
      for (const t of tk) {
        s += `<line x1="${left}" x2="${width - right}" y1="${y(t)}" y2="${y(t)}" stroke="${c.grid}" stroke-width="1"/>`;
        s += `<text x="${left - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="${c.text2}" style="font-variant-numeric:tabular-nums">${fmt(t)}</text>`;
      }
    } else {
      s += `<line x1="${left}" x2="${width - right}" y1="${base}" y2="${base}" stroke="${c.grid}" stroke-width="1"/>`;
    }
    bars.forEach((b, i) => {
      const cx = left + band * i + band / 2;
      const x = cx - cw / 2;
      const tip = `${b.label}: ${b.n} ${b.n === 1 ? unit[0] : unit[1]}`;
      if (b.n > 0) s += `<path class="mark" d="${colPath(x, y(b.n), cw, base - y(b.n))}" fill="${c.bar}"/>`;
      if (labelCaps) s += `<text x="${cx}" y="${(b.n > 0 ? y(b.n) : base) - 6}" text-anchor="middle" font-size="11.5" font-weight="600" fill="${c.text}">${fmt(b.n)}</text>`;
      const last = i === bars.length - 1;
      if (i % every === 0 || (last && (bars.length - 1) % every >= every / 2)) {
        s += `<text x="${cx}" y="${base + 17}" text-anchor="middle" font-size="11" fill="${c.text2}">${esc(fitText(b.label, 11, band * every - 4))}</text>`;
      }
      s += hit(left + band * i, topPad - 18, band, ph + 18, tip);
    });
    return `${s}</svg>`;
  }

  /**
   * Horizontal bars, one per answer, largest first (the caller orders them). bars: [{ label, n }].
   * of: the number the share in the tooltip is taken of (reports that answered).
   */
  function barChart(bars, o = {}) {
    const c = Object.assign({}, LIGHT, o.colors);
    const width = Math.max(240, Math.round(o.width || 520));
    const row = 30;
    const thick = 16;
    const unit = o.unit || ["report", "reports"];
    const labelW = Math.min(width * 0.4, Math.max(60, ...bars.map((b) => textWidth(b.label, 12))) + 8);
    const left = labelW + 8;
    const valueW = 36;
    const pw = width - left - valueW;
    const height = Math.max(row, bars.length * row) + 8;
    const max = Math.max(1, ...bars.map((b) => b.n));
    let s = open(width, height, c, o.title || "Bar chart");
    s += `<line x1="${left}" x2="${left}" y1="4" y2="${height - 4}" stroke="${c.grid}" stroke-width="1"/>`;
    bars.forEach((b, i) => {
      const yTop = 4 + i * row;
      const by = yTop + (row - thick) / 2;
      const w = (b.n / max) * pw;
      const tip = `${b.label}: ${b.n} ${b.n === 1 ? unit[0] : unit[1]}${o.of ? ` (${pct(b.n, o.of)} of ${o.of} answered)` : ""}`;
      s += `<text x="${labelW}" y="${yTop + row / 2 + 4}" text-anchor="end" font-size="12" fill="${c.text}">${esc(fitText(b.label, 12, labelW))}</text>`;
      if (b.n > 0) s += `<path class="mark" d="${barPath(left, by, w, thick)}" fill="${c.bar}"/>`;
      s += `<text x="${left + w + 6}" y="${yTop + row / 2 + 4}" font-size="11.5" font-weight="600" fill="${c.text}">${fmt(b.n)}</text>`;
      s += hit(0, yTop, width, row, tip);
    });
    return `${s}</svg>`;
  }

  /**
   * Meter list: one row per name, each bar against its own whole (fill = value, track = total),
   * bars aligned, the figure at the right. rows: [{ name, value, total }].
   */
  function meterList(rows, o = {}) {
    const c = Object.assign({}, LIGHT, o.colors);
    const width = Math.max(240, Math.round(o.width || 520));
    const row = 32;
    const thick = 10;
    const nameW = Math.min(width * 0.36, Math.max(60, ...rows.map((r) => textWidth(r.name, 12))) + 8);
    const figW = Math.max(56, ...rows.map((r) => textWidth(`${r.value} of ${r.total}`, 11.5))) + 12;
    const left = nameW + 10;
    const pw = Math.max(40, width - left - figW);
    const height = Math.max(row, rows.length * row) + 8;
    let s = open(width, height, c, o.title || "Meter list");
    rows.forEach((r, i) => {
      const yTop = 4 + i * row;
      const by = yTop + (row - thick) / 2;
      const w = r.total ? (r.value / r.total) * pw : 0;
      const tip = `${r.name}: ${r.value} ${o.valueLabel || "included"} of ${r.total} ${o.totalLabel || "identified"} (${pct(r.value, r.total)})`;
      s += `<text x="${nameW}" y="${yTop + row / 2 + 4}" text-anchor="end" font-size="12" fill="${c.text}">${esc(fitText(r.name, 12, nameW))}</text>`;
      s += `<rect x="${left}" y="${by}" width="${pw}" height="${thick}" rx="${thick / 2}" fill="${c.track}"/>`;
      if (w > 0) s += `<rect class="mark" x="${left}" y="${by}" width="${w}" height="${thick}" rx="${Math.min(thick / 2, w / 2)}" fill="${c.bar}"/>`;
      s += `<text x="${width - 4}" y="${yTop + row / 2 + 4}" text-anchor="end" font-size="11.5" fill="${c.text2}" style="font-variant-numeric:tabular-nums"><tspan font-weight="600" fill="${c.text}">${fmt(r.value)}</tspan> of ${fmt(r.total)}</text>`;
      s += hit(0, yTop, width, row, tip);
    });
    return `${s}</svg>`;
  }

  return { LIGHT, ticks, fitText, columnChart, barChart, meterList };
});
