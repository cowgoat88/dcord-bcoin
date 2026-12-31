// Serves the game, its online rooms and the all-time board. Start: node server.js
// PORT (8080), HOST (all addresses), DATA (folder for results, default ./data)
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { WebSocketServer } = require("ws");
const { Room } = require("./room.js"), { Scores } = require("./scores.js");
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O: they read like 1 and 0

function createServer(opts) {
  opts = Object.assign({ data: null, away: undefined, maxRooms: 300, maxClients: 1200, maxPerAddress: 40 }, opts);
  const root = path.join(__dirname, ".."), rooms = new Map(), clients = new Set(), scores = new Scores(opts.data);

  // ---- files: read once, nothing else on disk can be reached ----
  const files = new Map(), put = (name, type, body) => files.set(name, { type, body, tag: '"' + crypto.createHash("sha256").update(body).digest("hex").slice(0, 16) + '"' });
  put("/", "text/html; charset=utf-8", Buffer.from(fs.readFileSync(path.join(root, "index.html"), "utf8").replace("<!--online-->", '<meta name="dune-online" content="1">')));
  for (const f of fs.readdirSync(path.join(root, "js"))) if (f.endsWith(".js")) put("/js/" + f, "text/javascript; charset=utf-8", fs.readFileSync(path.join(root, "js", f)));
  const HEAD = {
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  };
  const web = http.createServer((q, r) => {
    const url = q.url.split("?")[0], end = (code, type, body, more) => { r.writeHead(code, Object.assign({ "Content-Type": type }, HEAD, more)); r.end(q.method === "HEAD" ? undefined : body); };
    if (q.method !== "GET" && q.method !== "HEAD") return end(405, "text/plain", "Not allowed");
    if (url === "/health") return end(200, "application/json", JSON.stringify({ ok: true, rooms: rooms.size, players: clients.size }));
    if (url === "/api/board") return end(200, "application/json", JSON.stringify(scores.board()));
    const f = files.get(url === "/index.html" ? "/" : url);
    if (!f) return end(404, "text/plain", "Not found");
    if (q.headers["if-none-match"] === f.tag) return end(304, f.type, undefined, { ETag: f.tag });
    end(200, f.type, f.body, { ETag: f.tag });
  });

  // ---- players ----
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const addressOf = (q) => { // behind a proxy on this machine, the proxy names the visitor
    const a = q.socket.remoteAddress || "", f = q.headers["x-forwarded-for"];
    return /^(::1|127\.|::ffff:127\.)/.test(a) && f ? String(f).split(",").pop().trim() : a;
  };
  web.on("upgrade", (q, socket, head) => {
    const no = (code) => { socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); };
    socket.on("error", () => {});
    let host = ""; try { host = new URL(q.headers.origin).host; } catch (e) { /* no origin: refused below */ }
    if (q.url.split("?")[0] !== "/ws") return no("404 Not Found");
    if (host !== q.headers.host) return no("403 Forbidden"); // only pages from this server
    const address = addressOf(q);
    if (clients.size >= opts.maxClients || [...clients].filter((c) => c.address === address).length >= opts.maxPerAddress) return no("503 Busy");
    wss.handleUpgrade(q, socket, head, (ws) => arrive(ws, address));
  });
  const send = (c, m) => {
    if (c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > 1e6) return c.ws.terminate(); // hopelessly behind; it reconnects and gets the whole state
    c.ws.send(JSON.stringify(m));
    if (m.t === "bye") { c.room = null; c.ws.close(); }
  };
  const clean = (v) => String(v).normalize("NFC").replace(/[^\p{L}\p{N} ._'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
  function newCode() { let c; do c = Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(""); while (rooms.has(c)); return c; }

  function arrive(ws, address) {
    const c = { ws, address, id: null, name: "", room: null, budget: 200, at: Date.now(), live: true };
    clients.add(c);
    ws.on("pong", () => { c.live = true; });
    ws.on("error", () => {});
    ws.on("close", () => { clients.delete(c); if (c.room) c.room.gone(c, false); });
    ws.on("message", (raw, binary) => {
      const now = Date.now(); c.budget = Math.min(200, c.budget + (now - c.at) * 0.06) - 1; c.at = now; // 60 a second, bursts of 200
      if (c.budget < 0) return ws.close(1008, "Too many messages");
      let m; try { m = binary ? null : JSON.parse(raw); } catch (e) { m = null; }
      if (!m || typeof m !== "object" || typeof m.t !== "string") return ws.close(1003, "Bad message");
      if (m.t === "hi" && !c.id) return hello(c, m);
      if (!c.room) return;
      if (m.t === "leave") { const r = c.room; c.room = null; r.gone(c, true); return; }
      c.room.hear(c, m);
    });
  }
  function hello(c, m) {
    const refuse = (text) => send(c, { t: "bye", text });
    if (typeof m.key !== "string" || !/^[0-9a-f]{32}$/.test(m.key)) return refuse("This browser could not be recognized");
    c.name = clean(m.name); if (!c.name) return refuse("Enter a name with letters or digits");
    c.id = crypto.createHash("sha256").update(m.key).digest("hex").slice(0, 16); // the key itself is never stored or sent on
    let room = rooms.get(String(m.code || "").toUpperCase());
    if (m.code && !room) return refuse("No room has that code. It may have closed.");
    if (!room) {
      if (rooms.size >= opts.maxRooms) return refuse("The server is full. Try again later.");
      room = new Room(newCode(), { send, away: opts.away, onOver: (r) => scores.add(r) });
      rooms.set(room.code, room);
    }
    c.room = room;
    const no = room.enter(c);
    if (no) { c.room = null; refuse(no); }
  }

  // ---- clock ----
  let last = performance.now(), late = 0;
  const clock = setInterval(() => {
    const now = performance.now(), ms = now - last; last = now; late = Math.max(late, ms - 25);
    for (const r of rooms.values()) {
      let keep = false;
      try { keep = r.advance(ms); } catch (e) { console.error("room", r.code, "closed after an error:", e); for (const c of r.clients.values()) send(c, { t: "bye", text: "The match was stopped by a server error" }); }
      if (!keep) rooms.delete(r.code);
    }
  }, 25);
  const pulse = setInterval(() => { for (const c of clients) { if (!c.live) { c.ws.terminate(); continue; } c.live = false; c.ws.ping(); } }, 15000);

  return {
    web, rooms, clients, scores, lateness: () => { const v = late; late = 0; return v; },
    listen: (port, host) => new Promise((ok, bad) => { web.once("error", bad); web.listen(port, host, () => ok(web.address().port)); }),
    close: () => { clearInterval(clock); clearInterval(pulse); for (const c of clients) c.ws.terminate(); return new Promise((ok) => web.close(ok)); }
  };
}
module.exports = { createServer };

if (require.main === module) {
  const s = createServer({ data: process.env.DATA || path.join(__dirname, "data") });
  s.listen(+process.env.PORT || 8080, process.env.HOST).then((port) => console.log(`Dune Bastion: http://localhost:${port}`), (e) => { console.error(e.message); process.exit(1); });
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => s.close().then(() => process.exit(0)));
}
