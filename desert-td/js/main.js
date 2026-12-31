// The clock: turns real time into fixed simulation ticks, and keeps the save.
// Online the server decides which tick may run, and this page follows a moment behind.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const S = DTD.sim, V = DTD.render, UI = DTD.ui, TPS = DTD.data.TPS;
  const KEY = "duneBastion.save.v1";
  const PREFS = "duneBastion.setup";
  const NAMES = ["Qasr Amun", "Tel Zahra", "Wadi Karim", "Ur Sahra"];
  const STYLES = ["raider", "builder", "turtle"];

  const view = { me: 0, alpha: 0, dt: 0, tab: "defend", hover: null, tool: null, sel: null, pending: [] };
  let waiting = [], running = false, debt = 0;
  let orders = new Map(), horizon = 0, nightSpeed = 4; // online: commands by tick, last tick the server allows

  const store = {
    get(k) { try { return localStorage.getItem(k || KEY); } catch (e) { return null; } },
    set(v, k) { try { if (v === null) localStorage.removeItem(k || KEY); else localStorage.setItem(k || KEY, v); } catch (e) { /* storage is blocked: play on without saves */ } }
  };

  const game = {
    state: null, me: 0, speed: 1, paused: false, online: false,
    log: [], // every command sent; with the seed it replays the match
    send(type, args) {
      if (!game.online) { waiting.push({ player: game.me, type, args: args || {} }); return; }
      DTD.net.send({ t: "cmd", type, args: args || {} });
      if (type === "place" || type === "build") view.pending.push({ x: args.x, y: args.y, t: args.t, b: args.b, at: performance.now() });
    },
    saved: () => !!store.get(),
    // Remembers the choices on the start screen. Without an argument, returns them.
    prefs(o) {
      if (o) return store.set(JSON.stringify(o), PREFS);
      try { return JSON.parse(store.get(PREFS)) || {}; } catch (e) { return {}; }
    },
    save() {
      const s = game.state;
      if (s && !game.online && !s.over && s.players[game.me].alive) store.set(JSON.stringify(Object.assign({}, s, { ev: [] })));
    },
    start(o) {
      const seed = (Math.random() * 0x7fffffff) | 0, first = seed % 3;
      const players = [{ name: NAMES[0] }];
      const alone = o.mode === "survival";
      for (let i = 0; i < o.rivals && !alone; i++) players.push({ name: NAMES[i + 1], ai: STYLES[(first + i) % 3] });
      game.state = S.create({ seed, difficulty: o.difficulty, guided: !o.all, mode: alone ? "survival" : "versus", players });
      game.me = 0; game.online = false; view.pending = [];
      game.log = []; waiting = []; debt = 0; game.speed = 1; game.paused = false; running = true;
      game.save();
    },
    resume() {
      if (!game.state || game.online || game.state.over || !game.state.players[game.me].alive) {
        try {
          const s = S.upgradeSave(JSON.parse(store.get()));
          if (!s) return false;
          game.state = s;
        } catch (e) { store.set(null); return false; }
        game.log = []; waiting = []; debt = 0; game.me = 0; game.online = false; view.pending = [];
      }
      running = true;
      return true;
    },
    stop() { running = false; view.pending = []; if (!game.online) store.set(null); },
    fell() { if (!game.online) store.set(null); }, // the rest can be watched, but not resumed
    skip() { // plays the rest of a lost match at once
      const s = game.state;
      for (let i = 0; i < 4e5 && !s.over; i++) S.step(s, DTD.ai.commands(s));
      if (s.over) UI.onEvents(s);
    },
    // ---- online ----
    join(m) { // a match begins, or the server sends the whole state again
      const fresh = !game.online || !game.state || game.state.seed !== m.state.seed || game.state.over;
      game.state = m.state; game.me = m.me; game.online = true; game.paused = false;
      orders = new Map(); horizon = m.state.tick; nightSpeed = m.speed; debt = 0; waiting = []; view.pending = []; running = true;
      if (fresh || !document.getElementById("title").hidden) UI.begin();
    },
    feed(m) { horizon = Math.max(horizon, m.to); for (const [tick, c] of m.c) orders.set(tick, c); },
    refused() { view.pending.shift(); },
    offline() { if (game.online) { game.online = false; game.state = null; running = false; view.pending = []; } }
  };

  function tick() {
    const s = game.state, cmds = waiting.concat(DTD.ai.commands(s));
    waiting = [];
    for (const c of cmds) { c.tick = s.tick; game.log.push(c); }
    V.snapshot(s, view.me);
    S.step(s, cmds);
    V.absorb(s, view.me);
    UI.onEvents(s);
    if (s.ev.some((e) => e.k === "phase" && e.phase === "day")) game.save();
  }

  function follow() { // one tick of the server's match
    const s = game.state, cmds = orders.get(s.tick) || [];
    orders.delete(s.tick);
    for (const c of cmds) if (c.player === game.me && c.args) view.pending = view.pending.filter((g) => g.x !== c.args.x || g.y !== c.args.y);
    V.snapshot(s, view.me); S.step(s, cmds); V.absorb(s, view.me); UI.onEvents(s);
    if (s.ev.some((e) => e.k === "phase" && e.phase === "night")) DTD.net.send({ t: "hash", tick: s.tick, h: S.hash(s) });
  }
  function online(dt) {
    const s = game.state, rate = TPS * (s.phase === "day" ? 1 : nightSpeed), spare = rate * 0.15, behind = horizon - s.tick;
    // Play a little slower or faster to stay a fixed moment behind the server.
    debt += dt * rate * (behind > spare * 3 ? behind / spare : behind > spare * 1.5 ? 1.1 : behind < spare * 0.5 ? 0.85 : 1);
    for (let i = 0; i < 600 && debt >= 1 && s.tick < horizon && running; i++) { debt--; follow(); }
    debt = Math.min(debt, 1);
    const now = performance.now(); view.pending = view.pending.filter((g) => now - g.at < 3000);
  }

  let last = performance.now(), panel = 0;
  function frame(now) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const s = game.state, menu = !document.getElementById("title").hidden;
    if (s && !menu) {
      if (running) {
        if (game.online) online(dt);
        else if (game.paused) { if (waiting.length) { tick(); debt = 1; } } // orders still go through while paused
        else {
          debt += dt * game.speed * TPS;
          for (let i = 0; i < 16 && debt >= 1 && running; i++) { debt--; tick(); }
          debt = Math.min(debt, 1);
        }
      }
      view.alpha = Math.min(1, debt); view.dt = game.paused ? 0.0001 : dt;
      if (document.getElementById("skills").hidden) V.frame(s, view);
      panel -= dt;
      if (panel <= 0) { panel = 0.12; UI.refresh(); }
    }
    requestAnimationFrame(frame);
  }

  addEventListener("visibilitychange", () => { if (document.hidden) game.save(); });
  addEventListener("pagehide", () => game.save());
  DTD.game = game; DTD.view = view;
  UI.init(game, view);
  requestAnimationFrame(frame);
})(typeof globalThis !== "undefined" ? globalThis : this);
