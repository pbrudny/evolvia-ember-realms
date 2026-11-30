// All game rules live here. This file is the contract between the game and the Evolvia platform:
//   create(seed) -> state, step(state, input) -> state, hash(state) -> string, milestones, reachedMilestones(state)
// Rules (see constitution.md): deterministic only. Use the seeded random generator below (next(s)),
// integers for positions and speeds, no Math.random(), no clock, no timers, no network, no DOM.
//
// Game "Ember Realms: First Fire", the smallest version of the Ember Realms RTS. You (blue, player 0) against one
// computer player (red, player 1) on a 32 x 32 tile map. Villagers gather food (berry bushes) and wood (trees),
// build houses (+5 population) and a barracks, which trains swordsmen. A player with no buildings left is out.
//
// Units: tiles are 1000 units wide ("milli-tiles"). Unit positions are integers in milli-tiles, buildings and
// resources sit on whole tiles (x, y = top-left tile). 10 steps per second. Times are in steps.

export const TICK_RATE = 10;
export const MAP = 32;
export const U = 1000;
export const MAX_POP = 40;
export const CARRY = 10;          // a villager carries up to 10 of a resource
export const GATHER_TICKS = 8;    // one unit of food or wood every 0.8 s
export const TREE_WOOD = 100;
export const SIGHT = 6000;        // soldiers notice enemies this close (milli-tiles)
export const COLORS = ["#3b82f6", "#ef4444"];
export const NAMES = ["You", "Red"];

export const KINDS = {
  villager:  { type: "unit", name: "Villager", hp: 25, atk: 3, vsBuilding: 3, cd: 15, speed: 230, cost: { food: 50 }, time: 100 },
  swordsman: { type: "unit", name: "Swordsman", hp: 60, atk: 8, vsBuilding: 20, cd: 12, speed: 200, cost: { food: 40, wood: 40 }, time: 120 },
  tc:        { type: "building", name: "Town Centre", w: 3, h: 3, hp: 700, pop: 5, trains: ["villager"], drop: true },
  house:     { type: "building", name: "House", w: 2, h: 2, hp: 250, pop: 5, cost: { wood: 30 }, time: 100 },
  barracks:  { type: "building", name: "Barracks", w: 3, h: 3, hp: 500, cost: { wood: 120 }, time: 200, trains: ["swordsman"] },
  berries:   { type: "resource", name: "Berry bush", w: 1, h: 1, amount: 200, res: "food" },
};
export const BUILDABLE = ["house", "barracks"];
const UNIT_REACH = 1100;      // melee reach between unit centres
const BUILDING_REACH = 800;   // melee reach from a unit centre to a building's edge

// Goals the platform knows about. Reaching one unlocks "What if…?" suggestions for this version.
// minSeconds: the platform rejects a milestone reached faster than this after the session starts.
// Keep it at about half of the bot's fastest time (the gates check this), so a fast human is never rejected.
export const milestones = [
  { id: "barracks", name: "Build a barracks", minSeconds: 20 },
  { id: "army", name: "Train 5 swordsmen", minSeconds: 55 },
  { id: "victory", name: "Burn every enemy building", minSeconds: 60 },
];

export function reachedMilestones(s) {
  const ids = [];
  if (s.ents.some((e) => e.owner === 0 && e.kind === "barracks" && e.done) || s.players[0].stats.barracks) ids.push("barracks");
  if (s.players[0].stats.soldiers >= 5) ids.push("army");
  if (s.over && s.winner === 0) ids.push("victory");
  return ids;
}

