// Wires the rules, the drawing, the mouse and keyboard, the HUD and the platform together.
// Fixed time step: TICK_RATE steps per second. Your clicks become commands that go into the next step.
import { create, step, reachedMilestones, KINDS, MAP, U, TICK_RATE, popOf, popCap, canPlace, afford, isUnit, idx } from "./sim.js";
import { createView } from "./render.js";
import { sessionStarted, milestoneReached, sessionEnded } from "./platform.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const view = createView(canvas);
const ui = { sel: new Set(), marks: [], ghost: null, box: null };
let state, reported, ended, last, acc, paused = true, cmds = [], buildMode = null;

/* ---------- HUD ---------- */
const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
function selected() { return state.ents.filter((e) => ui.sel.has(e.id)); }
function renderTop() {
  const me = state.players[0];
  $("food").textContent = me.res.food; $("wood").textContent = me.res.wood;
  $("pop").textContent = `${popOf(state, 0)} / ${popCap(state, 0)}`;
  $("clock").textContent = fmt(state.tick / TICK_RATE);
}
let panelKey = "";
function renderPanel() {
  const sel = selected();
  const me = state.players[0];
  const key = JSON.stringify([sel.map((e) => [e.id, e.queue?.length, e.done]), me.res, buildMode, popOf(state, 0), popCap(state, 0)]);
  if (key === panelKey) { renderHealth(sel); return; }
  panelKey = key;
  const info = $("selInfo"), acts = $("actions");
  acts.innerHTML = "";
  if (!sel.length) { info.innerHTML = `<b>Nothing selected</b><span>Drag a box around your villagers, or click your Town Centre.</span>`; return; }
  const kinds = [...new Set(sel.map((e) => e.kind))];
  const first = sel[0], k = KINDS[first.kind];
  info.innerHTML = sel.length === 1 ? `<b>${k.name}${first.owner === 1 ? " (Red)" : ""}</b><span id="selHp"></span>` : `<b>${sel.length} selected</b><span>${kinds.map((n) => `${sel.filter((e) => e.kind === n).length} ${KINDS[n].name.toLowerCase()}${sel.filter((e) => e.kind === n).length > 1 ? "s" : ""}`).join(", ")}</span>`;
  renderHealth(sel);
  if (first.owner !== 0) return;
  const button = (label, hot, cost, onClick, enabled = true) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "act"; b.disabled = !enabled;
    b.innerHTML = `<kbd>${hot}</kbd><b>${label}</b><span>${Object.entries(cost || {}).map(([r, n]) => `${n} ${r}`).join(" · ")}</span>`;
    b.addEventListener("click", onClick); b.dataset.hot = hot.toLowerCase();
    acts.append(b);
  };
  if (sel.some((e) => e.kind === "villager")) {
    button("House", "Q", KINDS.house.cost, () => startBuild("house"), afford(me.res, KINDS.house.cost));
    button("Barracks", "W", KINDS.barracks.cost, () => startBuild("barracks"), afford(me.res, KINDS.barracks.cost));
  }
  if (sel.length === 1 && isBuildingDone(first) && KINDS[first.kind].trains) {
    for (const [i, kind] of KINDS[first.kind].trains.entries()) button(KINDS[kind].name, "QWE"[i], KINDS[kind].cost, () => train(first, kind), afford(me.res, KINDS[kind].cost));
    if (first.queue.length) { const q = document.createElement("div"); q.className = "queue"; q.textContent = `Training: ${first.queue.map((n) => KINDS[n].name).join(", ")}${popOf(state, 0) >= popCap(state, 0) ? " (needs a house)" : ""}`; acts.append(q); }
  }
}
const isBuildingDone = (e) => !isUnit(e) && e.done;
function renderHealth(sel) {
  const el = $("selHp"); if (!el || sel.length !== 1) return;
  const e = sel[0], k = KINDS[e.kind];
  el.textContent = e.kind === "berries" ? `${e.amount} food left` : e.done === false ? `Being built: ${Math.floor(100 * e.prog / k.time)}%` : `${Math.max(0, e.hp)} / ${k.hp} health${e.carry ? ` · carrying ${e.carry.n} ${e.carry.type}` : ""}`;
}
let toastT = null;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2200); }

