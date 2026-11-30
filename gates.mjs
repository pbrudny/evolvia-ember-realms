// Gates: every change to a game must pass all of these before it can be reviewed and deployed. Plain checks, no AI.
// usage: node gates.mjs [--json]     exit 0 = all green; with --json the last line is {"ok":bool,"gates":[...]}
// FIXED FILE: AI changes must not edit it (constitution.md).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = process.cwd();
const results = [];
async function gate(name, fn) {
  const t0 = Date.now();
  let r;
  try { r = await fn(); } catch (e) { r = { ok: false, log: String(e?.stack ?? e) }; }
  results.push({ name, ok: !!r.ok, seconds: +((Date.now() - t0) / 1000).toFixed(1), log: r.ok ? r.note : r.log });
  console.log(`${r.ok ? "PASS" : "FAIL"} ${name}${r.note ? ` (${r.note})` : ""}`);
  if (!r.ok) console.log(String(r.log).split("\n").map((l) => "    " + l).join("\n"));
}
const read = (p) => readFileSync(join(root, p), "utf8");
// Code without comments, so a comment that says "never use Math.random()" does not trip a check.
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const files = (dir, re) => readdirSync(join(root, dir)).filter((f) => re.test(f)).map((f) => join(dir, f));

// The platform bridge may never change: it is the only code allowed to talk to the outside.
const PLATFORM_SHA256 = "c7f520288ed3580f4b9103dce4c6d62566b2c6c94496d21b19536a70e8739302";

const sim = await import(join(root, "game/sim.js"));
const bot = await import(join(root, "bot.js"));

await gate("contract", () => {
  const need = ["create", "step", "hash", "reachedMilestones", "milestones", "TICK_RATE"];
  const missing = need.filter((k) => !(k in sim));
  if (missing.length) return { ok: false, log: `game/sim.js does not export: ${missing.join(", ")}` };
  const ms = sim.milestones;
  if (!Array.isArray(ms) || !ms.length) return { ok: false, log: "milestones must be a non-empty array" };
  const bad = ms.filter((m) => !m.id || !m.name || !(m.minSeconds > 0));
  if (bad.length) return { ok: false, log: `every milestone needs id, name and minSeconds > 0: ${JSON.stringify(bad)}` };
  // The platform reads milestones.json (it does not run game code), so it must match the rules exactly.
  let file;
  try { file = JSON.parse(read("milestones.json")); } catch { return { ok: false, log: "milestones.json is missing or not JSON; run: npm run meta" }; }
  if (JSON.stringify(file) !== JSON.stringify(ms)) return { ok: false, log: "milestones.json does not match game/sim.js milestones; run: npm run meta" };
  return { ok: true, note: `${ms.length} milestones` };
});

await gate("syntax", () => {
  const list = [...files("game", /\.m?js$/), ...files("tests", /\.m?js$/), "bot.js", "gates.mjs"];
  const bad = list.map((f) => ({ f, r: spawnSync("node", ["--check", f], { cwd: root, encoding: "utf8" }) })).filter((x) => x.r.status !== 0);
  return bad.length ? { ok: false, log: bad.map((x) => x.f + "\n" + x.r.stderr).join("\n") } : { ok: true, note: `${list.length} files` };
});

await gate("rule tests", () => {
  const out = [];
  for (const t of files("tests", /\.test\.mjs$/)) {
    const r = spawnSync("node", [t], { cwd: root, encoding: "utf8", timeout: 120000 });
    if (r.status !== 0) out.push(`${t}\n${r.stdout}${r.stderr}`);
  }
  return out.length ? { ok: false, log: out.join("\n") } : { ok: true };
});