// Seeded random generator (mulberry32). Its whole state is s.rand, so a state copy replays exactly.
export function next(s) {
  s.rand = (s.rand + 0x6d2b79f5) >>> 0;
  let t = s.rand;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const randInt = (s, lo, hi) => lo + Math.floor(next(s) * (hi - lo + 1));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const isqrt = (v) => Math.round(Math.sqrt(v));
const tr = Math.trunc;

/* ---------- helpers ---------- */
export const idx = (x, y) => y * MAP + x;
export const inside = (x, y) => x >= 0 && y >= 0 && x < MAP && y < MAP;
export const isUnit = (e) => KINDS[e.kind].type === "unit";
export const isBuilding = (e) => KINDS[e.kind].type === "building";
export const get = (s, id) => s.ents.find((e) => e.id === id) || null;
export const passable = (s, i) => s.occ[i] === 0 && s.wood[i] === 0;
const tileOf = (v) => clamp(Math.floor(v / U), 0, MAP - 1);
const centre = (t) => t * U + U / 2;
function rectOf(e) { const k = KINDS[e.kind]; return { x0: e.x * U, y0: e.y * U, x1: (e.x + k.w) * U, y1: (e.y + k.h) * U }; }
export function distToRect(px, py, r) {
  const dx = Math.max(r.x0 - px, 0, px - r.x1), dy = Math.max(r.y0 - py, 0, py - r.y1);
  return isqrt(dx * dx + dy * dy);
}
// Distance from a unit to any entity (its centre for units, its edge for buildings and resources).
function reach(u, t) {
  if (isUnit(t)) return isqrt((t.x - u.x) ** 2 + (t.y - u.y) ** 2);
  return distToRect(u.x, u.y, rectOf(t));
}
export const popOf = (s, pid) => s.ents.filter((e) => e.owner === pid && isUnit(e)).length;
export const popCap = (s, pid) => Math.min(MAX_POP, s.ents.reduce((n, e) => n + (e.owner === pid && e.done ? KINDS[e.kind].pop || 0 : 0), 0));
export const afford = (res, cost = {}) => Object.entries(cost).every(([k, v]) => (res[k] || 0) >= v);
const pay = (res, cost = {}) => { for (const [k, v] of Object.entries(cost)) res[k] -= v; };
const enemies = (a, b) => a >= 0 && b >= 0 && a !== b;

export function canPlace(s, kind, x, y) {
  const k = KINDS[kind];
  if (!k || k.type !== "building" || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  for (let j = y; j < y + k.h; j++) for (let i = x; i < x + k.w; i++) if (!inside(i, j) || !passable(s, idx(i, j))) return false;
  return true;
}

/* ---------- the map ---------- */
export function create(seed = 1) {
  const s = {
    tick: 0, rand: seed >>> 0, over: false, winner: null, score: 0, nextId: 1,
    wood: new Array(MAP * MAP).fill(0), occ: new Array(MAP * MAP).fill(0), ents: [],
    players: [0, 1].map((id) => ({ id, res: { food: 200, wood: 200 }, alive: true, stats: { trained: 0, soldiers: 0, killed: 0, razed: 0, barracks: 0, gathered: 0 } })),
    events: [],
  };
  const mirror = (x, y) => [MAP - 1 - x, MAP - 1 - y];
  const homeClear = (x, y) => Math.min((x - 5) ** 2 + (y - 5) ** 2, (x - 26) ** 2 + (y - 26) ** 2) < 49;
  const tree = (x, y) => {
    if (!inside(x, y) || homeClear(x, y)) return;
    s.wood[idx(x, y)] = TREE_WOOD; const [mx, my] = mirror(x, y); s.wood[idx(mx, my)] = TREE_WOOD;
  };
  const blob = (cx, cy, r) => { for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r + randInt(s, 0, 1)) tree(x, y); };
  // a wood line behind each base, then random groves (mirrored, so both sides get the same map)
  blob(12, 2, 2); blob(2, 12, 2); blob(13, 11, 1);
  for (let n = 0; n < 7; n++) { const x = randInt(s, 0, MAP - 1), y = randInt(s, 0, MAP - 1); if (x + y < MAP - 3) blob(x, y, randInt(s, 1, 2)); }
  for (let p = 0; p < 2; p++) {
    const at = (x, y, w = 1) => (p === 0 ? [x, y] : [MAP - x - w, MAP - y - w]);
    const [tx, ty] = at(4, 4, 3);
    addBuilding(s, p, "tc", tx, ty, true);
    for (const [bx, by] of [[9, 5], [10, 5], [9, 6], [10, 6], [10, 7], [9, 8], [11, 8], [10, 9]]) { const [x, y] = at(bx, by); addEnt(s, { kind: "berries", owner: -1, x, y, amount: KINDS.berries.amount }, true); }
    for (const [vx, vy] of [[7, 4], [7, 5], [7, 6]]) { const [x, y] = at(vx, vy); addUnit(s, p, "villager", centre(x), centre(y)); }
  }
  return s;
}
function addEnt(s, e, block) {
  e.id = s.nextId++; s.ents.push(e);
  if (block) { const k = KINDS[e.kind]; for (let j = 0; j < k.h; j++) for (let i = 0; i < k.w; i++) s.occ[idx(e.x + i, e.y + j)] = e.id; }
  return e;
}
function addBuilding(s, owner, kind, x, y, done) {
  return addEnt(s, { kind, owner, x, y, hp: KINDS[kind].hp, done: !!done, prog: done ? KINDS[kind].time || 0 : 0, queue: [], qprog: 0, lastHitBy: -1 }, true);
}
function addUnit(s, owner, kind, x, y) {
  return addEnt(s, { kind, owner, x, y, hp: KINDS[kind].hp, order: null, path: null, pathKey: "", repath: 0, cool: 0, gt: 0, carry: null, fx: 1, fy: 1, anim: "idle", lastHitBy: -1 }, false);
}

/* ---------- path finding: breadth-first on tiles, 8 directions, no corner cutting ---------- */
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
// Tiles from the unit to the first tile where goal(x, y) is true (the unit's own tile excluded). null: no way.
export function findPath(s, fromX, fromY, goal) {
  const start = idx(fromX, fromY);
  if (goal(fromX, fromY)) return [];
  const prev = new Int16Array(MAP * MAP).fill(-1), q = new Int16Array(MAP * MAP);
  let h = 0, t = 0; prev[start] = start; q[t++] = start;
  while (h < t) {
    const c = q[h++], cx = c % MAP, cy = (c / MAP) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inside(nx, ny)) continue;
      const n = idx(nx, ny);
      if (prev[n] !== -1 || !passable(s, n)) continue;
      if (dx && dy && (!passable(s, idx(cx + dx, cy)) || !passable(s, idx(cx, cy + dy)))) continue;
      prev[n] = c;
      if (goal(nx, ny)) { const path = []; for (let k = n; k !== start; k = prev[k]) path.push(k); return path.reverse(); }
      q[t++] = n;
    }
  }
  return null;
}
const nextToRect = (x0, y0, w, h) => (x, y) => x >= x0 - 1 && x <= x0 + w && y >= y0 - 1 && y <= y0 + h && !(x >= x0 && x < x0 + w && y >= y0 && y < y0 + h);
function goalFor(s, u, target) {
  if (target.tile !== undefined) { const tx = target.tile % MAP, ty = (target.tile / MAP) | 0; return { key: `t${target.tile}`, fn: nextToRect(tx, ty, 1, 1) }; }
  if (target.point) {
    const tx = tileOf(target.point.x), ty = tileOf(target.point.y);
    if (passable(s, idx(tx, ty))) return { key: `p${tx},${ty}`, fn: (x, y) => x === tx && y === ty };
    return { key: `p${tx},${ty}`, fn: nextToRect(tx, ty, 1, 1) };
  }
  const e = target.ent;
  if (isUnit(e)) { const tx = tileOf(e.x), ty = tileOf(e.y); return { key: `u${e.id}:${tx},${ty}`, fn: (x, y) => Math.abs(x - tx) <= 1 && Math.abs(y - ty) <= 1 }; }
  const k = KINDS[e.kind];
  return { key: `e${e.id}`, fn: nextToRect(e.x, e.y, k.w, k.h) };
}
// Moves u one step towards target ({point}, {tile} or {ent}). Returns true when the path is used up.
function walk(s, u, target) {
  const g = goalFor(s, u, target);
  if (u.repath > 0) u.repath--;
  const stale = u.path && u.path.length && !passable(s, u.path[0]);
  if (!u.path || u.pathKey !== g.key || stale || (target.ent && isUnit(target.ent) && u.repath <= 0)) {
    u.path = findPath(s, tileOf(u.x), tileOf(u.y), g.fn); u.pathKey = g.key; u.repath = 10;
    if (!u.path) return true;   // no way there: give up quietly
  }
  let budget = KINDS[u.kind].speed;
  while (budget > 0 && u.path.length) {
    const n = u.path[0], tx = centre(n % MAP), ty = centre((n / MAP) | 0);
    const dx = tx - u.x, dy = ty - u.y, d = isqrt(dx * dx + dy * dy);
    if (d) { u.fx = dx; u.fy = dy; }
    if (d <= budget) { u.x = tx; u.y = ty; budget -= d; u.path.shift(); }
    else { u.x += tr(dx * budget / d); u.y += tr(dy * budget / d); budget = 0; }
  }
  u.anim = "walk";
  return u.path.length === 0;
}
function stepTowards(u, x, y) {
  const dx = x - u.x, dy = y - u.y, d = isqrt(dx * dx + dy * dy), sp = KINDS[u.kind].speed;
  if (d) { u.fx = dx; u.fy = dy; }
  if (d <= sp) { u.x = x; u.y = y; return true; }
  u.x += tr(dx * sp / d); u.y += tr(dy * sp / d); u.anim = "walk";
  return false;
}

