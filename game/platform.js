// The only way a game talks to the Evolvia platform. FIXED FILE: AI changes must not edit it (constitution.md, rule 4).
// The game runs in a sandboxed iframe on its own origin; these messages go to the parent page, which checks them.
// Outside the platform (opened directly), messages are logged to the console instead.

const inFrame = window.parent !== window;
let sessionStart = 0;

function send(event, data = {}) {
  const msg = { source: "evolvia-game", event, ...data };
  if (inFrame) window.parent.postMessage(msg, "*");
  else console.log("[evolvia]", msg);
}

export function sessionStarted(seed) {
  sessionStart = performance.now();
  send("session-start", { seed });
}

export function milestoneReached(id, tick) {
  send("milestone", { id, tick, seconds: Math.round((performance.now() - sessionStart) / 1000) });
}

export function sessionEnded(score, tick) {
  send("session-end", { score, tick, seconds: Math.round((performance.now() - sessionStart) / 1000) });
}
