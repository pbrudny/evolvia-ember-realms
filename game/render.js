// Draws the state: an isometric map on a 2D canvas, with Ember Realms' baked low-poly sprites (game/art).
// Reads the state, never changes it. Team colours are painted onto each sprite's mask at load time.
import { MAP, U, KINDS, COLORS, canPlace, isUnit, TICK_RATE } from "./sim.js";
import { SCALE, UNITS, OBJECTS } from "./atlas.js";

export const HW = 32, HH = 16;               // half a tile's width and height on screen (a 64 x 32 diamond)
export const iso = (x, y) => ({ x: (x - y) * HW, y: (x + y) * HH });   // tiles -> world pixels
const TS = 32;                               // ground texture: pixels per tile before the isometric squash
const dirOf = (fx, fy) => ((Math.round(Math.atan2(fy, fx) / (Math.PI / 4)) % 8) + 8) % 8;
const hash = (x, y, s = 0) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

function loadImage(src) {
  return new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error("could not load " + src)); i.src = src; });
}
function tinted(mask, color) {
  const c = document.createElement("canvas"); c.width = mask.width; c.height = mask.height;
  const g = c.getContext("2d");
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = "multiply"; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = "destination-in"; g.drawImage(mask, 0, 0);
  return c;
}

export function createView(canvas) {
  const ctx = canvas.getContext("2d");
  const cam = { x: 0, y: 0, z: 1 };
  let dpr = 1, W = 0, H = 0;
  const sheets = {};
  const ready = (async () => {
    for (const [name, a] of [["units", UNITS], ["objects", OBJECTS]]) {
      const [img, mask] = await Promise.all([loadImage(a.image), loadImage(a.mask)]);
      sheets[name] = { img, frames: a.frames, masks: COLORS.map((c) => tinted(mask, c)) };
    }
  })();

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  resize();

  /* ---------- ground (made once per map) ---------- */
  let ground = null, startWood = null;
  function makeGround(s) {
    const c = document.createElement("canvas"); c.width = MAP * TS; c.height = MAP * TS;
    const g = c.getContext("2d"), img = g.createImageData(c.width, c.height), d = img.data;
    for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) {
      const tx = (px / TS) | 0, ty = (py / TS) | 0;
      const big = hash(px >> 5, py >> 5, 3) * 0.6 + hash(px >> 4, py >> 4, 5) * 0.4, fine = hash(px, py, 9);
      const forest = s.wood[ty * MAP + tx] ? 1 : 0;
      let r = 78 + big * 26, gg = 116 + big * 20, b = 46 + big * 8;
      r -= forest * 22; gg -= forest * 30; b -= forest * 10;
      const k = (fine - 0.5) * 14;
      const i = (py * c.width + px) * 4;
      d[i] = r + k; d[i + 1] = gg + k * 1.1; d[i + 2] = b + k * 0.6; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    for (let n = 0; n < MAP * MAP * 2; n++) {   // grass tufts
      const x = hash(n, 1, 21) * c.width, y = hash(n, 2, 22) * c.height;
      g.strokeStyle = "rgba(40,82,30,.5)"; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 1.5, y - 4); g.moveTo(x, y); g.lineTo(x + 1.5, y - 4); g.stroke();
    }
    ground = c; startWood = s.wood.slice();
  }

  /* ---------- effects ---------- */
  const corpses = [], sparks = [];
  function onEvent(e) {
    if (e.k === "dead" && isUnit(e)) corpses.push({ kind: e.kind, owner: e.owner, x: e.x / U, y: e.y / U, d: dirOf(e.fx, e.fy), t: 0 });
    else if (e.k === "dead") for (let i = 0; i < 26; i++) sparks.push(spark(e.x / U + 0.5, e.y / U + 0.5, i % 2 ? "#e0763a" : "#6b625a", 1.6));
    else if (e.k === "hit" && e.building) for (let i = 0; i < 3; i++) sparks.push(spark(e.x / U + 0.5, e.y / U + 0.5, "#c9a774", 0.8));
    else if (e.k === "felled") { const x = e.tile % MAP, y = (e.tile / MAP) | 0; for (let i = 0; i < 10; i++) sparks.push(spark(x + 0.5, y + 0.5, "#5f8a3a", 1)); }
  }
  function spark(x, y, color, power) {
    const p = iso(x, y), a = Math.random() * Math.PI * 2;
    return { x: p.x, y: p.y - 14, vx: Math.cos(a) * 30 * power, vy: -40 - Math.random() * 50 * power, color, life: 0.7 + Math.random() * 0.5 };
  }

  /* ---------- sprites ---------- */
  function sprite(sheet, name, x, y, owner = -1, alpha = 1) {
    const sh = sheets[sheet], f = sh && sh.frames[name];
    if (!f) return false;
    const [fx, fy, w, h, ax, ay, hm] = f;
    const dx = x - ax / SCALE, dy = y - ay / SCALE, dw = w / SCALE, dh = h / SCALE;
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(sh.img, fx, fy, w, h, dx, dy, dw, dh);
    if (hm && owner >= 0) ctx.drawImage(sh.masks[owner], fx, fy, w, h, dx, dy, dw, dh);
    if (alpha !== 1) ctx.globalAlpha = 1;
    return true;
  }
  function diamond(x, y, w, h, stroke, fill) {
    const pts = [iso(x, y), iso(x + w, y), iso(x + w, y + h), iso(x, y + h)];
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2 / cam.z; ctx.stroke(); }
  }
  function bar(x, y, frac, owner) {
    const w = 30;
    ctx.fillStyle = "rgba(20,14,8,.75)"; ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
    ctx.fillStyle = frac > 0.5 ? (owner === 0 ? "#7dd3a0" : "#f08a6a") : frac > 0.25 ? "#e8b64c" : "#e0674f";
    ctx.fillRect(x - w / 2, y, w * Math.max(0, frac), 3);
  }

  /* ---------- per-frame drawing ---------- */
  const prev = new Map();   // unit id -> position before the last step, for smooth movement between steps
  function beforeStep(s) { prev.clear(); for (const e of s.ents) if (isUnit(e)) prev.set(e.id, [e.x, e.y]); }
  function unitPos(e, alpha) {
    const p = prev.get(e.id);
    if (!p) return { x: e.x / U, y: e.y / U };
    return { x: (p[0] + (e.x - p[0]) * alpha) / U, y: (p[1] + (e.y - p[1]) * alpha) / U };
  }

  let time = 0;
  function draw(s, ui, dt, alpha) {
    time += dt;
    if (!ground) makeGround(s);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#1a140c"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const z = cam.z * dpr;
    ctx.setTransform(z, 0, 0, z, -cam.x * z, -cam.y * z);
    ctx.imageSmoothingEnabled = true;

    // ground, squashed into the isometric diamond
    ctx.save(); ctx.transform(HW / TS, HH / TS, -HW / TS, HH / TS, 0, 0); ctx.drawImage(ground, 0, 0); ctx.restore();
    diamond(0, 0, MAP, MAP, "#2a1f12");

    // what is visible, sorted back to front
    const view = { x0: cam.x - 120, y0: cam.y - 160, x1: cam.x + W / cam.z + 120, y1: cam.y + H / cam.z + 160 };
    const onScreen = (p) => p.x > view.x0 && p.x < view.x1 && p.y > view.y0 && p.y < view.y1;
    const list = [];
    for (let i = 0; i < MAP * MAP; i++) {
      if (!startWood[i]) continue;
      const x = i % MAP, y = (i / MAP) | 0, p = iso(x + 0.5 + (hash(y, x) - 0.5) * 0.3, y + 0.5 + (hash(x + 7, y) - 0.5) * 0.3);
      if (onScreen(p)) list.push({ d: x + y + (s.wood[i] ? 1 : 0.4), f: () => sprite("objects", s.wood[i] ? `tree${(hash(x, y) * 8) | 0}` : "stump", p.x, p.y) });
    }
    for (const e of s.ents) {
      const k = KINDS[e.kind];
      if (isUnit(e)) {
        const q = unitPos(e, alpha), p = iso(q.x, q.y);
        if (!onScreen(p)) continue;
        list.push({ d: q.x + q.y, f: () => drawUnit(e, p, ui) });
      } else {
        const p = iso(e.x + k.w / 2, e.y + k.h / 2);
        if (!onScreen(p)) continue;
        list.push({ d: e.x + e.y + (k.w + k.h) / 2, f: () => drawBuilding(s, e, k, p, ui) });
      }
    }
    for (const c of corpses) {
      const p = iso(c.x, c.y), fi = Math.min(5, Math.floor(c.t * 9)), a = c.t < 3 ? 1 : Math.max(0, 1 - (c.t - 3));
      list.push({ d: c.x + c.y - 0.3, f: () => sprite("units", `${c.kind}_death_${c.d}_${fi}`, p.x, p.y, c.owner, a) });
    }
    list.sort((a, b) => a.d - b.d);
    for (const it of list) it.f();
    for (let i = corpses.length - 1; i >= 0; i--) { corpses[i].t += dt; if (corpses[i].t > 4) corpses.splice(i, 1); }

    // building ghost while placing
    if (ui.ghost) {
      const k = KINDS[ui.ghost.kind], ok = canPlace(s, ui.ghost.kind, ui.ghost.x, ui.ghost.y);
      diamond(ui.ghost.x, ui.ghost.y, k.w, k.h, ok ? "#9be29b" : "#f08a6a", ok ? "rgba(120,220,120,.25)" : "rgba(240,110,90,.3)");
      const p = iso(ui.ghost.x + k.w / 2, ui.ghost.y + k.h / 2);
      sprite("objects", ui.ghost.kind, p.x, p.y, 0, 0.55);
    }
    // move / attack markers
    for (let i = ui.marks.length - 1; i >= 0; i--) {
      const m = ui.marks[i]; m.t += dt;
      if (m.t > 0.6) { ui.marks.splice(i, 1); continue; }
      const p = iso(m.x, m.y), r = 10 * (1 - m.t / 0.6) + 4;
      ctx.strokeStyle = m.color; ctx.lineWidth = 2 / cam.z;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 1.6, r * 0.8, 0, 0, Math.PI * 2); ctx.stroke();
    }
    // sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i]; p.life -= dt; p.vy += 160 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, p.life * 2); ctx.fillStyle = p.color; ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3); ctx.globalAlpha = 1;
    }
    // drag box (screen space)
    if (ui.box) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { x0, y0, x1, y1 } = ui.box;
      ctx.fillStyle = "rgba(243,234,215,.12)"; ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeStyle = "#f3ead7"; ctx.lineWidth = 1; ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
  }

  function drawUnit(e, p, ui) {
    const selected = ui.sel.has(e.id);
    ctx.fillStyle = "rgba(0,0,0,.22)"; ctx.beginPath(); ctx.ellipse(p.x, p.y, 9, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    if (selected) { ctx.strokeStyle = e.owner === 0 ? "#f3ead7" : "#e0674f"; ctx.lineWidth = 1.6 / cam.z; ctx.beginPath(); ctx.ellipse(p.x, p.y, 12, 6, 0, 0, Math.PI * 2); ctx.stroke(); }
    const d = dirOf(e.fx, e.fy);
    let anim = "idle", n = 1, fps = 1;
    if (e.anim === "walk") { anim = "walk"; n = 8; fps = 11; }
    else if (e.anim === "attack") { anim = "attack"; n = 6; fps = 6; }
    else if (e.anim === "work") { anim = e.kind === "villager" ? "work" : "attack"; n = 6; fps = 7; }
    const fi = Math.floor(time * fps + e.id * 0.37) % n;
    sprite("units", `${e.kind}_${anim}_${d}_${fi}`, p.x, p.y, e.owner);
    if (e.carry && e.carry.n > 0) { ctx.fillStyle = e.carry.type === "food" ? "#c0392b" : "#8a5a2b"; ctx.fillRect(p.x + 6, p.y - 20, 5, 5); }
    const max = KINDS[e.kind].hp;
    if (selected || e.hp < max) bar(p.x, p.y - 44, e.hp / max, e.owner);
  }
  function drawBuilding(s, e, k, p, ui) {
    const selected = ui.sel.has(e.id);
    if (e.kind === "berries") {
      sprite("objects", `berries${e.amount > 130 ? 2 : e.amount > 60 ? 1 : 0}`, p.x, p.y);
      if (selected) diamond(e.x, e.y, 1, 1, "#e8b64c");
      return;
    }
    if (selected) diamond(e.x, e.y, k.w, k.h, e.owner === 0 ? "#f3ead7" : "#e0674f");
    const built = e.done ? 1 : e.prog / k.time;
    if (built >= 1) sprite("objects", e.kind, p.x, p.y, e.owner);
    else if (built > 0.5) sprite("objects", e.kind, p.x, p.y, e.owner, 0.45 + built * 0.4);
    else sprite("objects", k.w === 3 ? "found3" : "found2", p.x, p.y, e.owner);
    if (selected || e.hp < k.hp || !e.done) bar(p.x, p.y - 30 - k.h * 14, e.done ? e.hp / k.hp : built, e.owner);
    if (e.done && e.queue.length && e.owner === 0) {   // training progress
      const t = KINDS[e.queue[0]].time;
      ctx.fillStyle = "rgba(20,14,8,.75)"; ctx.fillRect(p.x - 16, p.y - 24 - k.h * 14, 32, 4);
      ctx.fillStyle = "#e8d9a8"; ctx.fillRect(p.x - 15, p.y - 23 - k.h * 14, 30 * Math.min(1, e.qprog / t), 2);
    }
  }

  /* ---------- picking and camera ---------- */
  // screen px -> tile coordinates (floats)
  function toTile(px, py) {
    const wx = px / cam.z + cam.x, wy = py / cam.z + cam.y;
    return { x: (wx / HW + wy / HH) / 2, y: (wy / HH - wx / HW) / 2 };
  }
  function toScreen(tx, ty) { const p = iso(tx, ty); return { x: (p.x - cam.x) * cam.z, y: (p.y - cam.y) * cam.z }; }
  // The entity under a screen point: units by their sprite, buildings and berries by their tiles.
  function pick(s, px, py, alpha) {
    let best = null, bd = 22 * 22;
    for (const e of s.ents) {
      if (!isUnit(e)) continue;
      const q = unitPos(e, alpha), sp = toScreen(q.x, q.y), dx = sp.x - px, dy = sp.y - 18 * cam.z - py;
      const d = dx * dx + dy * dy * 0.6;
      if (d < bd * cam.z * cam.z) { bd = d / (cam.z * cam.z); best = e; }
    }
    if (best) return best;
    const t = toTile(px, py), tx = Math.floor(t.x), ty = Math.floor(t.y);
    for (const e of s.ents) { const k = KINDS[e.kind]; if (!isUnit(e) && tx >= e.x && tx < e.x + k.w && ty >= e.y && ty < e.y + k.h) return e; }
    return null;
  }
  function unitsInBox(s, box, alpha) {
    const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
    return s.ents.filter((e) => { if (!isUnit(e)) return false; const q = unitPos(e, alpha), p = toScreen(q.x, q.y); return p.x >= x0 && p.x <= x1 && p.y - 14 * cam.z >= y0 - 14 && p.y - 14 * cam.z <= y1; });
  }
  function lookAt(tx, ty) { const p = iso(tx, ty); cam.x = p.x - W / 2 / cam.z; cam.y = p.y - H / 2 / cam.z; }
  function clampCam() {
    const minX = iso(0, MAP).x - W / cam.z / 2, maxX = iso(MAP, 0).x - W / cam.z / 2;
    cam.x = Math.max(minX, Math.min(maxX, cam.x)); cam.y = Math.max(-H / cam.z / 2, Math.min(iso(MAP, MAP).y - H / cam.z / 2, cam.y));
  }
  function zoomAt(px, py, f) {
    const before = toTile(px, py);
    cam.z = Math.max(0.5, Math.min(2, cam.z * f));
    const after = toTile(px, py), a = iso(before.x, before.y), b = iso(after.x, after.y);
    cam.x += a.x - b.x; cam.y += a.y - b.y;
  }
  function reset() { ground = null; corpses.length = 0; sparks.length = 0; prev.clear(); }

  return { ready, cam, resize, draw, beforeStep, onEvent, toTile, pick, unitsInBox, lookAt, clampCam, zoomAt, reset, stepSeconds: 1 / TICK_RATE };
}