await gate("determinism", () => {
  const src = code("game/sim.js");
  const banned = [/Math\.random/, /\bDate\b/, /performance\./, /setTimeout|setInterval|requestAnimationFrame/, /crypto\./];
  const hits = banned.filter((re) => re.test(src)).map(String);
  if (hits.length) return { ok: false, log: `game/sim.js uses non-deterministic APIs: ${hits.join(", ")}` };
  for (const seed of [1, 77, 2024, 99991, 31337]) {
    const g = bot.playGame(seed, 3 * 60 * sim.TICK_RATE);
    const s = sim.create(seed);
    for (const inp of JSON.parse(JSON.stringify(g.inputs))) sim.step(s, inp);
    if (sim.hash(s) !== sim.hash(g.state)) return { ok: false, log: `seed ${seed}: replaying the same inputs gave a different game` };
  }
  return { ok: true, note: "5 recorded games replay identically" };
});

await gate("bot playtest: milestones reachable", () => {
  const games = 20, maxTicks = 5 * 60 * sim.TICK_RATE;
  const res = Array.from({ length: games }, (_, i) => bot.playGame(1000 + i * 7919, maxTicks));
  const first = sim.milestones[0];
  const reached = res.filter((r) => first.id in r.firstReached).length;
  const lines = [];
  for (const m of sim.milestones) {
    const t = res.filter((r) => m.id in r.firstReached).map((r) => r.firstReached[m.id] / sim.TICK_RATE);
    if (!t.length) { lines.push(`${m.id}: never reached by the bot`); continue; }
    const fastest = Math.min(...t);
    if (m.minSeconds > fastest * 0.5) lines.push(`${m.id}: minSeconds ${m.minSeconds} is more than half the bot's fastest time (${fastest.toFixed(1)} s); real players would be rejected`);
  }
  if (reached < games * 0.8) lines.unshift(`first milestone "${first.id}" reached in only ${reached}/${games} bot games (need 80%)`);
  return lines.length ? { ok: false, log: lines.join("\n") } : { ok: true, note: `"${first.id}" in ${reached}/${games} games` };
});

await gate("performance", () => {
  const res = [3, 5, 8].map((seed) => bot.playGame(seed, 5 * 60 * sim.TICK_RATE));
  const avg = Math.max(...res.map((r) => r.avgStepMs)), max = Math.max(...res.map((r) => r.maxStepMs));
  const ok = avg < 1 && max < 16;
  return ok ? { ok, note: `avg step ${avg.toFixed(4)} ms, worst ${max.toFixed(2)} ms` } : { ok, log: `step too slow: avg ${avg.toFixed(3)} ms (limit 1), worst ${max.toFixed(1)} ms (limit 16)` };
});

await gate("content policy", () => {
  const problems = [];
  const sha = createHash("sha256").update(read("game/platform.js")).digest("hex");
  if (PLATFORM_SHA256 !== "__PLATFORM_SHA256__" && sha !== PLATFORM_SHA256) problems.push("game/platform.js was changed (it is a fixed file)");
  const rules = [
    [/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|RTCPeerConnection/, "network access"],
    [/\beval\s*\(|new\s+Function\s*\(|\bimport\s*\(/, "eval or dynamic import"],
    [/document\.cookie|indexedDB/, "cookies or IndexedDB"],
    [/https?:\/\//, "an external URL"],
    [/window\.open|location\.(href|assign|replace)\s*=|location\.(assign|replace)\s*\(/, "navigation away from the game"],
    [/postMessage/, "postMessage outside game/platform.js"],
  ];
  for (const f of files("game", /\.m?js$/)) {
    const src = code(f);
    for (const [re, what] of rules) {
      if (f === "game/platform.js" && what.startsWith("postMessage")) continue;
      if (re.test(src)) problems.push(`${f}: ${what}`);
    }
  }
  const html = read("index.html");
  if (!/connect-src 'none'/.test(html)) problems.push("index.html: the Content-Security-Policy with connect-src 'none' must stay");
  if (/<script[^>]+src=["']?https?:/i.test(html)) problems.push("index.html: external scripts are not allowed");
  return problems.length ? { ok: false, log: problems.join("\n") } : { ok: true };
});

const ok = results.every((r) => r.ok);
console.log(ok ? "ALL GATES GREEN" : `GATES FAILED: ${results.filter((r) => !r.ok).map((r) => r.name).join(", ")}`);
if (process.argv.includes("--json")) console.log(JSON.stringify({ ok, gates: results }));
process.exit(ok ? 0 : 1);