/* ---------- commands: the only way players (and the computer) act ---------- */
// { t: "move", ids, x, y }          walk there (x, y in milli-tiles)
// { t: "target", ids, id }          right-click on something: attack an enemy, gather berries, help build
// { t: "tree", ids, tile }          villagers chop the tree on that tile
// { t: "build", ids, kind, x, y }   place a house or barracks (top-left tile x, y); the villagers build it
// { t: "train", id, kind }          queue a villager (Town Centre) or a swordsman (Barracks)
// { t: "stop", ids }
export function command(s, pid, c) {
  if (!c || typeof c !== "object" || s.over) return false;
  const ids = Array.isArray(c.ids) ? c.ids.slice(0, 60) : [];
  const units = ids.map((id) => get(s, id)).filter((e) => e && e.owner === pid && isUnit(e));
  const order = (u, o) => { u.order = o; u.path = null; u.pathKey = ""; };
  const me = s.players[pid];
  if (c.t === "move") {
    const x = clamp(tr(Number(c.x) || 0), 0, MAP * U - 1), y = clamp(tr(Number(c.y) || 0), 0, MAP * U - 1);
    units.forEach((u, i) => {   // a loose square so the group does not stack on one point
      const ox = ((i % 3) - 1) * 450, oy = ((tr(i / 3) % 3) - 1) * 450;
      order(u, { t: "move", x: clamp(x + (i ? ox : 0), 0, MAP * U - 1), y: clamp(y + (i ? oy : 0), 0, MAP * U - 1) });
    });
    return units.length > 0;
  }
  if (c.t === "stop") { units.forEach((u) => order(u, null)); return units.length > 0; }
  if (c.t === "target") {
    const t = get(s, c.id);
    if (!t) return false;
    for (const u of units) {
      if (enemies(u.owner, t.owner)) order(u, { t: "attack", id: t.id });
      else if (u.kind === "villager" && t.kind === "berries") order(u, { t: "gather", id: t.id, res: "food" });
      else if (u.kind === "villager" && t.owner === pid && isBuilding(t) && !t.done) order(u, { t: "build", id: t.id });
      else if (u.kind === "villager" && t.owner === pid && KINDS[t.kind].drop && u.carry) order(u, { t: "gather", res: u.carry.type, deliver: true });
      else order(u, { t: "move", x: isUnit(t) ? t.x : centre(t.x), y: isUnit(t) ? t.y : centre(t.y) });
    }
    return units.length > 0;
  }
  if (c.t === "tree") {
    const i = tr(Number(c.tile));
    if (!(i >= 0 && i < MAP * MAP) || !s.wood[i]) return false;
    for (const u of units) order(u, u.kind === "villager" ? { t: "gather", tile: i, res: "wood" } : { t: "move", x: centre(i % MAP), y: centre(tr(i / MAP)) });
    return units.length > 0;
  }
  if (c.t === "build") {
    const builders = units.filter((u) => u.kind === "villager");
    const k = KINDS[c.kind];
    if (!builders.length || !BUILDABLE.includes(c.kind) || !canPlace(s, c.kind, c.x, c.y) || !afford(me.res, k.cost)) return false;
    pay(me.res, k.cost);
    const b = addBuilding(s, pid, c.kind, c.x, c.y, false);
    nudge(s);
    builders.forEach((u) => order(u, { t: "build", id: b.id }));
    s.events.push({ k: "placed", id: b.id, owner: pid });
    return true;
  }
  if (c.t === "train") {
    const b = get(s, c.id), k = KINDS[c.kind];
    if (!b || b.owner !== pid || !b.done || !(KINDS[b.kind].trains || []).includes(c.kind) || b.queue.length >= 5 || !afford(me.res, k.cost)) return false;
    pay(me.res, k.cost); b.queue.push(c.kind);
    return true;
  }
  return false;
}
// Units standing where a building was just placed step out to the nearest free tile.
function nudge(s) {
  for (const u of s.ents) {
    if (!isUnit(u) || passable(s, idx(tileOf(u.x), tileOf(u.y)))) continue;
    const p = findPathAny(s, tileOf(u.x), tileOf(u.y));
    if (p !== null) { u.x = centre(p % MAP); u.y = centre((p / MAP) | 0); u.path = null; }
  }
}
function findPathAny(s, x0, y0) { // nearest passable tile by rings
  for (let r = 1; r < MAP; r++) for (let y = y0 - r; y <= y0 + r; y++) for (let x = x0 - r; x <= x0 + r; x++) {
    if ((Math.abs(x - x0) === r || Math.abs(y - y0) === r) && inside(x, y) && passable(s, idx(x, y))) return idx(x, y);
  }
  return null;
}

