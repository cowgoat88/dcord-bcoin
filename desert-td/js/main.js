// The clock: turns real time into fixed simulation ticks, and keeps the save.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const S = DTD.sim, V = DTD.render, UI = DTD.ui, TPS = DTD.data.TPS;
  const KEY = "duneBastion.save.v1";
  const PREFS = "duneBastion.setup";
  const NAMES = ["Qasr Amun", "Tel Zahra", "Wadi Karim", "Ur Sahra"];
  const STYLES = ["raider", "builder", "turtle"];

  const view = { me: 0, alpha: 0, dt: 0, tab: "defend", hover: null, tool: null, sel: null };
  let waiting = [], running = false, debt = 0;

  const store = {
    get(k) { try { return localStorage.getItem(k || KEY); } catch (e) { return null; } },
    set(v, k) { try { if (v === null) localStorage.removeItem(k || KEY); else localStorage.setItem(k || KEY, v); } catch (e) { /* storage is blocked: play on without saves */ } }
  };

  const game = {
    state: null, me: 0, speed: 1, paused: false,
    log: [], // every command sent; with the seed it replays the match
    send(type, args) { waiting.push({ player: game.me, type, args: args || {} }); },
    saved: () => !!store.get(),
    // Remembers the choices on the start screen. Without an argument, returns them.
    prefs(o) {
      if (o) return store.set(JSON.stringify(o), PREFS);
      try { return JSON.parse(store.get(PREFS)) || {}; } catch (e) { return {}; }
    },
    save() {
      const s = game.state;
      if (s && !s.over && s.players[game.me].alive) store.set(JSON.stringify(Object.assign({}, s, { ev: [] })));
    },
    start(o) {
      const seed = (Math.random() * 0x7fffffff) | 0, first = seed % 3;
      const players = [{ name: NAMES[0] }];
      for (let i = 0; i < o.rivals; i++) players.push({ name: NAMES[i + 1], ai: STYLES[(first + i) % 3] });
      game.state = S.create({ seed, difficulty: o.difficulty, guided: !o.all, players });
      game.log = []; waiting = []; debt = 0; game.speed = 1; game.paused = false; running = true;
      game.save();
    },
    resume() {
      if (!game.state || game.state.over || !game.state.players[game.me].alive) {
        try {
          const s = S.upgradeSave(JSON.parse(store.get()));
          if (!s) return false;
          game.state = s;
        } catch (e) { store.set(null); return false; }
        game.log = []; waiting = []; debt = 0;
      }
      running = true;
      return true;
    },
    stop() { running = false; store.set(null); }
  };

  function tick() {
    const s = game.state, cmds = waiting.concat(DTD.ai.commands(s));
    waiting = [];
    for (const c of cmds) { c.tick = s.tick; game.log.push(c); }
    V.snapshot(s, game.me);
    S.step(s, cmds);
    V.absorb(s, game.me);
    UI.onEvents(s);
    if (s.ev.some((e) => e.k === "phase" && e.phase === "day")) game.save();
  }

  let last = performance.now(), panel = 0;
  function frame(now) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const s = game.state, menu = !document.getElementById("title").hidden;
    if (s && !menu) {
      if (running) {
        if (game.paused) { if (waiting.length) { tick(); debt = 1; } } // orders still go through while paused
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
