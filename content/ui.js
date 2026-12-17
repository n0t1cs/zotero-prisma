/* Small UI kit for the review window: DOM helpers, icons, and self-drawn popups.
 * Native <select> popups are not themed in Zotero's non-browser chrome windows (they open without a
 * surface), so every dropdown, menu and dialog here is plain HTML with its own background. */
/* exported h, append, clear, icon, iconBtn, dropdown, menuButton, toggle, modal, toast, closePop, popOpen, popKey, autosize, pill */
"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";

// ---------------------------------------------------------------- DOM

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "disabled") el[k] = !!v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  append(el, kids);
  return el;
}

function append(el, ...kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === "") continue;
    el.append(typeof k === "object" ? k : String(k));
  }
  return el;
}

function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

/** Grow a textarea to fit its content (call after it is in the document). */
function autosize(ta) {
  ta.style.height = "auto";
  ta.style.height = `${ta.scrollHeight + 2}px`;
}

// ---------------------------------------------------------------- icons (20x20, stroked)

const ICONS = {
  check: "M4.5 10.5l3.5 3.5 7.5-8",
  x: "M5.5 5.5l9 9 M14.5 5.5l-9 9",
  lock: "M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9 M4.5 9h11v8.5h-11z",
  chevron: "M6 8l4 4 4-4",
  chart: "M3.5 16.5h13 M6 13.5v-4 M10 13.5v-8 M14 13.5v-6",
  table: "M3 4h14v12H3z M3 8h14 M3 12h14 M8 8v8",
  up: "M10 15.5v-11 M5.5 9l4.5-4.5L14.5 9",
  down: "M10 4.5v11 M5.5 11l4.5 4.5 4.5-4.5",
  left: "M12 5l-5 5 5 5",
  right: "M8 5l5 5-5 5",
  refresh: "M16 10a6 6 0 1 1-1.76-4.24 M16.2 3.8v3.7h-3.7",
  search: "M8.5 14a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z M12.6 12.6L17 17",
  more: "M4.5 10h.01 M10 10h.01 M15.5 10h.01",
  file: "M6 2.5h5.5l3.5 3.5v11.5H6z M11.5 2.5V6H15",
  external: "M11.5 3.5h5v5 M16.5 3.5l-7 7 M14.5 12v4.5h-11v-11H8",
  plus: "M10 4.5v11 M4.5 10h11",
  keyboard: "M2.5 5.5h15v9h-15z M5.5 8.5h.01 M8.5 8.5h.01 M11.5 8.5h.01 M14.5 8.5h.01 M6.5 11.5h7",
  undo: "M7.5 6.5h5a4 4 0 0 1 0 8h-6 M7.5 6.5l3-3 M7.5 6.5l3 3",
  trash: "M4 6h12 M8 6V4h4v2 M5.5 6l.8 10.5h7.4L14.5 6",
  download: "M10 3v10 M6 9l4 4 4-4 M4 16.5h12",
  copy: "M7 7h9.5v9.5H7z M13 7V3.5H3.5V13H7",
  note: "M4.5 3h11v14h-11z M7.5 7h5 M7.5 10h5 M7.5 13h3",
  book: "M4 4.5a2 2 0 0 1 2-2h10v13H6a2 2 0 0 0-2 2z M4 17.5v-13",
  database: "M4 5c0-1.4 2.7-2.5 6-2.5s6 1.1 6 2.5-2.7 2.5-6 2.5S4 6.4 4 5z M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5 M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5",
  layers: "M10 3l7 4-7 4-7-4z M3 11l7 4 7-4",
  info: "M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z M10 9v5 M10 6.3h.01",
  warn: "M10 3.2l7.6 13.3H2.4z M10 8.2v3.8 M10 14.3h.01",
  edit: "M12.8 4.2l3 3-8.6 8.6-3.7.7.7-3.7z",
  eye: "M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S2 10 2 10z M10 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z",
  question: "M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z M7.8 7.8a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 2-2.2 3.3 M10 14.3h.01",
  minus: "M5 10h10",
  flow: "M7 3h6v4H7z M3 13h6v4H3z M11 13h6v4h-6z M10 7v3 M6 13v-3h8v3",
  zotero: "M5 4.5h10L5 15.5h10",
  tag: "M3 3.5h6.5l7.5 7.5-6 6-7.5-7.5z M6.8 6.8h.01",
  shield: "M10 2.5l6 2.5v4.5c0 4-2.6 6.8-6 8-3.4-1.2-6-4-6-8V5z M7.3 10l2 2 3.5-4",
};

function icon(name, cls) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", `icon${cls ? ` ${cls}` : ""}`);
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", ICONS[name] || ICONS.info);
  svg.append(p);
  return svg;
}

