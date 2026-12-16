/* ============================================================
   ZELLIJ WORKSHOP — geometry engine
   ------------------------------------------------------------
   Lines in normal form  L = { nx, ny, c }  describe the set of
   points p with  p · n = c  (n is a unit normal).

   An n-fold starburst at center C is n pairs of parallel lines:
   for i = 0..n-1 the line direction is  θ = π·i/n,  the normal
   is  θ + π/2,  and the pair sits at offsets  ±0.5  from C,
   so the two lines of each pair are 1 unit apart.

   A starburst may be rotated: rot is measured in ζ units
   (1 unit = π/n radians, like instance rotations). Because the
   n directions repeat every π, the line set — and the whole
   crossing pattern — has period 1 in ζ units. Castera's 4-fold
   twist of 22.5° is rot = 0.5.

   The arrangement of all lines (clipped to a bounding rect) is
   turned into a planar graph and its bounded faces are extracted
   by half-edge traversal.
   ============================================================ */
window.ZW = window.ZW || {};
(function (ZW) {
  'use strict';

  var TOL_INSIDE = 1e-9;   // midpoint-in-rect tolerance
  var TOL_T = 1e-7;        // parameter merge tolerance along a line
  var TOL_AREA = 1e-7;     // minimum bounded-face area

  /* ---------- starburst construction ----------------------- */

  // All lines of one starburst at (cx, cy) for n folds, rotated by
  // rot ζ-units (directions π·i/n + rot·π/n; rot omitted/0 = classic).
  function starburstLines(cx, cy, n, rot) {
    var lines = [];
    var off = (rot || 0) * Math.PI / n;
    for (var i = 0; i < n; i++) {
      var theta = Math.PI * i / n + off;  // line direction
      var phi = theta + Math.PI / 2;      // normal direction
      var nx = Math.cos(phi), ny = Math.sin(phi);
      var base = cx * nx + cy * ny;
      lines.push({ nx: nx, ny: ny, c: base + 0.5 });
      lines.push({ nx: nx, ny: ny, c: base - 0.5 });
    }
    return lines;
  }

  // Traditional spacing: for n = 4 this gives  a = 2 + √2.
  function defaultSpacing(n) {
    return 1 + 1 / Math.tan(Math.PI / (2 * n));
  }

  function lineIntersect(l1, l2) {
    var d = l1.nx * l2.ny - l1.ny * l2.nx;
    if (Math.abs(d) < 1e-12) return null;
    return {
      x: (l1.c * l2.ny - l2.c * l1.ny) / d,
      y: (l1.nx * l2.c - l2.nx * l1.c) / d
    };
  }

  // A starburst's own crossings: every pair of its line families,
  // both offset lines of each — 4·C(n,2) points around the centre.
  // Used as grab handles / snap anchors when moving a starburst.
  function starburstCrossings(cx, cy, n, rot) {
    var lines = starburstLines(cx, cy, n, rot);   // [f0+, f0−, f1+, f1−, …]
    var pts = [];
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        for (var a = 0; a < 2; a++) {
          for (var b = 0; b < 2; b++) {
            var p = lineIntersect(lines[2 * i + a], lines[2 * j + b]);
            if (p) pts.push(p);
          }
        }
      }
    }
    return pts;
  }

  // Merge lines that are geometrically identical (same axis, same offset)
  // — happens e.g. when two starbursts share the line y = 0.5.
  function dedupeLines(lines) {
    var map = new Map();
    for (var k = 0; k < lines.length; k++) {
      var L = lines[k];
      var a = Math.atan2(L.ny, L.nx);
      if (a < 0) a += Math.PI;            // canonical normal angle in [0, π)
      var cnx = Math.cos(a), cny = Math.sin(a);
      var c = L.c;
      if (L.nx * cnx + L.ny * cny < 0) c = -c;   // match the canonical normal
      var key = Math.round(a * 1e9) + ':' + Math.round(c * 1e9);
      if (!map.has(key)) map.set(key, { nx: cnx, ny: cny, c: c });
    }
    return Array.from(map.values());
  }

  /* ---------- arrangement -> planar graph ------------------ */

  // lines: array of {nx, ny, c}.  rect: {minX, minY, maxX, maxY}.
  // Returns { verts:[{x,y}], edges:[{a,b}], faces:[{pts, area, hes}] }.
  function computeArrangement(lines, rect) {
    // The clipping rect takes part in the arrangement as 4 extra lines,
    // so faces that touch the boundary are closed polygons too.
    var sides = [
      { nx: 1, ny: 0, c: rect.maxX },
      { nx: -1, ny: 0, c: -rect.minX },
      { nx: 0, ny: 1, c: rect.maxY },
      { nx: 0, ny: -1, c: -rect.minY }
    ];
    var all = dedupeLines(lines.concat(sides));
    var i, j, k;

    // 1. Intersect every pair of non-parallel lines; store the
    //    intersection parameter t on both lines.
    var params = all.map(function () { return []; });
    for (i = 0; i < all.length; i++) {
      for (j = i + 1; j < all.length; j++) {
        var A = all[i], B = all[j];
        var det = A.nx * B.ny - A.ny * B.nx;          // cross(nA, nB)
        if (Math.abs(det) < 1e-12) continue;          // parallel
        // Solve  [nA]·p = cA , [nB]·p = cB  (Cramer's rule)
        var px = (A.c * B.ny - A.ny * B.c) / det;
        var py = (A.nx * B.c - A.c * B.nx) / det;
        // Parametrize line L as  p(t) = n·c + t·d  with d = (-ny, nx)
        params[i].push((px - A.nx * A.c) * (-A.ny) + (py - A.ny * A.c) * A.nx);
        params[j].push((px - B.nx * B.c) * (-B.ny) + (py - B.ny * B.c) * B.nx);
      }
    }

    // 2. Split each line into edges between consecutive parameters,
    //    keeping only segments whose midpoint lies inside the rect.
    var verts = [];
    var vertexIds = new Map();
    var edgeKeys = new Set();
    var edges = [];

    function vertexId(x, y) {
      var key = Math.round(x * 1e6) + ':' + Math.round(y * 1e6);
      var id = vertexIds.get(key);
      if (id === undefined) {
        id = verts.length;
        verts.push({ x: x, y: y });
        vertexIds.set(key, id);
      }
      return id;
    }

    for (i = 0; i < all.length; i++) {
      var L = all[i];
      var ts = params[i].slice().sort(function (a, b) { return a - b; });
      var uniq = [];
      for (k = 0; k < ts.length; k++) {
        if (!uniq.length || ts[k] - uniq[uniq.length - 1] > TOL_T) uniq.push(ts[k]);
      }
      var dx = -L.ny, dy = L.nx;
      var ox = L.nx * L.c, oy = L.ny * L.c;
      for (k = 0; k + 1 < uniq.length; k++) {
        var t0 = uniq[k], t1 = uniq[k + 1];
        var mx = ox + (t0 + t1) / 2 * dx, my = oy + (t0 + t1) / 2 * dy;
        if (mx < rect.minX - TOL_INSIDE || mx > rect.maxX + TOL_INSIDE ||
            my < rect.minY - TOL_INSIDE || my > rect.maxY + TOL_INSIDE) continue;
        var a = vertexId(ox + t0 * dx, oy + t0 * dy);
        var b = vertexId(ox + t1 * dx, oy + t1 * dy);
        if (a === b) continue;
        var key = a < b ? a + ':' + b : b + ':' + a;
        if (edgeKeys.has(key)) continue;
        edgeKeys.add(key);
        edges.push({ a: a, b: b });
      }
    }

    return { verts: verts, edges: edges, faces: buildFaces(verts, edges) };
  }

  /* ---------- shared planar-graph face walk ------------------ */

  // verts/edges (any planar graph) -> bounded CCW faces by half-edge
  // traversal. From half-edge u→v, continue at v with the half-edge just
  // before the twin (v→u) in CCW order: the face stays on the left, so
  // bounded faces come out CCW with positive area.
  function buildFaces(verts, edges) {
    var i, j, k;
    var adj = verts.map(function () { return []; });
    edges.forEach(function (e, id) {
      var A = verts[e.a], B = verts[e.b];
      adj[e.a].push({ to: e.b, ang: Math.atan2(B.y - A.y, B.x - A.x), edge: id });
      adj[e.b].push({ to: e.a, ang: Math.atan2(A.y - B.y, A.x - B.x), edge: id });
    });
    adj.forEach(function (list) {
      list.sort(function (p, q) { return p.ang - q.ang; });
    });

    var visited = new Set();
    var faces = [];

    for (i = 0; i < verts.length; i++) {
      for (j = 0; j < adj[i].length; j++) {
        var h0 = adj[i][j];
        if (visited.has(i + ':' + h0.to)) continue;

        var poly = [];
        var hes = [];
        var from = i, cur = h0, guard = 0;
        while (guard++ < 100000) {
          visited.add(from + ':' + cur.to);
          poly.push(from);
          hes.push({ edge: cur.edge, u: from, v: cur.to });
          var list = adj[cur.to];
          var twinIdx = -1;
          for (k = 0; k < list.length; k++) if (list[k].to === from) { twinIdx = k; break; }
          if (twinIdx === -1) { poly = null; break; }   // shouldn't happen
          var nxt = list[(twinIdx - 1 + list.length) % list.length];
          from = cur.to;
          cur = nxt;
          if (from === i && cur.to === h0.to) break;
        }
        if (!poly || poly.length < 3) continue;

        var area = 0;
        for (k = 0; k < poly.length; k++) {
          var P = verts[poly[k]], Q = verts[poly[(k + 1) % poly.length]];
          area += P.x * Q.y - Q.x * P.y;
        }
        area /= 2;
        if (area > TOL_AREA) {
          faces.push({
            pts: poly.map(function (id) { return verts[id]; }),
            area: area,
            hes: hes
          });
        }
      }
    }

    return faces;
  }

  /* ---------- segment arrangement ----------------------------- */

  // Intersection parameters of segments s and t: proper crossings and
  // collinear shared endpoints (overlaps, T-junctions). Appends the
  // parameter(s) on s to ps and on t to pt.
  function segCrossParams(s, t, ps, pt) {
    var ax = s.b.x - s.a.x, ay = s.b.y - s.a.y;
    var bx = t.b.x - t.a.x, by = t.b.y - t.a.y;
    var cx = t.a.x - s.a.x, cy = t.a.y - s.a.y;
    var den = ax * by - ay * bx;
    if (Math.abs(den) < 1e-12) {
      var la2 = ax * ax + ay * ay, lb2 = bx * bx + by * by;
      if (la2 < 1e-18 || lb2 < 1e-18) return;
      if (Math.abs(cx * ay - cy * ax) > 1e-9) return;    // parallel, distinct
      function clip01(v) { return v >= -1e-9 && v <= 1 + 1e-9 ? Math.min(1, Math.max(0, v)) : null; }
      var u;
      u = clip01((cx * ax + cy * ay) / la2);
      if (u !== null) ps.push(u);
      u = clip01(((t.b.x - s.a.x) * ax + (t.b.y - s.a.y) * ay) / la2);
      if (u !== null) ps.push(u);
      u = clip01((-cx * bx - cy * by) / lb2);
      if (u !== null) pt.push(u);
      u = clip01(((s.b.x - t.a.x) * bx + (s.b.y - t.a.y) * by) / lb2);
      if (u !== null) pt.push(u);
      return;
    }
    var u = (cx * by - cy * bx) / den;
    var v = (cx * ay - cy * ax) / den;
    if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return;
    ps.push(u);
    pt.push(v);
  }

  // Arrangement of a set of finite SEGMENTS clipped to rect: every pair
  // intersected (uniform-grid pruning), split at the crossings, then the
  // shared face walk. Unlike computeArrangement (infinite lines), this
  // cuts regions with bounded edges — used by pick mode so areas bounded
  // by tile edges become pickable regions too. Coincident sub-segments
  // (mated tile edges) merge through the shared edge-key dedupe.
  // segments: [{a:{x,y}, b:{x,y}}]; rect closes the outer faces.
  function computeSegmentArrangement(segments, rect) {
    var verts = [];
    var vertexIds = new Map();
    var edgeKeys = new Set();
    var edges = [];

    function vertexId(x, y) {
      var key = Math.round(x * 1e6) + ':' + Math.round(y * 1e6);
      var id = vertexIds.get(key);
      if (id === undefined) {
        id = verts.length;
        verts.push({ x: x, y: y });
        vertexIds.set(key, id);
      }
      return id;
    }

    if (!segments.length) return { verts: verts, edges: edges, faces: [] };

    // uniform grid over the rect; segments go into every cell their
    // bounding box touches (clamped), only for pair pruning
    var CELLS = 128;
    var spanX = Math.max(rect.maxX - rect.minX, 1e-6);
    var spanY = Math.max(rect.maxY - rect.minY, 1e-6);
    var cw = spanX / CELLS, ch = spanY / CELLS;
    var grid = new Map();
    function cellKey(ix, iy) { return ix * 100003 + iy; }
    var params = segments.map(function () { return []; });
    segments.forEach(function (s, si) {
      var ix0 = Math.max(0, Math.floor((Math.min(s.a.x, s.b.x) - rect.minX) / cw));
      var ix1 = Math.min(CELLS - 1, Math.floor((Math.max(s.a.x, s.b.x) - rect.minX) / cw));
      var iy0 = Math.max(0, Math.floor((Math.min(s.a.y, s.b.y) - rect.minY) / ch));
      var iy1 = Math.min(CELLS - 1, Math.floor((Math.max(s.a.y, s.b.y) - rect.minY) / ch));
      for (var ix = ix0; ix <= ix1; ix++) {
        for (var iy = iy0; iy <= iy1; iy++) {
          var key = cellKey(ix, iy);
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(si);
        }
      }
    });

    var tested = new Set();
    grid.forEach(function (idxs) {
      for (var i = 0; i < idxs.length; i++) {
        for (var j = i + 1; j < idxs.length; j++) {
          var a = idxs[i], b = idxs[j];
          var key = a < b ? a * 1000003 + b : b * 1000003 + a;
          if (tested.has(key)) continue;
          tested.add(key);
          segCrossParams(segments[a], segments[b], params[a], params[b]);
        }
      }
    });

    // split each segment at its parameters, keep sub-segments inside rect
    segments.forEach(function (s, si) {
      var ts = params[si].slice().sort(function (a, b) { return a - b; });
      var uniq = [0];
      for (var k = 0; k < ts.length; k++) {
        if (ts[k] > 0 && ts[k] < 1 &&
            ts[k] - uniq[uniq.length - 1] > TOL_T) uniq.push(ts[k]);
      }
      uniq.push(1);
      for (k = 0; k + 1 < uniq.length; k++) {
        var t0 = uniq[k], t1 = uniq[k + 1];
        var ax = s.a.x + (s.b.x - s.a.x) * t0, ay = s.a.y + (s.b.y - s.a.y) * t0;
        var bx = s.a.x + (s.b.x - s.a.x) * t1, by = s.a.y + (s.b.y - s.a.y) * t1;
        var mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (mx < rect.minX - TOL_INSIDE || mx > rect.maxX + TOL_INSIDE ||
            my < rect.minY - TOL_INSIDE || my > rect.maxY + TOL_INSIDE) continue;
        var va = vertexId(ax, ay), vb = vertexId(bx, by);
        if (va === vb) continue;
        var ekey = va < vb ? va + ':' + vb : vb + ':' + va;
        if (edgeKeys.has(ekey)) continue;
        edgeKeys.add(ekey);
        edges.push({ a: va, b: vb });
      }
    });

    return { verts: verts, edges: edges, faces: buildFaces(verts, edges) };
  }

  /* ---------- polygon helpers ------------------------------ */

  function polygonArea(pts) {
    var s = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      s += p.x * q.y - q.x * p.y;
    }
    return s / 2;
  }

  function polygonCentroid(pts) {
    var a = polygonArea(pts), cx = 0, cy = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      var w = p.x * q.y - q.x * p.y;
      cx += (p.x + q.x) * w;
      cy += (p.y + q.y) * w;
    }
    if (Math.abs(a) < 1e-12) return { x: pts[0].x, y: pts[0].y };
    return { x: cx / (6 * a), y: cy / (6 * a) };
  }

  function pointInPolygon(pts, x, y) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var pi = pts[i], pj = pts[j];
      if ((pi.y > y) !== (pj.y > y) &&
          x < (pj.x - pi.x) * (y - pi.y) / (pj.y - pi.y) + pi.x) {
        inside = !inside;
      }
    }
    return inside;
  }

  // Return a point guaranteed strictly inside simple polygon pts (even if
  // pts is non-convex so its centroid lies outside). Tries centroid first;
  // falls back to horizontal scanlines midway between distinct vertex y's.
  function interiorPoint(pts) {
    if (!pts || pts.length < 3) return null;
    var c = polygonCentroid(pts);
    if (pointInPolygon(pts, c.x, c.y)) {
      var minD = Infinity;
      for (var i = 0; i < pts.length; i++) {
        var d = distToSegment(c, pts[i], pts[(i + 1) % pts.length]);
        if (d < minD) minD = d;
      }
      if (minD > 1e-7) return c;
    }
    var ys = pts.map(function (p) { return p.y; }).sort(function (a, b) { return a - b; });
    var uy = [];
    for (var k = 0; k < ys.length; k++) {
      if (!uy.length || ys[k] - uy[uy.length - 1] > 1e-9) uy.push(ys[k]);
    }
    var bestPt = null, bestScore = -1;
    for (var s = 0; s + 1 < uy.length; s++) {
      var dy = uy[s + 1] - uy[s];
      var yMid = (uy[s] + uy[s + 1]) / 2;
      var xs = [];
      for (var e = 0; e < pts.length; e++) {
        var a = pts[e], b = pts[(e + 1) % pts.length];
        if ((a.y > yMid) !== (b.y > yMid)) {
          xs.push(a.x + (b.x - a.x) * (yMid - a.y) / (b.y - a.y));
        }
      }
      xs.sort(function (u, v) { return u - v; });
      for (var m = 0; m + 1 < xs.length; m += 2) {
        var dx = xs[m + 1] - xs[m];
        var score = Math.min(dx, dy);
        if (score > bestScore) {
          bestScore = score;
          bestPt = { x: (xs[m] + xs[m + 1]) / 2, y: yMid };
        }
      }
    }
    return bestPt || c;
  }

  function polygonBBox(pts) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  // Distance from point p to segment a-b.
  function distToSegment(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var l2 = dx * dx + dy * dy;
    var t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /* ---------- rivers --------------------------------------- */

  // Admissible river-leg lengths for n-fold work: non-negative integer
  // combinations of 1 and the diagonal terms 2·cos(kπ/n), i.e. the
  // cyclotomic ring Z[2·cos(π/n)]. For n = 4 the ladder begins
  // 1, √2, 2, 1+√2, 2+√2, … — Castera's 1, 1+√2, 2+√2 are all there.
  // Each entry: { v: numeric length, coeffs: per-term coefficients }.
  function riverLadder(n) {
    var zeta = Math.PI / n;
    var terms = [1];
    for (var k = 1; k <= Math.floor((n - 1) / 2); k++) {
      var d = 2 * Math.cos(k * zeta);
      if (terms.every(function (t) { return Math.abs(t - d) > 1e-9; })) terms.push(d);
    }
    var maxLen = 2 * defaultSpacing(n);
    var COEFF_CAP = 4;
    var vals = [];
    var coeffs = [];
    (function rec(idx, acc) {
      if (acc > maxLen + 1e-9) return;
      if (idx === terms.length) {
        if (acc >= 1 - 1e-9 &&
            vals.every(function (e) { return Math.abs(e.v - acc) > 1e-9; })) {
          vals.push({ v: acc, coeffs: coeffs.slice() });
        }
        return;
      }
      for (var c = 0; c <= COEFF_CAP; c++) {
        coeffs[idx] = c;
        rec(idx + 1, acc + c * terms[idx]);
      }
    })(0, 0);
    vals.sort(function (a, b) { return a.v - b.v; });
    return { terms: terms, vals: vals };
  }

  // Human-readable closed form where we know one: n=4 uses √2,
  // n=5 uses φ (with 2cos 72° = φ−1 folded into the basis), n=6 uses √3.
  // Anything else falls back to the decimal value.
  function riverLengthLabel(n, entry) {
    function num(x) {
      var s = (Math.round(x * 10000) / 10000).toString();
      return s;
    }
    function combo(a, b, sym, v) {
      var parts = [];
      if (a) parts.push({ neg: a < 0, s: String(Math.abs(a)) });
      if (b) parts.push({ neg: b < 0, s: (Math.abs(b) === 1 ? '' : Math.abs(b)) + sym });
      if (!parts.length) return num(v);
      var out = (parts[0].neg ? '−' : '') + parts[0].s;
      for (var i = 1; i < parts.length; i++) {
        out += parts[i].neg ? ' − ' + parts[i].s : ' + ' + parts[i].s;
      }
      return num(v) + ' = ' + out;
    }
    var c = entry.coeffs;
    if (n === 4) return combo(c[0] || 0, c[1] || 0, '√2', entry.v);
    if (n === 5) {
      var A = (c[0] || 0) - (c[2] || 0);          // 2cos72° = φ−1
      var B = (c[1] || 0) + (c[2] || 0);
      return combo(A, B, 'φ', entry.v);
    }
    if (n === 6) return combo(c[0] || 0, c[1] || 0, '√3', entry.v);
    return num(entry.v);
  }

  /* ---------- exports -------------------------------------- */
  ZW.geo = {
    starburstLines: starburstLines,
    defaultSpacing: defaultSpacing,
    starburstCrossings: starburstCrossings,
    lineIntersect: lineIntersect,
    riverLadder: riverLadder,
    riverLengthLabel: riverLengthLabel,
    dedupeLines: dedupeLines,
    computeArrangement: computeArrangement,
    computeSegmentArrangement: computeSegmentArrangement,
    polygonArea: polygonArea,
    polygonCentroid: polygonCentroid,
    pointInPolygon: pointInPolygon,
    interiorPoint: interiorPoint,
    polygonBBox: polygonBBox,
    distToSegment: distToSegment
  };
})(window.ZW);