/* ---------- units ---------- */
function hit(s, u, t) {
  const k = KINDS[u.kind], dmg = isUnit(t) ? k.atk : k.vsBuilding;
  t.hp -= dmg; t.lastHitBy = u.owner; u.cool = k.cd;
  if (isUnit(t) && t.kind === "swordsman" && !t.order) t.order = { t: "attack", id: u.id };   // soldiers hit back
  s.events.push({ k: "hit", x: isUnit(t) ? t.x : centre(t.x), y: isUnit(t) ? t.y : centre(t.y), building: isBuilding(t) });
}
function nearestDrop(s, u) {
  let best = null, bd = Infinity;
  for (const e of s.ents) if (e.owner === u.owner && e.done && KINDS[e.kind].drop) { const d = distToRect(u.x, u.y, rectOf(e)); if (d < bd) { bd = d; best = e; } }
  return best;
}
export function nearestResource(s, x, y, res, maxDist = 9000) {
  let best = null, bd = maxDist * maxDist;
  if (res === "food") {
    for (const e of s.ents) if (e.kind === "berries" && e.amount > 0) { const d = (centre(e.x) - x) ** 2 + (centre(e.y) - y) ** 2; if (d < bd) { bd = d; best = { id: e.id }; } }
  } else {
    for (let i = 0; i < MAP * MAP; i++) if (s.wood[i] > 0) { const d = (centre(i % MAP) - x) ** 2 + (centre((i / MAP) | 0) - y) ** 2; if (d < bd) { bd = d; best = { tile: i }; } }
  }
  return best;
}
function autoTarget(s, u) {
  let best = null, bd = SIGHT;
  for (const e of s.ents) {
    if (!enemies(u.owner, e.owner) || e.hp <= 0) continue;
    const d = reach(u, e) + (isUnit(e) ? 0 : 1500);   // prefer units over buildings
    if (d < bd) { bd = d; best = e; }
  }
  if (best) { u.order = { t: "attack", id: best.id }; u.path = null; }
}
function updateUnit(s, u) {
  if (u.cool > 0) u.cool--;
  u.anim = "idle";
  const o = u.order;
  if (!o) { if (u.kind === "swordsman" && (s.tick + u.id) % 5 === 0) autoTarget(s, u); return; }
  if (o.t === "move") {
    if (walk(s, u, { point: o })) { if (!passable(s, idx(tileOf(o.x), tileOf(o.y))) || stepTowards(u, o.x, o.y)) u.order = null; }
    return;
  }
  if (o.t === "attack") {
    const t = get(s, o.id);
    if (!t || t.hp <= 0) { u.order = null; return; }
    const r = reach(u, t), inRange = isUnit(t) ? r <= UNIT_REACH : r <= BUILDING_REACH;
    if (inRange) {
      u.anim = "attack"; u.path = null;
      const tx = isUnit(t) ? t.x : centre(t.x) + (KINDS[t.kind].w - 1) * U / 2, ty = isUnit(t) ? t.y : centre(t.y) + (KINDS[t.kind].h - 1) * U / 2;
      if (tx !== u.x || ty !== u.y) { u.fx = tx - u.x; u.fy = ty - u.y; }
      if (u.cool <= 0) hit(s, u, t);
    } else if (walk(s, u, { ent: t }) && isUnit(t)) stepTowards(u, t.x, t.y);
    return;
  }
  if (o.t === "build") {
    const b = get(s, o.id);
    if (!b || b.done) { u.order = null; if (b && u.kind === "villager") backToWork(s, u); return; }
    if (distToRect(u.x, u.y, rectOf(b)) <= BUILDING_REACH) {
      u.anim = "work"; u.path = null; u.fx = centre(b.x) - u.x; u.fy = centre(b.y) - u.y;
      if (++b.prog >= KINDS[b.kind].time) {
        b.done = true;
        if (b.kind === "barracks") s.players[b.owner].stats.barracks++;
        s.events.push({ k: "built", id: b.id, owner: b.owner, kind: b.kind });
      }
    } else walk(s, u, { ent: b });
    return;
  }
  if (o.t === "gather") gather(s, u, o);
}
// Which resource a free villager should gather: the one with fewer workers and less in stock (food on a tie).
export function neededRes(s, pid) {
  let food = 0, wood = 0;
  for (const v of s.ents) if (v.owner === pid && v.kind === "villager" && v.order?.t === "gather") { if (v.order.res === "food") food++; else wood++; }
  const r = s.players[pid].res;
  return food * 100 + r.food <= wood * 100 + r.wood ? "food" : "wood";
}
// After building or being trained, a villager goes to gather what is needed most.
function backToWork(s, u) {
  const want = neededRes(s, u.owner);
  const t = nearestResource(s, u.x, u.y, want, 40000) || nearestResource(s, u.x, u.y, want === "food" ? "wood" : "food", 40000);
  if (t) u.order = { t: "gather", res: t.tile !== undefined ? "wood" : "food", ...t };
}
function gather(s, u, o) {
  const full = u.carry && (u.carry.n >= CARRY || u.carry.type !== o.res);
  if (full || o.deliver) {
    const d = nearestDrop(s, u);
    if (!d) { u.order = null; return; }
    if (distToRect(u.x, u.y, rectOf(d)) <= BUILDING_REACH) {
      if (u.carry) { s.players[u.owner].res[u.carry.type] += u.carry.n; s.players[u.owner].stats.gathered += u.carry.n; s.events.push({ k: "drop", owner: u.owner, type: u.carry.type, n: u.carry.n }); }
      u.carry = null; o.deliver = false; u.path = null;
      if (o.id === undefined && o.tile === undefined) { const t = nearestResource(s, u.x, u.y, o.res); if (t) Object.assign(o, t); else u.order = null; }
    } else walk(s, u, { ent: d });
    return;
  }
  // the resource still there? if not, find the closest one of the same kind
  let berries = o.id !== undefined ? get(s, o.id) : null;
  const gone = o.tile !== undefined ? !s.wood[o.tile] : !berries || berries.amount <= 0;
  if (gone) {
    delete o.id; delete o.tile; u.path = null;
    const t = nearestResource(s, u.x, u.y, o.res);
    if (t) Object.assign(o, t);
    else if (u.carry) o.deliver = true;
    else u.order = null;
    return;
  }
  const r = o.tile !== undefined ? distToRect(u.x, u.y, { x0: (o.tile % MAP) * U, y0: tr(o.tile / MAP) * U, x1: (o.tile % MAP + 1) * U, y1: (tr(o.tile / MAP) + 1) * U }) : distToRect(u.x, u.y, rectOf(berries));
  if (r <= BUILDING_REACH) {
    u.anim = "work"; u.path = null;
    const tx = o.tile !== undefined ? centre(o.tile % MAP) : centre(berries.x), ty = o.tile !== undefined ? centre(tr(o.tile / MAP)) : centre(berries.y);
    if (tx !== u.x || ty !== u.y) { u.fx = tx - u.x; u.fy = ty - u.y; }
    if (++u.gt >= GATHER_TICKS) {
      u.gt = 0;
      if (o.tile !== undefined) { s.wood[o.tile]--; if (!s.wood[o.tile]) s.events.push({ k: "felled", tile: o.tile }); }
      else berries.amount--;
      u.carry = { type: o.res, n: (u.carry ? u.carry.n : 0) + 1 };
    }
  } else walk(s, u, o.tile !== undefined ? { tile: o.tile } : { ent: berries });
}