function iconBtn(name, title, onClick, opts = {}) {
  const b = h("button", {
    type: "button", class: `btn ghost icon-only${opts.sm ? " sm" : ""}${opts.cls ? ` ${opts.cls}` : ""}`,
    title, "aria-label": title, disabled: opts.disabled,
  }, icon(name));
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

function pill(text, kind, iconName) {
  return h("span", { class: `pill${kind ? ` ${kind}` : ""}` }, iconName ? icon(iconName) : null, text);
}

// ---------------------------------------------------------------- popover

let openPopState = null;

function popOpen() {
  return !!openPopState;
}

function closePop() {
  const st = openPopState;
  if (!st) return;
  openPopState = null;
  st.el.remove();
  st.anchor.classList.remove("open");
  st.anchor.setAttribute("aria-expanded", "false");
}

document.addEventListener("mousedown", (e) => {
  if (openPopState && !openPopState.el.contains(e.target) && !openPopState.anchor.contains(e.target)) closePop();
}, true);
document.addEventListener("scroll", (e) => {
  if (openPopState && !openPopState.el.contains(e.target)) closePop();
}, true);
window.addEventListener("resize", () => closePop());
window.addEventListener("blur", () => closePop());

/** Open a popover under `anchor` holding `items` (elements with class pop-item get keyboard nav). */
function openPopover(anchor, content, { align = "start", activeIndex = -1 } = {}) {
  closePop();
  const el = h("div", { class: "pop", role: "menu" }, content);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.minWidth = `${Math.max(160, r.width)}px`;
  const pw = el.offsetWidth;
  const ph = el.offsetHeight;
  let left = align === "end" ? r.right - pw : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.bottom + 4;
  if (top + ph > window.innerHeight - 8 && r.top - ph - 4 > 8) top = r.top - ph - 4;
  if (top + ph > window.innerHeight - 8) el.style.maxHeight = `${Math.max(120, window.innerHeight - top - 8)}px`;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  anchor.classList.add("open");
  anchor.setAttribute("aria-expanded", "true");
  openPopState = { el, anchor };
  const items = [...el.querySelectorAll(".pop-item:not(.disabled)")];
  if (items.length) setActive(items, Math.max(0, activeIndex));
  return openPopState;
}

function setActive(items, i) {
  items.forEach((it, j) => it.classList.toggle("active", i === j));
  if (items[i]) items[i].scrollIntoView({ block: "nearest" });
}

/** Keyboard handling while a popover is open. Returns true if the key was consumed. */
function popKey(e) {
  if (!openPopState) return false;
  const items = [...openPopState.el.querySelectorAll(".pop-item:not(.disabled)")];
  let i = items.findIndex((it) => it.classList.contains("active"));
  if (e.key === "Escape") {
    const a = openPopState.anchor;
    closePop();
    a.focus();
  } else if (e.key === "ArrowDown") {
    setActive(items, items.length ? (i + 1) % items.length : -1);
  } else if (e.key === "ArrowUp") {
    setActive(items, items.length ? (i - 1 + items.length) % items.length : -1);
  } else if (e.key === "Enter" || e.key === " ") {
    if (i >= 0) items[i].click();
  } else if (e.key === "Tab") {
    closePop();
    return false;
  } else {
    return true; // swallow other keys so screening shortcuts don't fire under an open menu
  }
  e.preventDefault();
  return true;
}

function popItem({ label, sub, iconName, checked, selected, disabled, danger, kbd, onClick }) {
  const it = h("div", {
    class: `pop-item${selected ? " selected" : ""}${disabled ? " disabled" : ""}${danger ? " danger" : ""}`,
    role: "menuitem",
  },
  h("span", { class: "pop-check" }, checked ? icon("check") : iconName ? icon(iconName) : null),
  h("span", { class: "pop-text" }, h("span", null, label), sub ? h("span", { class: "pop-sub" }, sub) : null),
  kbd ? h("kbd", null, kbd) : null);
  if (!disabled) {
    it.addEventListener("click", () => {
      closePop();
      onClick();
    });
    it.addEventListener("mousemove", () => {
      const items = [...it.parentNode.querySelectorAll(".pop-item:not(.disabled)")];
      setActive(items, items.indexOf(it));
    });
  }
  return it;
}

/**
 * Dropdown (replacement for <select>).
 * options: [{ value, label, sub?, disabled? }]; onChange(value). Returns the trigger button;
 * button.setValue(v) updates it without firing onChange.
 */
function dropdown({ value, options, onChange, disabled, cls, placeholder, title, align }) {
  let cur = value;
  const labelEl = h("span", { class: "dd-label" });
  const btn = h("button", {
    type: "button", class: `dd${cls ? ` ${cls}` : ""}`, disabled, title,
    "aria-haspopup": "listbox", "aria-expanded": "false",
  }, labelEl, icon("chevron", "dd-chev"));
  const paint = () => {
    const o = options.find((x) => x.value === cur);
    labelEl.textContent = o ? (o.short || o.label) : (placeholder || "Choose…");
    labelEl.classList.toggle("placeholder", !o);
  };
  paint();
  btn.addEventListener("click", () => {
    if (openPopState && openPopState.anchor === btn) {
      closePop();
      return;
    }
    const items = options.map((o) => popItem({
      label: o.label, sub: o.sub, disabled: o.disabled, checked: o.value === cur, selected: o.value === cur,
      onClick: () => {
        if (o.value === cur) return;
        cur = o.value;
        paint();
        onChange(o.value);
      },
    }));
    const enabled = options.filter((o) => !o.disabled);
    openPopover(btn, items, { align, activeIndex: Math.max(0, enabled.findIndex((o) => o.value === cur)) });
  });
  btn.addEventListener("keydown", (e) => {
    if (!openPopState && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      btn.click();
    }
  });
  btn.setValue = (v) => {
    cur = v;
    paint();
  };
  return btn;
}

/**
 * Menu button. items: [{ label, sub?, icon?, onClick, disabled?, danger?, checked?, kbd? } | "-" | { head }].
 * `trigger` is an element (e.g. iconBtn) or a label string.
 */
function menuButton(trigger, items, { align = "end", title } = {}) {
  const btn = typeof trigger === "string"
    ? h("button", { type: "button", class: "btn", title }, trigger, icon("chevron", "dd-chev"))
    : trigger;
  btn.setAttribute("aria-haspopup", "menu");
  btn.addEventListener("click", () => {
    if (openPopState && openPopState.anchor === btn) {
      closePop();
      return;
    }
    const list = (typeof items === "function" ? items() : items).filter(Boolean).map((x) => {
      if (x === "-") return h("div", { class: "pop-sep" });
      if (x.head) return h("div", { class: "pop-head" }, x.head);
      return popItem({ label: x.label, sub: x.sub, iconName: x.icon, checked: x.checked, disabled: x.disabled, danger: x.danger, kbd: x.kbd, onClick: x.onClick });
    });
    openPopover(btn, list, { align });
  });
  return btn;
}

// ---------------------------------------------------------------- switch

function toggle({ checked, onChange, label, disabled, title }) {
  const input = h("input", { type: "checkbox", role: "switch", checked, disabled });
  input.addEventListener("change", () => onChange(input.checked));
  return h("label", { class: "switch", title }, input, h("span", { class: "track" }, h("span", { class: "thumb" })), label ? h("span", null, label) : null);
}

// ---------------------------------------------------------------- modal

let modalOpen = false;

/**
 * Show a modal dialog. body: node(s). Returns a Promise resolving to true (confirm) / false (cancel).
 * validate(): return an error string to keep the dialog open.
 */
function modal({ title, body, confirmLabel = "OK", cancelLabel = "Cancel", danger, validate, focus, wide }) {
  return new Promise((resolve) => {
    closePop();
    const err = h("div", { class: "err small", style: "margin-top:8px" });
    const ok = h("button", { type: "button", class: `btn ${danger ? "danger" : "primary"}` }, confirmLabel);
    const cancel = cancelLabel ? h("button", { type: "button", class: "btn" }, cancelLabel) : null;
    const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true", style: wide ? "width:min(680px, calc(100vw - 40px))" : null },
      h("h3", null, title),
      h("div", { class: "modal-body" }, body, err),
      h("div", { class: "modal-actions" }, cancel, ok));
    const back = h("div", { class: "modal-back" }, box);
    const prevFocus = document.activeElement;
    const done = (v) => {
      document.removeEventListener("keydown", onKey, true);
      back.remove();
      modalOpen = false;
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(v);
    };
    const tryOk = () => {
      const msg = validate ? validate() : null;
      if (msg) {
        err.textContent = msg;
        return;
      }
      done(true);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      } else if (e.key === "Enter" && !(e.target && e.target.localName === "textarea" && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        tryOk();
      } else {
        e.stopPropagation();
      }
    };
    ok.addEventListener("click", tryOk);
    if (cancel) cancel.addEventListener("click", () => done(false));
    back.addEventListener("mousedown", (e) => { if (e.target === back) done(false); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
    modalOpen = true;
    (focus || ok).focus();
  });
}

// ---------------------------------------------------------------- toast

let toastTimer = null;

/** Transient message at the bottom. action: { label, onClick }. kind: include|exclude|maybe|... (dot colour). */
function toast(msg, { action, kind, ms = 5000 } = {}) {
  const t = document.getElementById("toast");
  if (!t) return;
  clear(t);
  const dotColor = { include: "var(--inc)", exclude: "var(--exc)", maybe: "var(--maybe)", "not-retrieved": "var(--nr)", err: "var(--exc)" }[kind];
  append(t,
    dotColor ? h("span", { class: "dot", style: `background:${dotColor}` }) : null,
    h("span", { class: "toast-msg" }, msg),
    action ? h("button", { type: "button", class: "btn sm", onclick: () => { t.classList.remove("show"); action.onClick(); } }, action.icon ? icon(action.icon) : null, action.label) : null);
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}
