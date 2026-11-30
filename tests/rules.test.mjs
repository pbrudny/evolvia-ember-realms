// Rule tests for Ember Realms: First Fire. Plain node script: prints PASS/FAIL per check, exits 1 on any failure.
// When an AI change adds or changes a rule, it adds a check here.
import {
  create, step, hash, next, reachedMilestones, command, canPlace, popOf, popCap, findPath, idx, get,
  KINDS, MAP, U, CARRY, GATHER_TICKS,
} from "../game/sim.js";

let ok = true;
const check = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); ok &&= !!cond; };
const clone = (s) => JSON.parse(JSON.stringify(s));
const run = (s, n, input = {}) => { for (let i = 0; i < n; i++) step(s, input); return s; };
const mine = (s, kind, pid = 0) => s.ents.filter((e) => e.owner === pid && e.kind === kind);
// A game where Red does nothing (its villagers and Town Centre are removed from the picture except one house far away).
function quiet(seed = 1) {
  const s = create(seed);
  s.ents = s.ents.filter((e) => e.owner !== 1);
  s.occ = s.occ.map((id) => (s.ents.some((e) => e.id === id) ? id : 0));
  const h = { id: s.nextId++, kind: "house", owner: 1, x: 29, y: 29, hp: KINDS.house.hp, done: true, prog: 100, queue: [], qprog: 0, lastHitBy: -1 };
  s.ents.push(h); for (const [x, y] of [[29, 29], [30, 29], [29, 30], [30, 30]]) s.occ[idx(x, y)] = h.id;
  return s;
}