/* ---------- buildings ---------- */
function freeTileNear(s, b) {
  const k = KINDS[b.kind];
  for (let r = 1; r < 6; r++) for (let y = b.y - r; y < b.y + k.h + r; y++) for (let x = b.x - r; x < b.x + k.w + r; x++) {
    const ring = x === b.x - r || y === b.y - r || x === b.x + k.w + r - 1 || y === b.y + k.h + r - 1;
    if (ring && inside(x, y) && passable(s, idx(x, y))) return [x, y];
  }
  return null;
}
function updateBuilding(s, b) {
  if (!b.done || !b.queue.length) return;
  if (popOf(s, b.owner) >= popCap(s, b.owner)) return;   // waiting for a house
  if (++b.qprog < KINDS[b.queue[0]].time) return;
  const spot = freeTileNear(s, b);
  if (!spot) return;
  const kind = b.queue.shift(); b.qprog = 0;
  const u = addUnit(s, b.owner, kind, centre(spot[0]), centre(spot[1]));
  const st = s.players[b.owner].stats; st.trained++; if (kind === "swordsman") st.soldiers++;
  s.events.push({ k: "trained", id: u.id, owner: b.owner, kind });
  if (kind === "villager") backToWork(s, u);
}

/* ---------- the computer player (also used by the test bot, with style "rush") ---------- */
const STYLES = {
  easy: { villagers: 6, wave: 5, firstWave: 2100, barracksAt: 6 },
  rush: { villagers: 12, wave: 8, firstWave: 0, barracksAt: 5 },
};
function findSpot(s, pid, kind) {
  const tc = s.ents.find((e) => e.owner === pid && e.kind === "tc");
  if (!tc) return null;
  const k = KINDS[kind], cx = tc.x + 1, cy = tc.y + 1;
  for (let r = 4; r <= 10; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
    const x = cx + dx, y = cy + dy;
    let ok = true;   // keep one free tile around it so paths stay open
    for (let j = y - 1; j <= y + k.h && ok; j++) for (let i = x - 1; i <= x + k.w && ok; i++) ok = inside(i, j) && passable(s, idx(i, j));
    if (ok) return { x, y };
  }
  return null;
}
export function aiCommands(s, pid, style = "easy") {
  const P = STYLES[style] || STYLES.easy, me = s.players[pid], cmds = [];
  if (!me.alive) return cmds;
  const mine = s.ents.filter((e) => e.owner === pid);
  const vills = mine.filter((e) => e.kind === "villager"), soldiers = mine.filter((e) => e.kind === "swordsman");
  const tc = mine.find((e) => e.kind === "tc" && e.done), barracks = mine.filter((e) => e.kind === "barracks");
  const cap = popCap(s, pid), pop = popOf(s, pid);
  const res = { ...me.res };
  const spend = (cost) => { if (!afford(res, cost)) return false; pay(res, cost); return true; };
  const byId = (a, b) => a.id - b.id;
  const builder = () => [...vills].sort((a, b) => (a.order?.res === "wood" ? 0 : 1) - (b.order?.res === "wood" ? 0 : 1) || byId(a, b))[0];

  // houses before the population runs out, then one barracks
  const buildingHouse = mine.some((e) => e.kind === "house" && !e.done);
  if (vills.length && !buildingHouse && cap < MAX_POP && cap - pop <= 2 && afford(res, KINDS.house.cost)) {
    const spot = findSpot(s, pid, "house");
    if (spot) { spend(KINDS.house.cost); cmds.push({ t: "build", ids: [builder().id], kind: "house", x: spot.x, y: spot.y }); }
  } else if (!barracks.length && vills.length >= P.barracksAt && afford(res, KINDS.barracks.cost)) {
    const spot = findSpot(s, pid, "barracks");
    if (spot) { spend(KINDS.barracks.cost); cmds.push({ t: "build", ids: [builder().id], kind: "barracks", x: spot.x, y: spot.y }); }
  }
  if (tc && tc.queue.length === 0 && vills.length < P.villagers && spend(KINDS.villager.cost)) cmds.push({ t: "train", id: tc.id, kind: "villager" });
  // unfinished buildings nobody works on get a builder
  for (const b of mine) {
    if (!isBuilding(b) || b.done || vills.some((v) => v.order?.t === "build" && v.order.id === b.id)) continue;
    const v = builder(); if (v) cmds.push({ t: "target", ids: [v.id], id: b.id });
  }
  // idle villagers gather what is needed most; when one resource piles up, move a gatherer to the other
  const gatherers = (res) => vills.filter((v) => v.order?.t === "gather" && v.order.res === res && !v.carry).sort(byId);
  const idleV = vills.filter((v) => !v.order).sort(byId);
  if (!idleV.length && s.tick % 50 === 5) {
    if (me.res.food > me.res.wood + 300 && gatherers("food").length) idleV.push(gatherers("food")[0]);
    else if (me.res.wood > me.res.food + 300 && gatherers("wood").length) idleV.push(gatherers("wood")[0]);
  }
  let onFood = vills.filter((v) => v.order?.t === "gather" && v.order.res === "food").length;
  let onWood = vills.filter((v) => v.order?.t === "gather" && v.order.res === "wood").length;
  for (const v of idleV) {
    if (v.order) { if (v.order.res === "food") onFood--; else onWood--; }
    const wantFood = onFood * 100 + me.res.food <= onWood * 100 + me.res.wood;
    const t = wantFood ? nearestResource(s, v.x, v.y, "food", 40000) : null;
    const w = t ? null : nearestResource(s, v.x, v.y, "wood", 40000);
    if (t) { cmds.push({ t: "target", ids: [v.id], id: t.id }); onFood++; }
    else if (w) { cmds.push({ t: "tree", ids: [v.id], tile: w.tile }); onWood++; }
  }
  for (const b of barracks) if (b.done && b.queue.length < 2 && spend(KINDS.swordsman.cost)) cmds.push({ t: "train", id: b.id, kind: "swordsman" });

  // soldiers: defend home first, then attack in waves
  const home = tc || mine.find(isBuilding);
  const idle = soldiers.filter((u) => !u.order).sort(byId);
  if (home && idle.length) {
    const hx = centre(home.x), hy = centre(home.y);
    const threat = s.ents.find((e) => enemies(pid, e.owner) && isUnit(e) && (e.x - hx) ** 2 + (e.y - hy) ** 2 < 9000 * 9000);
    const far = idle.filter((u) => (u.x - hx) ** 2 + (u.y - hy) ** 2 > 10000 * 10000);
    const go = threat ? idle : (s.tick >= P.firstWave && idle.length >= P.wave ? idle : far);
    if (go.length) {
      let target = threat || null, bd = Infinity;
      if (!target) for (const e of s.ents) if (enemies(pid, e.owner) && isBuilding(e)) { const d = (centre(e.x) - hx) ** 2 + (centre(e.y) - hy) ** 2; if (d < bd) { bd = d; target = e; } }
      if (target) cmds.push({ t: "target", ids: go.map((u) => u.id), id: target.id });
    }
  }
  return cmds;
}