/* ---------- minimap ---------- */
const mini = $("mini"), mctx = mini.getContext("2d");
function drawMini() {
  const s = state, c = mini.width / MAP;
  mctx.setTransform(1, 0, 0, 1, 0, 0); mctx.clearRect(0, 0, mini.width, mini.height);
  mctx.setTransform(c / 2, c / 4, -c / 2, c / 4, mini.width / 2, mini.height / 4);   // same diamond as the map
  mctx.fillStyle = "#4f7533"; mctx.fillRect(0, 0, MAP, MAP);
  mctx.fillStyle = "#2f4a22";
  for (let i = 0; i < MAP * MAP; i++) if (s.wood[i]) mctx.fillRect(i % MAP, (i / MAP) | 0, 1, 1);
  for (const e of s.ents) {
    const k = KINDS[e.kind];
    mctx.fillStyle = e.owner === 0 ? "#60a5fa" : e.owner === 1 ? "#f87171" : "#d6a84a";
    if (isUnit(e)) mctx.fillRect(e.x / U - 0.5, e.y / U - 0.5, 1, 1); else mctx.fillRect(e.x, e.y, k.w, k.h);
  }
  // the camera's view
  const a = view.toTile(0, 0), b = view.toTile(canvas.clientWidth, 0), c2 = view.toTile(canvas.clientWidth, canvas.clientHeight), d = view.toTile(0, canvas.clientHeight);
  mctx.strokeStyle = "#f3ead7"; mctx.lineWidth = 0.4; mctx.beginPath(); [a, b, c2, d].forEach((p, i) => (i ? mctx.lineTo(p.x, p.y) : mctx.moveTo(p.x, p.y))); mctx.closePath(); mctx.stroke();
}
function miniToTile(ev) {
  const r = mini.getBoundingClientRect(), c = mini.width / MAP;
  const px = (ev.clientX - r.left) * mini.width / r.width - mini.width / 2, py = (ev.clientY - r.top) * mini.height / r.height - mini.height / 4;
  return { x: (px / (c / 2) + py / (c / 4)) / 2, y: (py / (c / 4) - px / (c / 2)) / 2 };
}
let miniDrag = false;
mini.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  if (ev.button !== 0 || ev.ctrlKey) return;   // right-click (and Ctrl+click on a Mac) is handled by "contextmenu"
  const t = miniToTile(ev);
  miniDrag = true; mini.setPointerCapture(ev.pointerId); view.lookAt(t.x, t.y);
});
mini.addEventListener("pointermove", (ev) => { if (miniDrag) { const t = miniToTile(ev); view.lookAt(t.x, t.y); } });
mini.addEventListener("pointerup", () => { miniDrag = false; });
mini.addEventListener("contextmenu", (ev) => { ev.preventDefault(); if (paused) return; const t = miniToTile(ev); orderAt(t.x, t.y, null); });

/* ---------- orders ---------- */
const myUnits = () => selected().filter((e) => e.owner === 0 && isUnit(e)).map((e) => e.id);
function startBuild(kind) {
  if (!afford(state.players[0].res, KINDS[kind].cost)) { toast(`Not enough wood for a ${KINDS[kind].name.toLowerCase()}.`); return; }
  buildMode = kind; panelKey = ""; toast(`Click to place the ${KINDS[kind].name.toLowerCase()}. Right-click or Esc cancels.`);
}
function train(b, kind) {
  if (!afford(state.players[0].res, KINDS[kind].cost)) { toast(`Not enough resources for a ${KINDS[kind].name.toLowerCase()}.`); return; }
  cmds.push({ t: "train", id: b.id, kind });
}
// Right-click: on an enemy attack, on berries gather, on a tree chop, on your unfinished building help, else walk.
function orderAt(tx, ty, target) {
  const ids = myUnits();
  if (!ids.length) { toast("Select your units first, then right-click where they should go."); return; }
  if (target && target.owner === 1) { cmds.push({ t: "target", ids, id: target.id }); ui.marks.push({ x: tx, y: ty, t: 0, color: "#e0674f" }); return; }
  if (target && (target.kind === "berries" || target.owner === 0)) { cmds.push({ t: "target", ids, id: target.id }); ui.marks.push({ x: tx, y: ty, t: 0, color: "#e8d9a8" }); return; }
  const ix = Math.floor(tx), iy = Math.floor(ty);
  if (ix >= 0 && iy >= 0 && ix < MAP && iy < MAP && state.wood[idx(ix, iy)]) { cmds.push({ t: "tree", ids, tile: idx(ix, iy) }); ui.marks.push({ x: ix + 0.5, y: iy + 0.5, t: 0, color: "#9be29b" }); return; }
  cmds.push({ t: "move", ids, x: Math.round(tx * U), y: Math.round(ty * U) });
  ui.marks.push({ x: tx, y: ty, t: 0, color: "#f3ead7" });
}

