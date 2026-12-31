// Many rooms at once on one process. Usage: node test/load-rooms.js [rooms] [seconds]
"use strict";
const { createServer } = require("../server/server.js"), WebSocket = require("../server/node_modules/ws");
const N = +process.argv[2] || 50, SECONDS = +process.argv[3] || 25;
(async () => {
  const srv = createServer({ maxPerAddress: 1e4 }), port = await srv.listen(0, "127.0.0.1"), origin = `http://127.0.0.1:${port}`;
  let bytes = 0;
  for (let i = 0; i < N; i++) {
    const w = new WebSocket(origin.replace("http", "ws") + "/ws", { origin }); let sent = false;
    w.on("open", () => w.send(JSON.stringify({ t: "hi", key: i.toString(16).padStart(32, "0"), name: "P" + i, code: "" })));
    w.on("message", (raw) => {
      bytes += raw.length; const m = JSON.parse(raw); if (m.t !== "room" || sent) return; sent = true;
      w.send('{"t":"set","k":"mode","v":"ffa"}'); w.send('{"t":"set","k":"guided","v":"false"}'); w.send('{"t":"set","k":"speed","v":"5"}');
      for (const k of [1, 2, 3]) w.send(`{"t":"fill","i":${k}}`); w.send('{"t":"start"}');
      setInterval(() => w.readyState === 1 && w.send('{"t":"cmd","type":"ready","args":{"on":true}}'), 500).unref();
    });
  }
  await new Promise((r) => setTimeout(r, 4000)); // everyone is in, and the matches are under way
  for (const r of srv.rooms.values()) for (const p of r.state.players) p.hp = 1e6; // nobody drops out early
  const worst = []; srv.lateness(); bytes = 0; const cpu = process.cpuUsage(), t0 = Date.now();
  for (let i = 0; i < SECONDS; i++) { await new Promise((r) => setTimeout(r, 1000)); worst.push(srv.lateness()); }
  const u = process.cpuUsage(cpu), sec = (Date.now() - t0) / 1000; worst.sort((a, b) => a - b);
  const nights = [...srv.rooms.values()].map((r) => r.state.night);
  console.log(`${srv.rooms.size} rooms of 4 cities, up to night ${Math.max(...nights)}: ${Math.round((u.user + u.system) / 1e4 / sec)}% of one core, ticks late by ${worst[worst.length >> 1].toFixed(0)} ms (median second), ${worst[worst.length - 1].toFixed(0)} ms (worst), ${(bytes / 1024 / sec / N).toFixed(1)} KB/s per player, ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  process.exit(0);
})();