/* ---------- one step ---------- */
// input: { cmds: [command, ...] } for player 0 (you), at most 10 per step. The computer player is part of the rules.
export function step(s, input = {}) {
  s.events = [];
  if (s.over) return s;
  const cmds = Array.isArray(input && input.cmds) ? input.cmds.slice(0, 10) : [];
  for (const c of cmds) command(s, 0, c);
  if (s.tick % 10 === 5) for (const c of aiCommands(s, 1, "easy")) command(s, 1, c);

  for (const e of [...s.ents]) {
    if (e.hp <= 0) continue;
    if (isUnit(e)) updateUnit(s, e);
    else if (isBuilding(e)) updateBuilding(s, e);
  }
  // remove the dead and the used up
  const keep = [];
  for (const e of s.ents) {
    const gone = e.kind === "berries" ? e.amount <= 0 : e.hp <= 0;
    if (!gone) { keep.push(e); continue; }
    if (!isUnit(e)) { const k = KINDS[e.kind]; for (let j = 0; j < k.h; j++) for (let i = 0; i < k.w; i++) s.occ[idx(e.x + i, e.y + j)] = 0; }
    if (e.owner >= 0) {
      const killer = s.players[e.lastHitBy];
      if (killer) { if (isUnit(e)) killer.stats.killed++; else killer.stats.razed++; }
      s.events.push({ k: "dead", id: e.id, kind: e.kind, owner: e.owner, x: isUnit(e) ? e.x : centre(e.x), y: isUnit(e) ? e.y : centre(e.y), fx: e.fx || 1, fy: e.fy || 1 });
    }
  }
  s.ents = keep;
  for (const p of s.players) if (p.alive && !s.ents.some((e) => e.owner === p.id && isBuilding(e))) { p.alive = false; s.events.push({ k: "defeated", player: p.id }); }
  const alive = s.players.filter((p) => p.alive);
  if (alive.length <= 1) { s.over = true; s.winner = alive.length ? alive[0].id : null; s.events.push({ k: "over", winner: s.winner }); }
  const st = s.players[0].stats;
  s.score = st.killed * 10 + st.razed * 50 + (s.winner === 0 ? 500 : 0);
  s.tick++;
  return s;
}

// Fingerprint of the whole state (FNV-1a over its JSON). Same seed + same inputs => same hash.
export function hash(s) {
  const str = JSON.stringify(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