{
  const a = create(42), b = create(42), c = create(43);
  check("same seed gives the same start", hash(a) === hash(b));
  check("a different seed gives a different map", hash(a) !== hash(c));
  check("each side starts with a Town Centre, 3 villagers, 200 food and 200 wood", [0, 1].every((p) => mine(a, "tc", p).length === 1 && mine(a, "villager", p).length === 3 && a.players[p].res.food === 200 && a.players[p].res.wood === 200));
  let same = true;
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) if (!!a.wood[idx(x, y)] !== !!a.wood[idx(MAP - 1 - x, MAP - 1 - y)]) same = false;
  check("the map is mirrored, so both sides are fair", same);
  check("population: 3 of 5 at the start", popOf(a, 0) === 3 && popCap(a, 0) === 5);
}
{
  const s = quiet();
  const v = mine(s, "villager")[0];
  command(s, 0, { t: "move", ids: [v.id], x: 15500, y: 12500 });
  run(s, 120);
  check("a villager walks where it is sent", v.x === 15500 && v.y === 12500 && !v.order);
  const enemyV = create(1).ents.find((e) => e.owner === 1 && e.kind === "villager");
  check("you cannot command Red's units", !command(create(1), 0, { t: "move", ids: [enemyV.id], x: 0, y: 0 }));
}
{
  const s = quiet();
  const v = mine(s, "villager")[0], bush = s.ents.find((e) => e.kind === "berries" && e.x < 16);
  command(s, 0, { t: "target", ids: [v.id], id: bush.id });
  const food0 = s.players[0].res.food;
  run(s, 400);
  check("a villager gathers berries and carries them home", s.players[0].res.food >= food0 + CARRY);
  check("the bush loses what was gathered", bush.amount < KINDS.berries.amount);
  check("gathering takes time: at most one unit per GATHER_TICKS", s.players[0].stats.gathered <= Math.ceil(400 / GATHER_TICKS));
}
{
  const s = quiet();
  const v = mine(s, "villager")[0];
  let tile = -1; for (let i = 0; i < MAP * MAP && tile < 0; i++) if (s.wood[i] && (i % MAP) < 16 && ((i / MAP) | 0) < 16) tile = i;
  command(s, 0, { t: "tree", ids: [v.id], tile });
  run(s, 600);
  check("a villager chops wood", s.players[0].res.wood > 200 && s.wood[tile] < 100);
}
{
  const s = quiet();
  const vs = mine(s, "villager").map((v) => v.id);
  check("cannot build on the Town Centre", !canPlace(s, "house", 4, 4));
  check("a house costs 30 wood", command(s, 0, { t: "build", ids: vs, kind: "house", x: 4, y: 9 }) && s.players[0].res.wood === 170);
  const h = mine(s, "house")[0];
  check("a new building starts unfinished", h && !h.done);
  run(s, 200);
  check("villagers finish it and the population cap grows by 5", h.done && popCap(s, 0) === 10);
  s.players[0].res.wood = 10;
  check("without enough wood nothing is built", !command(s, 0, { t: "build", ids: vs, kind: "barracks", x: 12, y: 12 }));
}
{
  const s = quiet();
  const tc = mine(s, "tc")[0];
  check("the Town Centre trains a villager for 50 food", command(s, 0, { t: "train", id: tc.id, kind: "villager" }) && s.players[0].res.food === 150);
  check("the Town Centre cannot train swordsmen", !command(s, 0, { t: "train", id: tc.id, kind: "swordsman" }));
  run(s, KINDS.villager.time + 2);
  check("the villager appears when its time is up", mine(s, "villager").length === 4);
  command(s, 0, { t: "train", id: tc.id, kind: "villager" }); command(s, 0, { t: "train", id: tc.id, kind: "villager" });
  run(s, KINDS.villager.time * 2 + 4);
  check("a full population stops training until there is a house", mine(s, "villager").length === 5 && tc.queue.length === 1);
}
{
  const s = quiet();
  const v = mine(s, "villager")[0];
  const sw = { id: s.nextId++, kind: "swordsman", owner: 1, x: v.x + 600, y: v.y, hp: KINDS.swordsman.hp, order: null, path: null, pathKey: "", repath: 0, cool: 0, gt: 0, carry: null, fx: 1, fy: 0, anim: "idle", lastHitBy: -1 };
  s.ents.push(sw);
  run(s, 60);
  check("an enemy swordsman next to a villager attacks it on its own", !get(s, v.id) || v.hp < KINDS.villager.hp);
  run(s, 200);
  check("a villager dies after enough hits and Red gets the kill", !get(s, v.id) && s.players[1].stats.killed >= 1);
}
{
  const s = quiet();
  const red = s.ents.find((e) => e.owner === 1);
  const sw = { id: s.nextId++, kind: "swordsman", owner: 0, x: 28500, y: 29500, hp: 60, order: null, path: null, pathKey: "", repath: 0, cool: 0, gt: 0, carry: null, fx: 1, fy: 0, anim: "idle", lastHitBy: -1 };
  s.ents.push(sw);
  command(s, 0, { t: "target", ids: [sw.id], id: red.id });
  run(s, 300);
  check("burning Red's last building wins the game", s.over && s.winner === 0 && reachedMilestones(s).includes("victory"));
  const t = s.tick; step(s, { cmds: [{ t: "stop", ids: [sw.id] }] });
  check("nothing happens after the game is over", s.tick === t);
}
{
  const s = create(1);
  check("paths go around trees and buildings", (() => { const p = findPath(s, 7, 5, (x, y) => x === 20 && y === 20); return p && p.every((i) => !s.wood[i] && !s.occ[i]); })());
  check("bad commands are ignored", !command(s, 0, { t: "build", ids: [], kind: "tc", x: 10, y: 10 }) && !command(s, 0, null) && !command(s, 0, { t: "nope" }));
}
{
  const s = create(9), copy = clone(s);
  check("the random generator lives in the state (a copy continues identically)", [next(s), next(s)].join() === [next(copy), next(copy)].join());
  const x = create(9), y = create(9);
  const vs = mine(x, "villager").map((v) => v.id);
  for (let i = 0; i < 900; i++) { const inp = { cmds: i === 3 ? [{ t: "move", ids: vs, x: 15000, y: 9000 }] : [] }; step(x, inp); step(y, inp); }
  check("same inputs give the same game, the computer player included", hash(x) === hash(y));
}
process.exit(ok ? 0 : 1);
