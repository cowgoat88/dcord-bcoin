// The connection to a game server. Only pages that the server itself serves carry the "dune-online"
// mark; everywhere else `available` is false and the game is single-player.
// The server runs the match. It sends commands with their ticks, and this page replays them.
(function (root) {
  "use strict";
  const DTD = root.DTD, KEY = "duneBastion.me";
  let ws = null, wanted = false, tries = 0, timer = 0;

  const me = (() => {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* storage is blocked: a new identity each visit */ }
    if (o && typeof o.key === "string") return o;
    const b = crypto.getRandomValues(new Uint8Array(16));
    return { key: [...b].map((v) => v.toString(16).padStart(2, "0")).join(""), name: "", id: "" };
  })();
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(me)); } catch (e) { /* see above */ } };

  const net = {
    available: !!document.querySelector('meta[name="dune-online"]'),
    me, room: null, note: "", code: /^#[A-Za-z]{5}$/.test(location.hash) ? location.hash.slice(1).toUpperCase() : "",
    send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); },
    enter(code, name) { // an empty code makes a new room
      me.name = name.trim(); keep();
      if (!me.name) return say("Enter a name first");
      net.code = code.trim().toUpperCase();
      if (net.code && !/^[A-Z]{5}$/.test(net.code)) return say("A room code has five letters");
      wanted = true; tries = 0; open();
    },
    leave() {
      net.send({ t: "leave" }); wanted = false; clearTimeout(timer);
      if (ws) { ws.onclose = null; ws.close(); ws = null; }
      net.room = null; net.code = ""; net.note = ""; history.replaceState(null, "", location.pathname + location.search);
      DTD.game.offline();
    }
  };
  function say(text) { net.note = text; DTD.ui.onRoom(); }

  function open() {
    clearTimeout(timer);
    if (ws) { ws.onclose = null; ws.close(); }
    say("Connecting…");
    const mine = ws = new WebSocket(new URL("ws", location.href.split("#")[0]).href.replace(/^http/, "ws"));
    ws.onopen = () => net.send({ t: "hi", key: me.key, name: me.name, code: net.code });
    ws.onmessage = (e) => { if (ws === mine) hear(JSON.parse(e.data)); };
    ws.onclose = () => {
      ws = null;
      if (!wanted) return;
      if (tries++ > 40) { wanted = false; net.room = null; return say("The server cannot be reached"); }
      say("Connection lost. Reconnecting…"); if (DTD.game.online) DTD.ui.toast(net.note);
      timer = setTimeout(open, Math.min(5000, 300 * tries));
    };
  }

  function hear(m) {
    if (m.t === "room") {
      net.room = m; net.code = m.code; me.id = m.id; keep(); tries = 0; net.note = "";
      history.replaceState(null, "", "#" + m.code); DTD.ui.onRoom();
    } else if (m.t === "start") DTD.game.join(m);
    else if (m.t === "go") DTD.game.feed(m);
    else if (m.t === "no") { DTD.game.refused(); DTD.ui.toast(m.text); }
    else if (m.t === "bye") { wanted = false; net.room = null; say(m.text); if (DTD.game.online) { DTD.game.offline(); location.reload(); } }
  }

  DTD.net = net;
})(typeof globalThis !== "undefined" ? globalThis : this);
