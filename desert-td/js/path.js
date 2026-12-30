// Flow field over the desert rows: every open tile knows its distance to the city gate.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const { W, FIELD, GATES } = DTD.data.RULES;
  const N = W * FIELD;

  const isReserved = (x, y) => (y === 0 || y === FIELD - 1) && GATES.includes(x);

  function blockedGrid(towers, extra) {
    const g = new Uint8Array(N);
    for (const t of towers) g[t.y * W + t.x] = 1;
    if (extra) g[extra.y * W + extra.x] = 1;
    return g;
  }

  // Returns distances (-1 where unreachable or blocked).
  function field(towers, extra) {
    const g = blockedGrid(towers, extra);
    const dist = new Array(N).fill(-1);
    const q = new Int32Array(N);
    let head = 0, tail = 0;
    for (const gx of GATES) {
      const i = (FIELD - 1) * W + gx;
      dist[i] = 1; q[tail++] = i;
    }
    while (head < tail) {
      const i = q[head++], x = i % W, d = dist[i] + 1;
      if (i >= W && !g[i - W] && dist[i - W] < 0) { dist[i - W] = d; q[tail++] = i - W; }
      if (x > 0 && !g[i - 1] && dist[i - 1] < 0) { dist[i - 1] = d; q[tail++] = i - 1; }
      if (x < W - 1 && !g[i + 1] && dist[i + 1] < 0) { dist[i + 1] = d; q[tail++] = i + 1; }
      if (i + W < N && !g[i + W] && dist[i + W] < 0) { dist[i + W] = d; q[tail++] = i + W; }
    }
    return dist;
  }

  const open = (dist) => GATES.every((x) => dist[x] >= 0);

  // Next tile from (x, y). Going straight on wins ties, so routes look deliberate.
  function next(dist, x, y, dx, dy) {
    if (y >= FIELD - 1 && GATES.includes(x)) return [x, FIELD];
    const want = dist[y * W + x] - 1;
    const ok = (nx, ny) => nx >= 0 && nx < W && ny >= 0 && ny < FIELD && dist[ny * W + nx] === want;
    if ((dx || dy) && ok(x + dx, y + dy)) return [x + dx, y + dy];
    if (ok(x, y + 1)) return [x, y + 1];
    if (ok(x - 1, y)) return [x - 1, y];
    if (ok(x + 1, y)) return [x + 1, y];
    if (ok(x, y - 1)) return [x, y - 1];
    return [x, FIELD];
  }

  // The tiles a walker will visit, for drawing the route.
  function route(dist) {
    let x = GATES[0], y = 0, dx = 0, dy = 1;
    const out = [[x, -1], [x, y]];
    for (let i = 0; i < N && y < FIELD; i++) {
      const [nx, ny] = next(dist, x, y, dx, dy);
      dx = nx - x; dy = ny - y; x = nx; y = ny;
      out.push([x, y]);
    }
    return out;
  }

  DTD.path = { field, open, next, route, isReserved };
})(typeof globalThis !== "undefined" ? globalThis : this);