/* ---------- mouse and keyboard ---------- */
const keys = new Set();
let mouse = { x: 0, y: 0, in: false }, down = null;
// Right-click runs on "contextmenu": every way of right-clicking fires it (a mouse's right button, a trackpad's
// two-finger click or tap, Ctrl+click on a Mac), while pointerdown reports some of them as a left click.
canvas.addEventListener("contextmenu", (ev) => {
  ev.preventDefault();
  if (paused) return;
  down = null; ui.box = null;
  if (buildMode) { buildMode = null; ui.ghost = null; panelKey = ""; return; }
  const t = view.toTile(ev.offsetX, ev.offsetY);
  orderAt(t.x, t.y, view.pick(state, ev.offsetX, ev.offsetY, alpha()));
});
canvas.addEventListener("pointermove", (ev) => {
  mouse = { x: ev.offsetX, y: ev.offsetY, in: true };
  if (down && down.button === 0 && !buildMode && Math.hypot(ev.offsetX - down.x, ev.offsetY - down.y) > 6) ui.box = { x0: down.x, y0: down.y, x1: ev.offsetX, y1: ev.offsetY };
  if (down && down.button === 1) { view.cam.x -= (ev.offsetX - down.x) / view.cam.z; view.cam.y -= (ev.offsetY - down.y) / view.cam.z; down.x = ev.offsetX; down.y = ev.offsetY; }
});
canvas.addEventListener("pointerleave", () => { mouse.in = false; });
canvas.addEventListener("pointerdown", (ev) => {
  if (paused) return;
  canvas.focus();
  if (ev.button === 2 || (ev.button === 0 && ev.ctrlKey)) return;   // a right-click: see "contextmenu" above
  canvas.setPointerCapture(ev.pointerId);
  down = { x: ev.offsetX, y: ev.offsetY, button: ev.button };
});
canvas.addEventListener("pointerup", (ev) => {
  if (!down || ev.button !== down.button) return;
  const d = down; down = null;
  if (d.button !== 0 || paused) return;
  if (buildMode) {
    const g = ui.ghost, ids = selected().filter((e) => e.kind === "villager" && e.owner === 0).map((e) => e.id);
    if (g && canPlace(state, buildMode, g.x, g.y) && ids.length) {
      cmds.push({ t: "build", ids, kind: buildMode, x: g.x, y: g.y });
      if (!ev.shiftKey) { buildMode = null; ui.ghost = null; panelKey = ""; }
    } else toast(ids.length ? "Can't build there: it must be on clear ground." : "Select a villager first.");
    return;
  }
  if (ui.box) {
    const units = view.unitsInBox(state, ui.box, alpha()).filter((e) => e.owner === 0);
    if (!ev.shiftKey) ui.sel.clear();
    units.forEach((e) => ui.sel.add(e.id));
    ui.box = null; panelKey = "";
    return;
  }
  const e = view.pick(state, ev.offsetX, ev.offsetY, alpha());
  if (!ev.shiftKey) ui.sel.clear();
  if (e) { if (ev.shiftKey && ui.sel.has(e.id)) ui.sel.delete(e.id); else ui.sel.add(e.id); }
  if (e && e.owner !== 0) { ui.sel.clear(); ui.sel.add(e.id); }
  panelKey = "";
});
canvas.addEventListener("wheel", (ev) => { ev.preventDefault(); view.zoomAt(ev.offsetX, ev.offsetY, ev.deltaY < 0 ? 1.12 : 1 / 1.12); }, { passive: false });
addEventListener("keydown", (ev) => {
  const k = ev.key.toLowerCase();
  if (!$("start").hidden) { if (k === "enter") begin(); return; }
  if (!$("end").hidden) { if (k === "enter") restart(); return; }
  if (k.startsWith("arrow")) ev.preventDefault();
  keys.add(k);
  if (k === "escape") { buildMode = null; ui.ghost = null; ui.sel.clear(); panelKey = ""; }
  const hot = [...document.querySelectorAll("#actions .act")].find((b) => b.dataset.hot === k && !b.disabled);
  if (hot) { hot.click(); return; }
  if (k === "h") homeView();
  if (k === ".") { const v = state.ents.find((e) => e.owner === 0 && e.kind === "villager" && !e.order); if (v) { ui.sel.clear(); ui.sel.add(v.id); view.lookAt(v.x / U, v.y / U); panelKey = ""; } else toast("No idle villagers."); }
  if (k === "s" && myUnits().length) cmds.push({ t: "stop", ids: myUnits() });
});
addEventListener("keyup", (ev) => keys.delete(ev.key.toLowerCase()));
addEventListener("blur", () => keys.clear());
addEventListener("resize", () => view.resize());
$("menuBtn").addEventListener("click", () => { paused = true; $("start").hidden = false; $("startBtn").textContent = "Back to the game"; });
function homeView() { const tc = state.ents.find((e) => e.owner === 0 && e.kind === "tc"); if (tc) view.lookAt(tc.x + 1.5, tc.y + 1.5); }
function scroll(dt) {
  const sp = 700 * dt / view.cam.z;
  let dx = (keys.has("arrowright") ? 1 : 0) - (keys.has("arrowleft") ? 1 : 0), dy = (keys.has("arrowdown") ? 1 : 0) - (keys.has("arrowup") ? 1 : 0);
  if (mouse.in && !down) {   // screen edges
    if (mouse.x < 8) dx = -1; else if (mouse.x > canvas.clientWidth - 8) dx = 1;
    if (mouse.y < 8) dy = -1; else if (mouse.y > canvas.clientHeight - 8) dy = 1;
  }
  view.cam.x += dx * sp; view.cam.y += dy * sp;
  view.clampCam();
}

