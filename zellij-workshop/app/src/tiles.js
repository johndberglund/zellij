/* ============================================================
   ZELLIJ WORKSHOP — tiles
   ------------------------------------------------------------
   A tile is the union of one or more arrangement faces. The
   union is stored as boundary loops (an outer CCW loop plus
   optional CW holes) in LOCAL coordinates: the origin is the
   centroid of the outer loop, so a placed instance transforms
   its loops with  p' = R(θ) · F · p + position,  where F is the
   x-axis reflection  y → −y  and  θ = steps · 180°/n.
   ============================================================ */
window.ZW = window.ZW || {};
(function (ZW) {
  'use strict';

  // Glaze palette — tile fills cycle through these (first is default).
  var GLAZES = ['#ff670d', '#c2440a', '#0f6f6a', '#171717', '#f2b28a'];

  /* ---------- union of faces -> boundary loops -------------- */

  // faces: all arrangement faces (each with .hes = [{edge,u,v}]).
  // selected: Set of face indices. vmap: vertex-id -> {x,y} positions.
  // Returns array of loops (arrays of {x,y}); outer loops have
  // positive signed area, holes negative.
  function boundaryLoops(faces, selected, vmap) {
    // edge -> faces touching it
    var edgeFaces = new Map();
    faces.forEach(function (f, fi) {
      f.hes.forEach(function (he) {
        if (!edgeFaces.has(he.edge)) edgeFaces.set(he.edge, []);
        edgeFaces.get(he.edge).push(fi);
      });
    });

    // Boundary half-edges: belong to a selected face whose neighbour
    // across the edge is not selected.
    var out = new Map();   // vertex -> list of half-edges {to, ang}
    faces.forEach(function (f, fi) {
      if (!selected.has(fi)) return;
      f.hes.forEach(function (he) {
        var neighbours = edgeFaces.get(he.edge) || [];
        var shared = neighbours.some(function (other) {
          return other !== fi && selected.has(other);
        });
        if (shared) return;
        var a = vmap[he.u], b = vmap[he.v];
        if (!out.has(he.u)) out.set(he.u, []);
        out.get(he.u).push({
          to: he.v,
          ang: Math.atan2(b.y - a.y, b.x - a.x)
        });
      });
    });

    out.forEach(function (list) {
      list.sort(function (p, q) { return p.ang - q.ang; });
    });

    // Chain half-edges into loops: at vertex v continue with the
    // boundary half-edge just clockwise from the reverse direction.
    var visited = new Set();
    var loops = [];
    out.forEach(function (list, startU) {
      list.forEach(function (h0) {
        var startKey = startU + ':' + h0.to;
        if (visited.has(startKey)) return;
        var ids = [startU];
        var from = startU, cur = h0, guard = 0;
        while (guard++ < 100000) {
          visited.add(from + ':' + cur.to);
          var vlist = out.get(cur.to) || [];
          var rev = Math.atan2(-Math.sin(cur.ang), -Math.cos(cur.ang));
          // first boundary half-edge with angle strictly below rev (CCW order)
          var pick = null;
          for (var k = 0; k < vlist.length; k++) {
            if (vlist[k].ang < rev - 1e-12) pick = vlist[k];
            else break;
          }
          if (!pick) pick = vlist[vlist.length - 1];   // wrap around
          if (!pick) return;                            // broken boundary
          ids.push(cur.to);
          from = cur.to;
          cur = pick;
          if (from === startU && cur.to === h0.to) break;
        }
        if (ids.length < 3) return;
        var loop = ids.map(function (id) { return vmap[id]; });
        if (Math.abs(ZW.geo.polygonArea(loop)) > 1e-9) loops.push(loop);
      });
    });

    return loops;
  }

  /* ---------- cleanup & naming ------------------------------ */

  // Drop consecutive vertices that are (nearly) collinear.
  function cleanCollinear(loop, eps) {
    eps = eps || 1e-7;
    var changed = true;
    var pts = loop.slice();
    while (changed && pts.length > 3) {
      changed = false;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[(i - 1 + pts.length) % pts.length];
        var b = pts[i];
        var c = pts[(i + 1) % pts.length];
        var cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        var scale = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y);
        if (Math.abs(cross) < eps * Math.max(1, scale)) {
          pts.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return pts;
  }

  var POLY_NAMES = {
    3: 'Triangle', 4: 'Quadrilateral', 5: 'Pentagon', 6: 'Hexagon',
    7: 'Heptagon', 8: 'Octagon', 9: 'Nonagon', 10: 'Decagon',
    12: 'Dodecagon', 16: 'Hexadecagon'
  };

  // Name a tile from its cleaned outer loop: convex -> k-gon,
  // with r reflex vertices -> r-pointed star.
  function classifyLoop(loop) {
    var pts = cleanCollinear(loop);
    var area = ZW.geo.polygonArea(pts);
    var reflex = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[(i - 1 + pts.length) % pts.length];
      var b = pts[i];
      var c = pts[(i + 1) % pts.length];
      var cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (area > 0 ? cross < -1e-9 : cross > 1e-9) reflex++;
    }
    if (reflex > 0) {
      return { name: reflex + '-pointed star', vertices: pts.length, kind: 'star' };
    }
    var name = POLY_NAMES[pts.length] || pts.length + '-gon';
    return { name: name, vertices: pts.length, kind: 'polygon' };
  }

  /* ---------- starburst centres included in a tile ------------- */

  // A tile "includes" a starburst centre when the centre lies inside its
  // outer loop(s) and outside its holes, or on any boundary edge. Such
  // centres become snappable points of every instance of the tile, so
  // they are stored (centroid-relative, like the loops) on the tile.
  // loops: world-coordinate boundary loops; outerCount leading outers.
  function includedCenters(loops, outerCount, centers, tol) {
    var out = [];
    if (!loops.length || !centers || !centers.length) return out;
    function inArea(p) {
      var inOuter = false;
      for (var i = 0; i < loops.length; i++) {
        if (ZW.geo.pointInPolygon(loops[i], p.x, p.y)) {
          if (i < outerCount) inOuter = true;
          else return false;               // strictly inside a hole
        }
      }
      if (inOuter) return true;
      for (i = 0; i < loops.length; i++) {
        for (var j = 0; j < loops[i].length; j++) {
          if (ZW.geo.distToSegment(p, loops[i][j], loops[i][(j + 1) % loops[i].length]) <= tol) {
            return true;                   // on a boundary edge
          }
        }
      }
      return false;
    }
    centers.forEach(function (c) {
      if (inArea(c)) out.push({ x: c.x, y: c.y });
    });
    return out;
  }

  /* ---------- transforms ------------------------------------ */

  // Instance transform applied to a local point.
  // inst: { x, y, rot (steps), reflect (bool) },  step = 180°/n.
  function transformPoint(p, inst, n) {
    var x = p.x, y = p.y;
    if (inst.reflect) y = -y;                    // reflect over the x-axis
    var ang = inst.rot * Math.PI / n;
    var c = Math.cos(ang), s = Math.sin(ang);
    return { x: inst.x + c * x - s * y, y: inst.y + s * x + c * y };
  }

  function transformLoop(loop, inst, n) {
    return loop.map(function (p) { return transformPoint(p, inst, n); });
  }

  /* ---------- edge mating ----------------------------------- */

  // All outer-boundary edges of a tile, in local coordinates.
  function tileEdges(tile) {
    var edges = [];
    var oc = tile.outerCount || 1;
    for (var li = 0; li < oc; li++) {
      var loop = tile.loops[li];
      for (var i = 0; i < loop.length; i++) {
        edges.push({ a: loop[i], b: loop[(i + 1) % loop.length] });
      }
    }
    return edges;
  }

  // Try to mate one of the tile's edges onto a target world edge
  // (q1 -> q2, from a CCW outer loop, so the target's interior is on
  // its left). Only edges of (nearly) equal length can mate, and the
  // rotation must land on a multiple of 180°/n so the tile stays in
  // its own n-fold system. The tiles end up on opposite sides of the
  // shared edge. Returns {x, y, rot, reflect, dLen} or null.
  function mateToEdge(tile, n, reflect, q1, q2) {
    var edges = tileEdges(tile);
    var qAng = Math.atan2(q2.y - q1.y, q2.x - q1.x);
    var qLen = Math.hypot(q2.x - q1.x, q2.y - q1.y);
    var best = null;
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i];
      var ex = e.b.x - e.a.x, ey = e.b.y - e.a.y;
      var eLen = Math.hypot(ex, ey);
      if (Math.abs(eLen - qLen) > Math.max(1e-3, 0.002 * qLen)) continue;
      var eAng = Math.atan2(ey, ex);
      // Directed final angle of the edge is  rot·π/n + s·eAng  with
      // s = +1, or −1 when reflected (reflection flips the winding,
      // so a reflected tile mates parallel instead of anti-parallel).
      var required = reflect ? qAng : qAng + Math.PI;
      var s = reflect ? -eAng : eAng;
      var kFloat = (required - s) * n / Math.PI;
      var k = Math.round(kFloat);
      if (Math.abs(kFloat - k) * Math.PI / n > 0.005) continue;  // not in this system
      k = ((k % (2 * n)) + 2 * n) % (2 * n);
      var probe = { x: 0, y: 0, rot: k, reflect: reflect };
      var wa = transformPoint(e.a, probe, n);
      var wb = transformPoint(e.b, probe, n);
      var t = reflect
        ? { x: q1.x - wa.x, y: q1.y - wa.y }    // a→q1, b→q2
        : { x: q2.x - wa.x, y: q2.y - wa.y };   // a→q2, b→q1
      var err = reflect
        ? Math.hypot(wb.x + t.x - q2.x, wb.y + t.y - q2.y)
        : Math.hypot(wb.x + t.x - q1.x, wb.y + t.y - q1.y);
      if (err > 1e-6) continue;
      if (!best || Math.abs(eLen - qLen) < Math.abs(best.dLen)) {
        best = { x: t.x, y: t.y, rot: k, reflect: reflect, dLen: eLen - qLen };
      }
    }
    return best;
  }

  /* ---------- duplicate shape detection ---------------------- */

  // Max vertex-to-vertex distance between two loops over the best
  // alignment: any cyclic shift, either winding, any rotation
  // (translation is already gone — loops are centroid-relative).
  // Different vertex counts -> Infinity. `cap` lets callers bail out
  // as soon as the distance can't beat it.
  function loopDistance(a, b, cap) {
    var m = a.length;
    if (m !== b.length || m < 3) return Infinity;
    cap = cap || Infinity;
    var best = Infinity;
    var ux = a[1].x - a[0].x, uy = a[1].y - a[0].y;
    var lu = Math.hypot(ux, uy);
    if (lu < 1e-12) return Infinity;
    for (var rev = 0; rev < 2; rev++) {
      var q = rev ? [b[0]].concat(b.slice(1).reverse()) : b;
      for (var s = 0; s < m; s++) {
        var v0 = q[s], v1 = q[(s + 1) % m];
        var vx = v1.x - v0.x, vy = v1.y - v0.y;
        var lv = Math.hypot(vx, vy);
        if (lv < 1e-12) continue;
        var ang = Math.atan2(uy, ux) - Math.atan2(vy, vx);
        var ca = Math.cos(ang), sa = Math.sin(ang);
        var d2 = 0;
        for (var i = 0; i < m; i++) {
          var px = q[(i + s) % m].x - v0.x, py = q[(i + s) % m].y - v0.y;
          var dx = ca * px - sa * py - (a[i].x - a[0].x);
          var dy = sa * px + ca * py - (a[i].y - a[0].y);
          var dd = dx * dx + dy * dy;
          if (dd > d2) d2 = dd;
          if (d2 >= best || d2 >= cap * cap) break;
        }
        var d = Math.sqrt(d2);
        if (d < best) best = d;
        if (best === 0) return 0;
      }
    }
    return best;
  }

  // Distance between two tile shapes: ~0 = the same tile drawn
  // twice (float noise); small = same angles and proportions but
  // slightly different size (suspiciously similar); Infinity =
  // clearly different shapes. Compared loop by loop, so loop counts
  // and vertex counts must agree.
  function shapeDistance(tileA, tileB, cap) {
    var la = tileA.loops, lb = tileB.loops;
    if (!la || !lb || la.length !== lb.length) return Infinity;
    cap = cap || Infinity;
    var d = 0;
    for (var i = 0; i < la.length; i++) {
      var dl = loopDistance(la[i], lb[i], cap);
      if (dl > d) d = dl;
      if (d >= cap) break;
    }
    return d;
  }

  // Two tiles are the same shape well below this distance (picked /
  // imported geometry that snaps exactly agrees to ~1e-13).
  var SHAPE_EXACT_EPS = 1e-6;

  // Scan a library for a tile with the same shape as `loops`.
  // Returns { exact, close } — exact within SHAPE_EXACT_EPS (same
  // shape, full stop), close the nearest match within closeEps
  // (suspiciously similar, worth a warning).
  function findShapeMatch(tiles, loops, closeEps) {
    var probe = { loops: loops };
    var exact = null, close = null;
    for (var i = 0; i < tiles.length; i++) {
      var d = shapeDistance(tiles[i], probe, closeEps);
      if (d < SHAPE_EXACT_EPS) { exact = tiles[i]; break; }
      if (d < closeEps && (!close || d < close.dist)) {
        close = { tile: tiles[i], dist: d };
      }
    }
    return { exact: exact, close: close };
  }

  /* ---------- tile factory ---------------------------------- */

  var nextTileNumber = 1;

  // Build a tile record from selected faces of the arrangement.
  // Tile loops are stored relative to the outer-loop centroid.
  // centers: starburst centres — those inside the selection become
  // snappable points of the tile (stored centroid-relative).
  function createTile(faces, selected, vmap, centers) {
    var loops = boundaryLoops(faces, selected, vmap);
    if (!loops.length) return null;

    // Orient by nesting depth: a loop inside an even number of other
    // loops is an outer boundary (CCW); odd depth makes a hole (CW).
    // Disjoint pieces of the selection are all outer boundaries.
    function area(l) { return ZW.geo.polygonArea(l); }
    var depth = loops.map(function (loop, i) {
      var c = ZW.geo.interiorPoint(loop) || ZW.geo.polygonCentroid(loop);
      var d = 0;
      loops.forEach(function (other, j) {
        if (i === j) return;
        if (Math.abs(area(other)) > Math.abs(area(loop)) &&
            ZW.geo.pointInPolygon(other, c.x, c.y)) d++;
      });
      return d;
    });
    var outers = [], holes = [];
    loops.forEach(function (loop, i) {
      var a = area(loop);
      if (depth[i] % 2 === 0) outers.push(a > 0 ? loop : loop.slice().reverse());
      else holes.push(a < 0 ? loop : loop.slice().reverse());
    });
    // Remove duplicate/collinear vertices so every edge is a maximal
    // straight segment (mating matches whole edges by length).
    outers = outers.map(function (l) { return cleanCollinear(l); })
      .filter(function (l) { return l.length >= 3; });
    holes = holes.map(function (l) { return cleanCollinear(l); })
      .filter(function (l) { return l.length >= 3; });
    if (!outers.length) return null;
    // pivot = centroid of the largest outer loop
    var outerIdx = 0, best = 0;
    outers.forEach(function (loop, i) {
      var a = Math.abs(area(loop));
      if (a > best) { best = a; outerIdx = i; }
    });
    var pivot = ZW.geo.polygonCentroid(outers[outerIdx]);
    var worldLoops = loops;              // outers.concat(holes), world coords
    loops = outers.concat(holes);
    var worldLoops = loops;              // outers.concat(holes), world coords
    var local = loops.map(function (loop) {
      return loop.map(function (p) { return { x: p.x - pivot.x, y: p.y - pivot.y }; });
    });
    var centerPts = includedCenters(worldLoops, outers.length, centers, 1e-6);

    var info = classifyLoop(outers[outerIdx]);
    return {
      id: 'tile-' + Date.now().toString(36) + '-' + (nextTileNumber++),
      name: info.name,
      vertices: info.vertices,
      loops: local,
      centers: centerPts.map(function (p) {
        return { x: p.x - pivot.x, y: p.y - pivot.y };
      }),
      outerCount: outers.length,
      color: GLAZES[0]
    };
  }

  // Build a tile directly from a clicked polygon (compose mode).
  // Points are world coords; the tile is stored relative to its centroid.
  // centers: starburst centres inside the polygon become snappable
  // points of the tile.
  function tileFromPoints(pts, centers) {
    var clean = cleanCollinear(pts.slice());
    if (clean.length < 3) return null;
    if (Math.abs(ZW.geo.polygonArea(clean)) < 1e-9) return null;
    if (ZW.geo.polygonArea(clean) < 0) clean.reverse();   // outer loop CCW
    var pivot = ZW.geo.polygonCentroid(clean);
    var local = clean.map(function (p) {
      return { x: p.x - pivot.x, y: p.y - pivot.y };
    });
    var centerPts = includedCenters([clean], 1, centers, 1e-6);
    var info = classifyLoop(clean);
    return {
      id: 'tile-' + Date.now().toString(36) + '-' + (nextTileNumber++),
      name: info.name,
      vertices: info.vertices,
      loops: [local],
      centers: centerPts.map(function (p) {
        return { x: p.x - pivot.x, y: p.y - pivot.y };
      }),
      outerCount: 1,
      color: GLAZES[0]
    };
  }

  ZW.tiles = {
    GLAZES: GLAZES,
    tileFromPoints: tileFromPoints,
    boundaryLoops: boundaryLoops,
    cleanCollinear: cleanCollinear,
    classifyLoop: classifyLoop,
    transformPoint: transformPoint,
    transformLoop: transformLoop,
    tileEdges: tileEdges,
    mateToEdge: mateToEdge,
    loopDistance: loopDistance,
    shapeDistance: shapeDistance,
    findShapeMatch: findShapeMatch,
    SHAPE_EXACT_EPS: SHAPE_EXACT_EPS,
    createTile: createTile
  };
})(window.ZW);
