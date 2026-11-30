// Headless bot: plays the game with no browser. The gates use it to check that a change keeps the game playable
// and that milestones stay reachable. When the rules change, the bot may need to change too.
// usage: node bot.js [--games 20] [--minutes 5]
// The bot plays you (player 0) with the computer player's own logic in its "rush" style, sending normal commands.
import { create, step, reachedMilestones, milestones, aiCommands, TICK_RATE } from "./game/sim.js";

export function botInput(s) {
  return { cmds: s.tick % 10 === 0 ? aiCommands(s, 0, "rush") : [] };
}

// Plays one game; records the inputs so the game can be replayed exactly.
export function playGame(seed, maxTicks) {
  const s = create(seed), inputs = [], firstReached = {};
  let maxStepMs = 0;
  const t0 = performance.now();
  while (!s.over && s.tick < maxTicks) {
    const inp = botInput(s);
    inputs.push(inp);
    const a = performance.now();
    step(s, inp);
    maxStepMs = Math.max(maxStepMs, performance.now() - a);
    for (const id of reachedMilestones(s)) if (!(id in firstReached)) firstReached[id] = s.tick;
  }
  return { seed, state: s, inputs, firstReached, avgStepMs: (performance.now() - t0) / Math.max(1, s.tick), maxStepMs };
}

// Command line: report how far the bot gets.
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : Number(process.argv[i + 1]); };
  const games = arg("games", 20), maxTicks = arg("minutes", 5) * 60 * TICK_RATE;
  const results = Array.from({ length: games }, (_, i) => playGame(1000 + i * 7919, maxTicks));
  for (const m of milestones) {
    const hit = results.filter((r) => m.id in r.firstReached);
    const secs = hit.map((r) => r.firstReached[m.id] / TICK_RATE).sort((a, b) => a - b);
    console.log(`${m.id.padEnd(9)} reached in ${hit.length}/${games} games${secs.length ? `, fastest ${secs[0].toFixed(0)} s, median ${secs[secs.length >> 1].toFixed(0)} s` : ""}`);
  }
  const wins = results.filter((r) => r.state.winner === 0).length, losses = results.filter((r) => r.state.winner === 1).length;
  console.log(`bot won ${wins}, lost ${losses}, unfinished ${games - wins - losses}; avg step ${(results.reduce((a, r) => a + r.avgStepMs, 0) / games).toFixed(3)} ms, worst ${Math.max(...results.map((r) => r.maxStepMs)).toFixed(1)} ms`);
  const r = results[0], p = r.state.players;
  console.log(`game 1 at end: tick ${r.state.tick}, you ${JSON.stringify(p[0].res)} ${JSON.stringify(p[0].stats)}, red ${JSON.stringify(p[1].res)} ${JSON.stringify(p[1].stats)}, ents ${r.state.ents.length}`);
}