/* ---------- game loop ---------- */
const dtStep = 1000 / TICK_RATE;
const alpha = () => Math.min(1, acc / dtStep);
function newGame() {
  // The seed may come from outside the rules (the URL or the clock); the rules themselves stay deterministic.
  const seed = Number(new URLSearchParams(location.search).get("seed")) || (Date.now() % 2147483647);
  state = create(seed);
  reported = new Set(); ended = false; acc = 0; last = performance.now(); cmds = []; buildMode = null;
  ui.sel.clear(); ui.marks.length = 0; ui.ghost = null; panelKey = "";
  view.reset(); homeView();
  state.ents.filter((e) => e.owner === 0 && e.kind === "villager").forEach((e) => ui.sel.add(e.id));
}
function begin() {
  $("start").hidden = true; canvas.focus();
  if (state.tick === 0 && paused && !reported.size) sessionStarted(state.rand);
  paused = false; last = performance.now();
}
function restart() { $("end").hidden = true; newGame(); sessionStarted(state.rand); paused = false; canvas.focus(); }
function showEnd() {
  const won = state.winner === 0, st = state.players[0].stats;
  $("endTitle").textContent = won ? "Victory" : "Defeat";
  $("endText").textContent = won ? "Red's last building burned. The realm is yours." : "Your last building burned. Red holds the realm, for now.";
  $("sTime").textContent = fmt(state.tick / TICK_RATE); $("sTrained").textContent = st.trained; $("sKilled").textContent = st.killed; $("sRazed").textContent = st.razed;
  setTimeout(() => { $("end").hidden = false; }, 1200);
}
$("startBtn").addEventListener("click", begin);
$("againBtn").addEventListener("click", restart);

function frame(now) {
  const real = Math.min(now - last, 250); last = now;
  if (!paused && !state.over) {
    acc += real;
    while (acc >= dtStep) {
      view.beforeStep(state);
      step(state, { cmds: cmds.splice(0, 10) });
      acc -= dtStep;
      for (const e of state.events) {
        view.onEvent(e);
        if (e.k === "dead") ui.sel.delete(e.id);
        if (e.k === "built" && e.owner === 0) toast(`${KINDS[e.kind].name} finished.`);
        if (e.k === "trained" && e.owner === 0 && e.kind === "swordsman") toast("Swordsman ready.");
        if (e.k === "dead" && e.owner === 0 && !isUnit(e)) toast(`Your ${KINDS[e.kind].name.toLowerCase()} was destroyed!`);
        if (e.k === "over") showEnd();
      }
      for (const id of reachedMilestones(state)) if (!reported.has(id)) { reported.add(id); milestoneReached(id, state.tick); }
      if (state.over && !ended) { ended = true; sessionEnded(state.score, state.tick); }
    }
  }
  if (!paused) scroll(real / 1000);
  if (buildMode && mouse.in) { const t = view.toTile(mouse.x, mouse.y), k = KINDS[buildMode]; ui.ghost = { kind: buildMode, x: Math.floor(t.x - k.w / 2 + 0.5), y: Math.floor(t.y - k.h / 2 + 0.5) }; }
  view.draw(state, ui, real / 1000, paused ? 1 : alpha());
  renderTop(); renderPanel(); drawMini();
  requestAnimationFrame(frame);
}

view.ready.then(() => { newGame(); $("startBtn").disabled = false; $("startBtn").textContent = "Start the game"; requestAnimationFrame((t) => { last = t; frame(t); }); })
  .catch(() => { $("startBtn").textContent = "Could not load the game art"; });
