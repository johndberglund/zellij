/* ============================================================
   ZELLIJ WORKSHOP — application
   ------------------------------------------------------------
   Modes
     design   one canvas for everything: starburst centres,
              lines, rivers, tiles (pick, draw, stamp, move)
     pick     click arrangement regions — bounded by starburst
              lines, extra lines and tile edges — to make tiles

   State is plain data; the canvas is redrawn on demand. The
   workspace (system, centres, tiles, composition) is stored in
   this browser's localStorage only.
   ============================================================ */
window.ZW = window.ZW || {};
(function (ZW) {
  'use strict';

  var geo = ZW.geo, T = ZW.tiles, R = ZW.render;

  var LS_KEY = 'zellij-workshop-1';
  var CLICK_TOLERANCE = 5;      // px: click vs drag
  var CENTER_HIT = 9;           // px: grabbing a starburst centre
  var SNAP_DIST = 12;           // px: vertex snapping while composing

  /* ---------------- state ---------------------------------- */

  var state = {
    n: 4,
    spacing: geo.defaultSpacing(4),
    centers: [],
    preset: null,              // 'pair' | 'rhombus' | 'square' | null(custom)
    clipRect: null,
    verts: [], edges: [], faces: [],
    selection: new Set(),
    tiles: [],
    instances: [],
    extras: [],              // construction lines (line extras cut the arrangement)
    rivers: [],              // closed 1-unit-wide loops between starburst centres
    symmetry: null,          // stamping symmetry {x, y, kind:'C'|'D', b, rot}
    mode: 'design',
    opts: { grid: true, snap: true, construction: true, mating: true },
    view: R.createView()
  };

  var ui = {
    hoverFace: null,
    hoverFaces: null,
    hoverCenter: null,
    dragCenter: null,
    selectedCenter: null,     // index into state.centers (like dragCenter)
    rotDiv: 1,
    extraPetals: 0,
    selectedInstances: new Set(),
    selectedExtra: null,
    armedTileId: null,
    armedExtra: null,         // 'starburst' | 'line' | null
    armedExtraRot: 0,         // rotation applied to the next dropped extra
    symArmed: false,          // symmetry-placement tool active
    symSelected: false,       // the symmetry centre is selected
    liveOrbit: null,          // { kind, primary, members } — symmetric copies linked while adjusting
    dragSym: null,
    armedRot: 0,
    armedReflect: false,
    ghost: null,
    ghostCopies: null,
    ghostExtra: null,
    ghostExtraCopies: null,
    drawing: null,            // { pts: [], cursor: null } — draw-tile polyline
    marquee: null,            // { x0, y0, x1, y1, additive } — screen coords
    clipboard: [],            // copied group, relative to its bbox min
    lastCursor: null,         // last cursor world position (paste target)
    panning: false,
    panStart: null,
    spaceDown: false,
    downPos: null,
    addCenterGhost: null,     // snapped preview position of the add-centre tool
    addCenterGhostCopies: null,
    dragInstance: null,       // { id, startX, startY, origins, vertex }
    dragExtra: null,
    centerSnap: null,         // vertex the dragged centre is snapped to
    centerSnapTargets: null,  // crossings of the other starbursts
    dragGrab: null,           // centre→grabbed-crossing offset while dragging
    hoverCrossing: null,      // own-crossing under the cursor (design mode)
    riverArmed: false,        // river pen active
    river: null,              // { pts: [], cand } — river being drawn
    selectedRiver: null,
    spacingPick: null,        // { first, cursor } — measuring a from two centres
    needsDraw: false
  };

  /* ---------------- dom ------------------------------------ */

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('cv');
  var el = {
    readout: $('readout'), hint: $('hint'), stats: $('stats'),
    nVal: $('n-val'), nInfo: $('n-info'),
    spacing: $('spacing'), spacingNum: $('spacing-num'),
    addCenter: $('add-center'), centersList: $('centers-list'),
    selCount: $('sel-count'), makeTile: $('make-tile'), clearSel: $('clear-sel'),
    tileList: $('tile-list'), tilesEmpty: $('tiles-empty'),
    rotNeg: $('rot-neg'), rotPos: $('rot-pos'),
    rotDiv: $('rot-div'), rotDivEcho: $('rot-div-echo'),
    petals: $('petals'), petalsEcho: $('petals-echo'),
    optGrid: $('opt-grid'), optSnap: $('opt-snap'), optConstruction: $('opt-construction'),
    optMating: $('opt-mating'),
    selInst: $('sel-inst'), deleteInstance: $('delete-instance'),
    mergeTiles: $('merge-tiles'), subtractTiles: $('subtract-tiles'),
    saveProject: $('save-project'), loadProject: $('load-project'),
    loadFile: $('load-file'), exportSvg: $('export-svg'),
    importTiles: $('import-tiles'), importTilesFile: $('import-tiles-file'),
    addStarburst: $('add-starburst'), addLine: $('add-line'),
    drawTile: $('draw-tile'), addSymmetry: $('add-symmetry'),
    drawRiver: $('draw-river'), presetRow: $('preset-row'), pickSpacing: $('pick-spacing'),
    modalBackdrop: $('modal-backdrop'), modalTitle: $('modal-title'),
    modalBody: $('modal-body'), modalButtons: $('modal-buttons')
  };

  function setExtraButtonsPressed() {
    el.addLine.setAttribute('aria-pressed', String(ui.armedExtra === 'line'));
    if (el.addStarburst) el.addStarburst.setAttribute('aria-pressed', String(ui.armedExtra === 'starburst'));
  }

  /* ---------------- arrangement ---------------------------- */

  function rebuild() {
    state.selection.clear();
    ui.hoverFace = null;
    ui.hoverFaces = null;
    pickDirty = true;
    if (!state.centers.length && !state.extras.length) {
      state.verts = []; state.edges = []; state.faces = []; state.clipRect = null;
    } else {
      var lines = [];
      state.centers.forEach(function (c) {
        lines = lines.concat(geo.starburstLines(c.x, c.y, c.petals || state.n, c.rot));
      });
      // line extras are first-class arrangement lines: they cut regions
      // (pick mode) and contribute crossings exactly like starburst lines
      state.extras.forEach(function (ex) {
        if (ex.type === 'line') lines.push(lineExtraLine(ex));
      });
      var bb = contentBBox(state.centers.concat(state.extras));
      var margin = 2.4;
      state.clipRect = {
        minX: bb.minX - margin, minY: bb.minY - margin,
        maxX: bb.maxX + margin, maxY: bb.maxY + margin
      };
      var arr = geo.computeArrangement(lines, state.clipRect);
      state.verts = arr.verts;
      state.edges = arr.edges;
      state.faces = arr.faces;
    }
    updateStats();
    updateSelectionUI();
    requestDraw();
  }

  function contentBBox(points) {
    var bb = geo.polygonBBox(points);
    if (state.instances.length) {
      state.instances.forEach(function (inst) {
        var tile = R.tileById(state, inst.tileId);
        if (!tile) return;
        tile.loops.forEach(function (loop) {
          var bb2 = geo.polygonBBox(T.transformLoop(loop, inst, state.n));
          bb.minX = Math.min(bb.minX, bb2.minX); bb.maxX = Math.max(bb.maxX, bb2.maxX);
          bb.minY = Math.min(bb.minY, bb2.minY); bb.maxY = Math.max(bb.maxY, bb2.maxY);
        });
      });
    }
    return bb;
  }

  // Normal form of a line extra: p·n = c, direction rot·ζ.
  function lineExtraLine(ex) {
    var ang = ex.rot * Math.PI / state.n;
    var nx = -Math.sin(ang), ny = Math.cos(ang);
    return { nx: nx, ny: ny, c: ex.x * nx + ex.y * ny };
  }

  function onBorderEdge(a, b, r) {
    return (Math.abs(a.x - r.minX) < 1e-6 && Math.abs(b.x - r.minX) < 1e-6) ||
           (Math.abs(a.x - r.maxX) < 1e-6 && Math.abs(b.x - r.maxX) < 1e-6) ||
           (Math.abs(a.y - r.minY) < 1e-6 && Math.abs(b.y - r.minY) < 1e-6) ||
           (Math.abs(a.y - r.maxY) < 1e-6 && Math.abs(b.y - r.maxY) < 1e-6);
  }

  /* ---------------- pick arrangement -------------------------
     Pick regions come from the SEGMENT arrangement: the skeleton
     (starburst + line-extra edges) plus every placed tile's edges
     (outers and holes), so areas bounded by lines or tiles are
     pickable too. Computed lazily and cached; any change to the
     skeleton or the composition dirties it. */

  var pickArr = null;
  var pickDirty = true;

  function invalidatePick() { pickDirty = true; }

  function getPickArrangement() {
    if (pickArr && !pickDirty) return pickArr;
    pickDirty = false;
    ui.hoverFace = null;
    ui.hoverFaces = null;
    if (!state.clipRect) {
      pickArr = { verts: [], edges: [], faces: [] };
    } else {
      var eps = 1e-9, margin = 2.4;
      var instBB = null;
      state.instances.forEach(function (inst) {
        var tile = R.tileById(state, inst.tileId);
        if (!tile) return;
        var oc = tile.outerCount || 1;
        for (var li = 0; li < oc; li++) {
          var bb = geo.polygonBBox(T.transformLoop(tile.loops[li], inst, state.n));
          instBB = instBB ? {
            minX: Math.min(instBB.minX, bb.minX), minY: Math.min(instBB.minY, bb.minY),
            maxX: Math.max(instBB.maxX, bb.maxX), maxY: Math.max(instBB.maxY, bb.maxY)
          } : bb;
        }
      });
      var rect = state.clipRect, extended = false;
      if (instBB && (instBB.minX < rect.minX - eps || instBB.minY < rect.minY - eps ||
                     instBB.maxX > rect.maxX + eps || instBB.maxY > rect.maxY + eps)) {
        rect = {
          minX: Math.min(state.clipRect.minX, instBB.minX - margin),
          minY: Math.min(state.clipRect.minY, instBB.minY - margin),
          maxX: Math.max(state.clipRect.maxX, instBB.maxX + margin),
          maxY: Math.max(state.clipRect.maxY, instBB.maxY + margin)
        };
        extended = true;
      }
      var segs = [];
      state.edges.forEach(function (e) {
        var a = state.verts[e.a], b = state.verts[e.b];
        // when the rect grew past the clip rect, its border is an artifact —
        // drop it (arrangement lines simply dangle there) and close the
        // outer faces on the new rect's border instead
        if (extended && onBorderEdge(a, b, state.clipRect)) return;
        segs.push({ a: a, b: b });
      });
      state.instances.forEach(function (inst) {
        var tile = R.tileById(state, inst.tileId);
        if (!tile) return;
        tile.loops.forEach(function (loop) {
          var wl = T.transformLoop(loop, inst, state.n);
          for (var i = 0; i < wl.length; i++) {
            segs.push({ a: wl[i], b: wl[(i + 1) % wl.length] });
          }
        });
      });
      if (extended) {
        segs.push({ a: { x: rect.minX, y: rect.minY }, b: { x: rect.maxX, y: rect.minY } });
        segs.push({ a: { x: rect.maxX, y: rect.minY }, b: { x: rect.maxX, y: rect.maxY } });
        segs.push({ a: { x: rect.maxX, y: rect.maxY }, b: { x: rect.minX, y: rect.maxY } });
        segs.push({ a: { x: rect.minX, y: rect.maxY }, b: { x: rect.minX, y: rect.minY } });
      }
      pickArr = geo.computeSegmentArrangement(segs, rect);
    }
    if (state.selection.size) {
      state.selection.clear();
      updateSelectionUI();
    }
    return pickArr;
  }

  // Snap targets for dragging a starburst centre, all STATIC ones computed
  // once at drag start so they don't shift under the cursor: the other
  // centres, the crossings of all *other* starbursts' lines (infinite-line
  // pairs), every tile vertex and tile-included starburst centre, the
  // extra anchors and extra×extra crossings, and every crossing of the
  // other lines with tile edges and extra-line segments. Intersections
  // involving the dragged centre's OWN lines (or of tile edges with each
  // other / with the skeleton) move as it drags, so those are added live
  // per cursor position in the pointermove handler — see crossingTargetsNear.
  function buildCenterSnapTargets(exclude) {
    var targets = [];
    var lines = [];
    var exclSet = exclude instanceof Set ? exclude : null;
    state.centers.forEach(function (c, i) {
      if (exclSet ? exclSet.has(c) : i === exclude) return;
      targets.push({ x: c.x, y: c.y });
      lines = lines.concat(geo.starburstLines(c.x, c.y, c.petals || state.n, c.rot));
    });
    // Every pairwise crossing of the other starbursts' lines — including
    // crossings where the two lines come from *different* starbursts.
    // Lines are infinite, so no clip box: near-parallel pairs are dropped
    // by lineIntersect, and only targets within snap range ever fire.
    for (var i = 0; i < lines.length; i++) {
      for (var j = i + 1; j < lines.length; j++) {
        var p = geo.lineIntersect(lines[i], lines[j]);
        if (p) targets.push(p);
      }
    }
    // Tile vertices, tile-included starburst centres, and the segments
    // for the line crossings below.
    var segs = [];
    state.instances.forEach(function (inst) {
      var tile = R.tileById(state, inst.tileId);
      if (!tile) return;
      var oc = tile.outerCount || 1;
      for (var li = 0; li < oc; li++) {
        tile.loops[li].forEach(function (p) {
          targets.push(T.transformPoint(p, inst, state.n));
        });
      }
      if (tile.centers) {
        tile.centers.forEach(function (p) {
          targets.push(T.transformPoint(p, inst, state.n));
        });
      }
      segs = segs.concat(instanceEdgesWorld(tile, inst));
    });
    var extraSegs = [];
    state.extras.forEach(function (ex) {
      targets.push({ x: ex.x, y: ex.y });          // the extra's own anchor
      extraSegs = extraSegs.concat(extraSegments(ex));
      if (ex.type === 'line') segs = segs.concat(extraSegments(ex));
    });
    // The other starbursts' lines × tile edges and extra-line segments:
    // line×segment tests are cheap (line count is small), so this stays
    // flat even with thousands of placed tiles.
    lines.forEach(function (L) {
      segs.forEach(function (s) {
        var p = lineSegIntersect(L, s);
        if (p) targets.push(p);
      });
    });
    // Extra × extra crossings (few extras, so the all-pairs pass is tiny)
    for (var a = 0; a < extraSegs.length; a++) {
      for (var b = a + 1; b < extraSegs.length; b++) {
        var xp = segCross(extraSegs[a], extraSegs[b]);
        if (xp) targets.push(xp);
      }
    }
    return targets;
  }

  // Intersection of the infinite line L = {nx, ny, c} with segment s.
  function lineSegIntersect(L, s) {
    var dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    var den = L.nx * dx + L.ny * dy;
    if (Math.abs(den) < 1e-12) return null;
    var t = (L.c - L.nx * s.a.x - L.ny * s.a.y) / den;
    if (t < -1e-9 || t > 1 + 1e-9) return null;
    return { x: s.a.x + t * dx, y: s.a.y + t * dy };
  }

  /* ---------------- rivers ---------------------------------- */

  var nextRiver = 1;
  var ladderCache = null;     // { n, ladder }

  function riverLadder() {
    if (!ladderCache || ladderCache.n !== state.n) {
      ladderCache = { n: state.n, ladder: geo.riverLadder(state.n) };
    }
    return ladderCache.ladder;
  }

  // Constrain a river leg: direction snaps to the nearest of the 2n
  // starburst directions, length is exactly the spacing a (the default
  // distance between adjacent centres). Because the leg runs exactly
  // along a starburst direction, the two endpoint starbursts' lines in
  // that direction coincide — the river band is always exactly 1 unit wide.
  function riverConstrain(from, cursor) {
    var zeta = Math.PI / state.n;
    var dx = cursor.x - from.x, dy = cursor.y - from.y;
    var k = Math.round(Math.atan2(dy, dx) / zeta);
    var d = { x: Math.cos(k * zeta), y: Math.sin(k * zeta) };
    var t = dx * d.x + dy * d.y;
    if (t < 0) { k += state.n; d = { x: -d.x, y: -d.y }; t = -t; }
    k = ((k % (2 * state.n)) + 2 * state.n) % (2 * state.n);
    var len = state.spacing;
    var exact = null;          // closed form when the ladder knows this length
    riverLadder().vals.forEach(function (e) {
      if (Math.abs(e.v - len) < 1e-9) exact = e;
    });
    var cand = {
      x: from.x + d.x * len,
      y: from.y + d.y * len,
      dir: k, len: len,
      label: trimDeg(k * 180 / state.n) + '° · L ' +
             (exact ? geo.riverLengthLabel(state.n, exact) : String(round5(len)))
    };
    // …then let the leg end exactly on an existing centre when close
    var cd = vertexSnapDelta([cand], state.centers);
    if (cd) { cand.x += cd.dx; cand.y += cd.dy; }
    return cand;
  }

  // Starting point of a river: snap to a centre, crossing, tile vertex,
  // tile centre or any intersection of the construction lines.
  function riverStartSnap(w) {
    var targets = collectTargetVertices(null).concat(crossingTargetsNear([w]));
    var vd = vertexSnapDelta([w], targets);
    return vd ? { x: w.x + vd.dx, y: w.y + vd.dy } : { x: w.x, y: w.y };
  }

  function riverAt(w) {
    for (var i = state.rivers.length - 1; i >= 0; i--) {
      var pts = state.rivers[i].pts;
      for (var j = 0; j < pts.length; j++) {
        var a = pts[j], b = pts[(j + 1) % pts.length];
        // inside the 1-unit band around this leg?
        var dx = b.x - a.x, dy = b.y - a.y;
        var len = Math.hypot(dx, dy);
        if (!len) continue;
        var t = ((w.x - a.x) * dx + (w.y - a.y) * dy) / (len * len);
        if (t < -0.02 || t > 1.02) continue;
        var perp = Math.abs((w.x - a.x) * dy - (w.y - a.y) * dx) / len;
        if (perp <= 0.5) return state.rivers[i];
      }
    }
    return null;
  }

  function riverClick(w) {
    if (!ui.river) ui.river = { pts: [], cand: null };
    var rv = ui.river;
    if (!rv.pts.length) {
      rv.pts.push(riverStartSnap(w));
      updateHint('Click the next river vertex — legs snap to the ' + 2 * state.n +
        ' directions, one spacing long · Esc cancels');
    } else {
      var p = rv.cand ? { x: rv.cand.x, y: rv.cand.y } : riverConstrain(rv.pts[rv.pts.length - 1], w);
      if (rv.pts.length >= 3) {
        var s0 = toScreen(rv.pts[0].x, rv.pts[0].y);
        var sc = toScreen(p.x, p.y);
        if (Math.hypot(s0.x - sc.x, s0.y - sc.y) <= 10) { closeRiver(); return; }
      }
      rv.pts.push(p);
    }
    requestDraw();
  }

  function closeRiver() {
    var rv = ui.river;
    if (!rv || rv.pts.length < 3) return;
    // starbursts at every vertex (their coincident line pairs form the
    // band and extend inward — crossings define new faces automatically)
    rv.pts.forEach(function (p) {
      var dup = state.centers.some(function (c) {
        return Math.hypot(c.x - p.x, c.y - p.y) < 1e-6;
      });
      if (!dup) state.centers.push({ x: p.x, y: p.y });
    });
    var id = 'river-' + (nextRiver++);
    state.rivers.push({ id: id, pts: rv.pts.slice() });
    ui.river = { pts: [], cand: null };
    // hand the pen back: the new river is selected, so Del (or the panel
    // button) removes it — re-click Draw river to start another
    ui.riverArmed = false;
    el.drawRiver.setAttribute('aria-pressed', 'false');
    ui.selectedRiver = id;
    touchCustom();
    rebuild();
    refreshCentersList();
    updateSelInstUI();
    updateHint('River closed — starbursts placed at its vertices · Del removes it · Draw river to add another');
    saveSoon();
    requestDraw();
  }

  function armRiver() {
    ui.riverArmed = !ui.riverArmed;
    ui.river = null;
    el.drawRiver.setAttribute('aria-pressed', String(ui.riverArmed));
    if (ui.riverArmed) {
      clearLiveOrbit();
      ui.armedTileId = null;               // one tool at a time
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      ui.symArmed = false;
      ui.drawing = null;
      el.addCenter.setAttribute('aria-pressed', 'false');
      el.addSymmetry.setAttribute('aria-pressed', 'false');
      el.drawTile.setAttribute('aria-pressed', 'false');
      setExtraButtonsPressed();
      refreshTileList();
    }
    updateSelInstUI();
    updateHint();
    requestDraw();
  }


  /* ---------------- spacing by two centres ------------------ */

  // The traditional spacing can be *constructed*: place two starbursts
  // and drag one by a crossing until it snaps onto the other's — half a
  // rhombus — then click the two centres and a becomes their distance.
  function spacingPickClick(p) {
    var i = centerAt(p.sx, p.sy);
    if (i == null) { updateHint('Click a starburst centre (construct the distance first, e.g. half a rhombus)'); return; }
    var c = state.centers[i];
    if (!ui.spacingPick.first) {
      ui.spacingPick.first = { x: c.x, y: c.y };
      updateHint('Now click the second centre — a becomes the distance between them · Esc cancels');
    } else {
      var d = Math.hypot(c.x - ui.spacingPick.first.x, c.y - ui.spacingPick.first.y);
      if (d < 1e-9) { updateHint('That is the same centre — click a different one'); return; }
      ui.spacingPick = null;
      el.pickSpacing.setAttribute('aria-pressed', 'false');
      setSpacing(Math.round(d * 100000) / 100000);
      updateHint('Spacing a = ' + fmt(d) + ' — the distance between the two centres');
    }
    requestDraw();
  }


  /* ---------------- presets --------------------------------- */

  // Map preset names from older project files onto the rhombus family.
  function normPreset(name) {
    if (name === 'rhombus') return 'rhombus-1';            // the ζ rhombus
    if (name === 'square') return 'rhombus-' + Math.floor(state.n / 2);
    return name;
  }

  // The presets are a pair (half a rhombus) plus the rhombus family:
  // chains of starbursts whose acute angle is k·ζ for every k with
  // k·ζ ≤ 90°. When k·ζ happens to equal 90° the rhombus is a square,
  // but that is incidental — there is no separate square preset.
  // The family defaults to k = 1 (angle ζ).
  function applyPreset(name, skipHistory) {
    name = normPreset(name);
    var a = state.spacing, n = state.n;
    if (name === 'pair') {
      state.centers = [{ x: 0, y: 0 }, { x: a, y: 0 }];
    } else if (name.indexOf('rhombus-') === 0) {
      var k = Math.min(Math.max(1, parseInt(name.slice(8), 10) || 1),
                       Math.floor(n / 2));
      var th = k * Math.PI / n;                 // acute angle k·ζ at the origin
      var c = a * Math.cos(th), s = a * Math.sin(th);
      state.centers = [
        { x: 0, y: 0 }, { x: a, y: 0 },
        { x: a + c, y: s }, { x: c, y: s }
      ];
      name = 'rhombus-' + k;
    }
    state.preset = name;
    clearLiveOrbit();
    ui.selectedCenter = null;      // the list was replaced wholesale
    rebuild();
    refreshCentersList();
    updateSelInstUI();
    saveSoon(skipHistory);
  }

  function presetButton(name, label, title) {
    var b = document.createElement('button');
    b.className = 'btn';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', function () { applyPreset(name); });
    return b;
  }

  function refreshPresets() {
    el.presetRow.innerHTML = '';
    el.presetRow.appendChild(presetButton('pair', 'Pair',
      'Two starbursts, one spacing apart — half a rhombus'));
    for (var k = 1; k <= Math.floor(state.n / 2); k++) {
      var deg = trimDeg(k * 180 / state.n);
      el.presetRow.appendChild(presetButton('rhombus-' + k, deg + '°',
        'Rhombus preset, acute angle ' + deg + '° = ' + k + '·ζ' +
        (k === 1 ? ' — the default rhombus' : '')));
    }
  }

  function touchCustom() {
    state.preset = null;
  }

  // Project files from before the mode merge may carry starburst extras;
  // under the merged design mode a placed starburst IS a build centre,
  // so convert them on load (line extras stay — they are arrangement
  // lines now, but remain extras as entities).
  function convertLegacyExtras() {
    var kept = [];
    state.extras.forEach(function (ex) {
      if (ex.type === 'starburst') {
        var c = { x: ex.x, y: ex.y };
        var r = normCenterRot(ex.rot || 0);
        if (r) c.rot = r;
        if (ex.petals && ex.petals !== state.n) c.petals = ex.petals;
        state.centers.push(c);
      } else {
        kept.push(ex);
      }
    });
    state.extras = kept;
  }

  /* ---------------- mode ------------------------------------ */

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    document.querySelectorAll('.mode').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.mode === mode);
    });
    clearLiveOrbit();
    ui.hoverFace = null;
    ui.hoverFaces = null;
    ui.hoverCrossing = null;
    ui.ghost = null;
    ui.ghostCopies = null;
    ui.ghostExtra = null;
    ui.ghostExtraCopies = null;
    ui.addCenterGhost = null;
    ui.addCenterGhostCopies = null;
    if (mode === 'pick') invalidatePick();
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  function updateHint(extra) {
    var base;
    if (state.mode === 'pick') {
      base = state.symmetry
        ? 'Click a region to select all symmetric copies (' + symLabel() + ') · Alt+click picks a single region · click again to deselect'
        : 'Click a region to select it — regions are bounded by starburst lines, extra lines and tile edges · click again to deselect';
    } else {
      base = ui.riverArmed
        ? (ui.river && ui.river.pts.length
            ? 'Click the next river vertex — legs run exactly one spacing long · click the first point to close · Esc cancels'
            : 'Click a centre or crossing to start a river loop · legs run exactly one spacing long · Esc or re-click Draw river to finish')
        : ui.spacingPick
          ? (ui.spacingPick.first
              ? 'Click the second centre — a becomes the distance between them · Esc cancels'
              : 'Click the first of two centres — a becomes their distance (construct it first, e.g. half a rhombus) · Esc cancels')
          : ui.addCenterArmed
            ? 'Click to drop a starburst centre — it snaps to every intersection, vertex and centre · Esc or re-click the button to finish'
            : ui.drawing
              ? 'Click tile vertices or line crossings — click the first point again or press Enter to finish · Esc cancels'
              : ui.symArmed
                ? 'Click to place the symmetry centre — tiles, lines and starbursts then repeat by C_b rotations (F on the selected centre adds reflections, R aligns, b in the directions box) · Esc or re-click the button to finish'
                : ui.armedExtra === 'starburst'
                  ? 'Click to drop a starburst — full preview snaps to every intersection · R rotates ' + rotStepLabel() + ' · F flips · b in the directions box · Esc or re-click the button to finish'
                  : ui.armedExtra === 'line'
                    ? 'Click to drop a line — it cuts the arrangement like a starburst line · R rotates it first (ghost shows the angle), select a placed line and press R to rotate, F to flip · Esc or re-click the button to finish'
                    : ui.armedTileId
                      ? 'Click to stamp · hover an edge to mate it · R rotates ' + rotStepLabel() + ' · F reflect · Esc or re-click the tile to finish'
                      : ui.liveOrbit
                        ? 'Symmetric copies are live (' + symLabel() + ') — drag to position · R rotates ' + rotStepLabel() + ' · F flips · Del removes all · Esc or clicking elsewhere locks them in'
                        : 'Pick a library tile to stamp it · drag centres, crossings, tiles and lines to move them (they snap to every intersection) · click a centre to select it — R/F twist it, directions box sets b, Del removes it · drag empty space for a group · Space/middle-drag pans · scroll zooms';
    }
    el.hint.textContent = extra || base;
    if (extra) {
      clearTimeout(updateHint._t);
      updateHint._t = setTimeout(function () { el.hint.textContent = base; }, 2600);
    }
  }

  /* ---------------- picking --------------------------------- */

  function faceAt(p) {
    // prefilter by bbox, then exact test; last (topmost) match wins.
    // In pick mode the faces are the segment-arrangement regions
    // (skeleton + line extras + tile edges).
    if (state.mode !== 'pick') return null;
    var faces = getPickArrangement().faces;
    var found = null;
    for (var i = 0; i < faces.length; i++) {
      var f = faces[i];
      if (!f._bb) f._bb = geo.polygonBBox(f.pts);
      var bb = f._bb;
      if (p.x < bb.minX || p.x > bb.maxX || p.y < bb.minY || p.y > bb.maxY) continue;
      if (geo.pointInPolygon(f.pts, p.x, p.y)) found = i;
    }
    return found;
  }

  function instanceAt(p) {
    for (var i = state.instances.length - 1; i >= 0; i--) {
      var inst = state.instances[i];
      var tile = R.tileById(state, inst.tileId);
      if (!tile) continue;
      var inOuter = false, inHole = false;
      var outerCount = tile.outerCount || 1;
      for (var li = 0; li < tile.loops.length; li++) {
        var loop = T.transformLoop(tile.loops[li], inst, state.n);
        if (geo.pointInPolygon(loop, p.x, p.y)) {
          if (li < outerCount) inOuter = true; else inHole = true;
        }
      }
      if (inOuter && !inHole) return inst;
    }
    return null;
  }

  function symmetryPointCopies(pt) {
    var s = state.symmetry;
    if (!s) return [pt];
    var out = [], seen = {};
    function push(p) {
      var key = Math.round(p.x * 1e6) + ':' + Math.round(p.y * 1e6);
      if (seen[key]) return;
      seen[key] = 1;
      out.push({ x: p.x, y: p.y });
    }
    var g = { x: pt.x, y: pt.y, rot: 0, reflect: false };
    var step = 2 * state.n / s.b;
    for (var k = 0; k < s.b; k++) {
      push(rotAboutSym(g, s, k * step));
      if (s.kind === 'D') push(rotAboutSym(mirrorOverSym(g, s), s, k * step));
    }
    return out;
  }

  function symmetryFacesFor(fi, singleOnly) {
    if (fi == null) return [];
    if (singleOnly || !state.symmetry) return [fi];
    var faces = getPickArrangement().faces;
    var f = faces[fi];
    if (!f) return [fi];
    var pt = geo.interiorPoint(f.pts);
    if (!pt) return [fi];
    var pts = symmetryPointCopies(pt);
    var out = [fi];
    var seen = new Set([fi]);
    for (var i = 0; i < pts.length; i++) {
      var fj = faceAt(pts[i]);
      if (fj != null && !seen.has(fj)) {
        seen.add(fj);
        out.push(fj);
      }
    }
    return out;
  }

  function toggleFace(fi, singleOnly) {
    var adding = !state.selection.has(fi);
    var targets = symmetryFacesFor(fi, singleOnly);
    for (var i = 0; i < targets.length; i++) {
      if (adding) state.selection.add(targets[i]);
      else state.selection.delete(targets[i]);
    }
    updateSelectionUI();
    requestDraw();
  }

  function updateSelectionUI() {
    var k = state.selection.size;
    el.selCount.textContent = k + (k === 1 ? ' REGION SELECTED' : ' REGIONS SELECTED');
    el.makeTile.disabled = k === 0;
    el.clearSel.disabled = k === 0;
  }

  // Distance (world units) below which a new tile that isn't an exact
  // match still gets called out as suspiciously similar to an existing
  // one. Scales with the spacing so it means "a few percent of a unit
  // cell" at any scale.
  function shapeCloseEps() {
    return Math.max(0.05, 0.03 * state.spacing);
  }

  function createTileFromSelection() {
    if (!state.selection.size) return;
    var pa = getPickArrangement();
    var tile = T.createTile(pa.faces, state.selection, pa.verts, state.centers);
    if (!tile) { updateHint('Selection has no closed outline'); return; }
    var match = T.findShapeMatch(state.tiles, tile.loops, shapeCloseEps());
    state.selection.clear();
    updateSelectionUI();
    if (match.exact) {
      if (ui.armedTileId !== match.exact.id) armTile(match.exact.id);
      updateHint('Same shape as “' + match.exact.name +
        '” — already in the library, that one is armed');
      return;
    }
    state.tiles.push(tile);
    refreshTileList();
    saveSoon();
    updateHint(match.close
      ? 'Tile “' + tile.name + '” added — but it’s ' + match.close.dist.toFixed(3) +
        ' from “' + match.close.tile.name + '”, likely a duplicate'
      : 'Tile “' + tile.name + '” added to the library');
  }

  /* ---------------- library --------------------------------- */

  function refreshTileList() {
    el.tileList.innerHTML = '';
    el.tilesEmpty.style.display = state.tiles.length ? 'none' : '';
    state.tiles.forEach(function (tile) {
      el.tileList.appendChild(tileCard(tile));
    });
  }

  function tileCard(tile) {
    var li = document.createElement('li');
    li.className = 'tile' + (ui.armedTileId === tile.id ? ' is-armed' : '');
    li.dataset.id = tile.id;

    var thumb = document.createElement('canvas');
    thumb.className = 'tile-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    li.appendChild(thumb);

    var meta = document.createElement('div');
    meta.className = 'tile-meta';
    var name = document.createElement('input');
    name.className = 'tile-name';
    name.value = tile.name;
    name.setAttribute('aria-label', 'Tile name');
    name.addEventListener('change', function () {
      tile.name = name.value.trim() || tile.name;
      name.value = tile.name;
      saveSoon();
    });
    var sub = document.createElement('span');
    sub.className = 'tile-sub';
    sub.textContent = tile.vertices + ' VERTICES';
    meta.appendChild(name);
    meta.appendChild(sub);
    li.appendChild(meta);

    var ops = document.createElement('div');
    ops.className = 'tile-ops';
    var del = document.createElement('button');
    del.className = 'tile-del';
    del.textContent = '×';
    del.title = 'Delete tile';
    del.setAttribute('aria-label', 'Delete tile ' + tile.name);
    del.addEventListener('click', function (ev) {
      ev.stopPropagation();
      deleteTile(tile.id);
    });
    var swatches = document.createElement('div');
    swatches.className = 'swatches';
    T.GLAZES.forEach(function (color) {
      var sw = document.createElement('button');
      sw.className = 'swatch' + (tile.color === color ? ' is-current' : '');
      sw.style.background = color;
      sw.title = 'Glaze ' + color;
      sw.setAttribute('aria-label', 'Set glaze ' + color);
      sw.addEventListener('click', function (ev) {
        ev.stopPropagation();
        tile.color = color;
        refreshTileList();
        requestDraw();
        saveSoon();
      });
      swatches.appendChild(sw);
    });
    ops.appendChild(del);
    ops.appendChild(swatches);
    li.appendChild(ops);

    li.addEventListener('click', function () {
      armTile(tile.id);
    });

    requestAnimationFrame(function () { drawThumb(thumb, tile); });
    return li;
  }

  function drawThumb(thumb, tile) {
    var dpr = window.devicePixelRatio || 1;
    var size = 56;
    thumb.width = size * dpr;
    thumb.height = size * dpr;
    var ctx = thumb.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var all = [];
    tile.loops.forEach(function (l) { all = all.concat(l); });
    var bb = geo.polygonBBox(all);
    var w = bb.maxX - bb.minX || 1, h = bb.maxY - bb.minY || 1;
    var scale = (size - 14) / Math.max(w, h);
    ctx.translate(size / 2, size / 2);
    ctx.scale(scale, -scale);
    ctx.translate(-(bb.minX + w / 2), -(bb.minY + h / 2));
    ctx.beginPath();
    tile.loops.forEach(function (loop) {
      loop.forEach(function (p, i) {
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
    });
    ctx.fillStyle = tile.color;
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(23,23,23,0.85)';
    ctx.lineWidth = 1 / scale;
    ctx.stroke();
  }

  function deleteTile(id) {
    state.tiles = state.tiles.filter(function (t) { return t.id !== id; });
    state.instances = state.instances.filter(function (i) { return i.tileId !== id; });
    if (ui.armedTileId === id) { ui.armedTileId = null; ui.ghost = null; }
    var pruned = new Set();
    ui.selectedInstances.forEach(function (iid) {
      if (findInstance(iid)) pruned.add(iid);
    });
    ui.selectedInstances = pruned;
    invalidatePick();
    updateSelInstUI();
    refreshTileList();
    requestDraw();
    saveSoon();
  }

  function armTile(id) {
    clearLiveOrbit();
    if (ui.armedTileId === id) {           // click the armed tile again to put it down
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      refreshTileList();
      updateSelInstUI();
      updateHint();
      requestDraw();
      return;
    }
    ui.armedTileId = id;
    ui.armedRot = 0;
    ui.armedReflect = false;
    ui.armedExtra = null;
    ui.ghostExtra = null;
    ui.ghostExtraCopies = null;
    ui.addCenterArmed = false;
    ui.addCenterGhost = null;
    ui.addCenterGhostCopies = null;
    el.addCenter.setAttribute('aria-pressed', 'false');
    ui.symArmed = false;
    el.addSymmetry.setAttribute('aria-pressed', 'false');
    ui.drawing = null;
    el.drawTile.setAttribute('aria-pressed', 'false');
    setExtraButtonsPressed();
    refreshTileList();
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  /* ---------------- stamping & instances --------------------- */

  var nextInstance = 1;

  function stampInstance(x, y) {
    if (!ui.armedTileId) return;
    // The ghost is the placement preview: commit exactly what is shown
    // (mated / vertex-snapped transform), not the raw cursor point.
    var g = ui.ghost && ui.ghost.tileId === ui.armedTileId ? ui.ghost : null;
    var base = {
      x: g ? g.x : x,
      y: g ? g.y : y,
      rot: g ? g.rot : ui.armedRot,
      reflect: g ? g.reflect : ui.armedReflect
    };
    var copies = symmetryCopies(base);
    var createdIds = [];
    copies.forEach(function (cp) {
      var id = 'inst-' + (nextInstance++);
      state.instances.push({
        id: id,
        tileId: ui.armedTileId,
        x: cp.x, y: cp.y, rot: cp.rot, reflect: cp.reflect
      });
      createdIds.push(id);
    });
    if (state.symmetry && createdIds.length) {
      // Keep the dropped tile selected with its symmetric copies live so
      // the user can drag, rotate, or reflect the whole orbit into place.
      ui.liveOrbit = { kind: 'tile', primary: createdIds[0], members: createdIds };
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.selectedInstances = new Set([createdIds[0]]);
      ui.selectedExtra = null;
      ui.selectedCenter = null;
      ui.selectedRiver = null;
      ui.symSelected = false;
      refreshTileList();
      updateSelInstUI();
      updateHint(createdIds.length + (createdIds.length === 1 ? ' tile' : ' symmetric tiles') +
        ' live (' + symLabel() + ') — drag to position · R rotate · F reflect · Esc locks in');
    } else if (copies.length > 1) {
      updateHint(copies.length + ' tiles stamped (' + symLabel() + ' symmetry)');
    }
    invalidatePick();
    saveSoon();
    requestDraw();
  }

  // A starburst's line set repeats every ζ unit of rotation, so rot
  // lives in [0, 1). dir is in ζ units; the R/F step is ζ/T (T from
  // the rot-div box, default 1; T=2 gives Castera's 22.5° at n=4).
  function normCenterRot(r) {
    r = ((r % 1) + 1) % 1;
    return (r < 1e-9 || r > 1 - 1e-9) ? 0 : r;
  }

  function centerTag(i) {
    return 'SB-' + (i + 1 < 10 ? '0' : '') + (i + 1);
  }

  // Mirror a starburst over the x-axis: the line set (period π) maps
  // to itself with rot negated.
  function flipCenter(i) {
    var c = state.centers[i];
    if (!c) return;
    c.rot = normCenterRot(-(c.rot || 0));
    if (liveOrbitHas('starburst', c)) {
      syncLiveOrbit();
      updateSelInstUI();
    } else {
      rebuild();
      refreshCentersList();
    }
    saveSoon();
  }

  // Degrees display for a ζ rotation: enough decimals to read back
  // values like 90/7° (12.8571°) for odd n.
  function rotDegLabel(rotZ) {
    return String(Math.round(rotZ * 180 / state.n * 10000) / 10000);
  }

  // '½ζ' etc. when the rotation is an exact quarter-ζ multiple.
  function zetaFracLabel(rotZ) {
    var q = Math.round(rotZ * 4);
    if (Math.abs(rotZ - q / 4) > 1e-9 || q % 4 === 0) return null;
    return ['', '¼ζ', '½ζ', '¾ζ'][q % 4];
  }

  function announceCenterRot(i) {
    var c = state.centers[i];
    if (!c) return;
    var frac = zetaFracLabel(c.rot || 0);
    updateHint(centerTag(i) + ' rotated to ' +
      rotDegLabel(c.rot || 0) + '°' + (frac ? ' = ' + frac : ''));
  }

  function rotateCenter(i, dir) {
    var c = state.centers[i];
    if (!c) return;
    c.rot = normCenterRot((c.rot || 0) + dir);
    if (liveOrbitHas('starburst', c)) {
      syncLiveOrbit();
      updateSelInstUI();
      announceCenterRot(state.centers.indexOf(c));
    } else {
      rebuild();
      refreshCentersList();
      announceCenterRot(i);
    }
    saveSoon();
  }

  // rot in ζ units from the panel input. Degree entries are snapped to
  // the nearest exact ¼ζ when within typing tolerance, so 12.86 (or
  // 90/7) on n=7 lands on exactly ½ζ; ζ-unit entries are taken as-is.
  function setCenterRot(i, zr, snap) {
    var c = state.centers[i];
    if (!c || !isFinite(zr)) return;
    zr = normCenterRot(zr);
    if (snap) {
      var k = Math.round(zr * 4);
      if (Math.abs(zr - k / 4) < 1e-3) zr = normCenterRot(k / 4);
    }
    c.rot = zr;
    if (liveOrbitHas('starburst', c)) {
      syncLiveOrbit();
      updateSelInstUI();
      announceCenterRot(state.centers.indexOf(c));
    } else {
      rebuild();
      refreshCentersList();
      announceCenterRot(i);
    }
    saveSoon();
  }

  // Panel input: plain degrees ("22.5"), a fraction ("90/7"), or ζ
  // units ("0.5ζ", "ζ/2", "z/2"). Returns { v, zeta } or null.
  function parseRotInput(str) {
    var s = String(str).trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return null;
    var zeta = s.indexOf('ζ') !== -1 || s.indexOf('z') !== -1;
    if (zeta) {
      s = s.replace(/[ζz]/g, '');
      if (s === '') s = '1';
      else if (s[0] === '/') s = '1' + s;
    }
    if (!/^[0-9+\-*/().]+$/.test(s)) return null;
    var v;
    try { v = Function('"use strict";return(' + s + ')')(); } catch (e) { return null; }
    return (typeof v === 'number' && isFinite(v)) ? { v: v, zeta: zeta } : null;
  }

  // Rotation step for R / ⇧R and the rotate buttons, in ζ units:
  // one ζ by default, ζ/T when the T box says so.
  function rotStep() {
    var t = ui.rotDiv;
    return (typeof t === 'number' && isFinite(t) && t > 0) ? 1 / t : 1;
  }

  function rotStepLabel() {
    var t = ui.rotDiv;
    return (t === 1) ? 'ζ' : 'ζ/' + t;
  }

  function updateRotStepUI() {
    var deg = 180 / state.n * rotStep();
    el.rotNeg.textContent = '−' + trimDeg(deg) + '°';
    el.rotPos.textContent = '+' + trimDeg(deg) + '°';
    if (document.activeElement !== el.rotDiv) el.rotDiv.value = String(ui.rotDiv);
    el.rotDivEcho.textContent = rotStepLabel();
  }

  // Petal count for starburst extras: blank box = n-fold (follows the
  // project), a number makes b-fold rosette starbursts.
  function pendingPetals() {
    var v = ui.extraPetals;
    return (typeof v === 'number' && isFinite(v) && v >= 2) ? Math.round(v) : state.n;
  }

  // Petal count: blank box = n-fold. Sets the petal count of newly
  // dropped starburst centres (Add centers), of the selected starburst
  // centre, and of the symmetry centre when that is selected.
  function updatePetalsUI() {
    var selSym = ui.symSelected && state.symmetry;
    var selC = !selSym && ui.selectedCenter != null
      ? state.centers[ui.selectedCenter] : null;
    if (document.activeElement !== el.petals) {
      el.petals.value = selSym
        ? String(state.symmetry.b)
        : selC
          ? String(selC.petals || state.n)
          : (ui.extraPetals ? String(ui.extraPetals) : '');
    }
    var curB = selC ? (selC.petals || state.n) : pendingPetals();
    el.petalsEcho.textContent = selSym
      ? 'symmetry: b=' + state.symmetry.b
      : selC
        ? centerTag(ui.selectedCenter) + ': ' + curB + ' dir (' + (2 * curB) + ' petals)'
        : 'new: ' + curB + ' dir (' + (2 * curB) + ' petals)';
  }

  function rotateArmedOrSelected(dir) {
    var step = dir * rotStep();
    var toolFree = state.mode === 'design' && !ui.armedTileId && !ui.armedExtra &&
      !ui.drawing && !ui.symArmed && !ui.riverArmed && !ui.spacingPick && !ui.addCenterArmed;
    if (toolFree && ui.selectedCenter != null && state.centers[ui.selectedCenter]) {
      rotateCenter(ui.selectedCenter, step);
    } else if (toolFree && ui.hoverCenter != null) {
      rotateCenter(ui.hoverCenter, step);
    } else if (ui.armedTileId && ui.ghost) {
      ui.armedRot += step;
      ui.ghost.rot = ui.armedRot;
      ui.ghostCopies = symmetryCopies(ui.ghost);
    } else if (ui.armedExtra) {
      ui.armedExtraRot = ui.armedExtra === 'line'
        ? ui.armedExtraRot + step
        : normCenterRot(ui.armedExtraRot + step);
      if (ui.ghostExtra) {
        ui.ghostExtra.rot = ui.armedExtraRot;
        ui.ghostExtraCopies = symmetryExtraCopies(ui.ghostExtra);
      }
    } else if (ui.symSelected && state.symmetry) {
      state.symmetry.rot = normSymRot((state.symmetry.rot || 0) + step);
      updateSelInstUI();
    } else if (ui.selectedExtra) {
      var ex = findExtra(ui.selectedExtra);
      if (ex) {
        ex.rot = ex.type === 'line' ? ex.rot + step : normCenterRot(ex.rot + step);
        if (liveOrbitHas('line', ex.id)) {
          syncLiveOrbit();
          updateSelInstUI();
        } else {
          rebuild();          // a rotated line re-cuts the arrangement
        }
      }
    } else if (ui.selectedInstances.size) {
      rotateSelection(step);
      if (ui.liveOrbit && ui.liveOrbit.kind === 'tile') {
        syncLiveOrbit();
        updateSelInstUI();
      } else {
        invalidatePick();
      }
    } else return;
    requestDraw();
    saveSoon();
  }

  function reflectArmedOrSelected() {
    var toolFree = state.mode === 'design' && !ui.armedTileId && !ui.armedExtra &&
      !ui.drawing && !ui.symArmed && !ui.riverArmed && !ui.spacingPick && !ui.addCenterArmed;
    if (toolFree && ui.selectedCenter != null && state.centers[ui.selectedCenter]) {
      flipCenter(ui.selectedCenter);
    } else if (toolFree && ui.hoverCenter != null) {
      flipCenter(ui.hoverCenter);
    } else if (ui.armedTileId && ui.ghost) {
      // mirror the ghost over the horizontal axis, like the group flip
      ui.armedReflect = !ui.armedReflect;
      ui.armedRot = -ui.armedRot;
      ui.ghost.reflect = ui.armedReflect;
      ui.ghost.rot = ui.armedRot;
      ui.ghostCopies = symmetryCopies(ui.ghost);
    } else if (ui.armedExtra) {
      ui.armedExtraRot = ui.armedExtra === 'line'
        ? -ui.armedExtraRot
        : normCenterRot(-ui.armedExtraRot);
      if (ui.ghostExtra) {
        ui.ghostExtra.rot = ui.armedExtraRot;
        ui.ghostExtraCopies = symmetryExtraCopies(ui.ghostExtra);
      }
    } else if (ui.symSelected && state.symmetry) {
      // F toggles the symmetry kind: cyclic <-> dihedral
      state.symmetry.kind = state.symmetry.kind === 'D' ? 'C' : 'D';
      updateSelInstUI();
      updateHint('Symmetry is now ' + symLabel() +
        (state.symmetry.kind === 'D' ? ' — rotations + reflections' : ' — rotations only'));
    } else if (ui.selectedExtra) {
      var ex = findExtra(ui.selectedExtra);
      if (ex) {
        ex.rot = ex.type === 'line' ? -ex.rot : normCenterRot(-ex.rot);
        if (liveOrbitHas('line', ex.id)) {
          syncLiveOrbit();
          updateSelInstUI();
        } else if (ex.type === 'line') {
          rebuild();
        }
      }
    } else if (ui.selectedInstances.size) {
      reflectSelection();
      if (ui.liveOrbit && ui.liveOrbit.kind === 'tile') {
        syncLiveOrbit();
        updateSelInstUI();
      } else {
        invalidatePick();
      }
    } else return;
    requestDraw();
    saveSoon();
  }

  function findInstance(id) {
    for (var i = 0; i < state.instances.length; i++) {
      if (state.instances[i].id === id) return state.instances[i];
    }
    return null;
  }

  function findExtra(id) {
    for (var i = 0; i < state.extras.length; i++) {
      if (state.extras[i].id === id) return state.extras[i];
    }
    return null;
  }

  /* ---------------- extras & tile drawing -------------------- */

  var nextExtra = 1;

  function toScreen(wx, wy) {
    return R.worldToScreen(state.view, canvas.clientWidth, canvas.clientHeight, { x: wx, y: wy });
  }

  function armExtra(type) {
    clearLiveOrbit();
    if (ui.armedExtra === type) {          // re-click the button to put the tool down
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
    } else {
      ui.armedExtra = type;
      ui.armedExtraRot = 0;
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      el.addCenter.setAttribute('aria-pressed', 'false');
      ui.drawing = null;
      ui.symArmed = false;
      el.addSymmetry.setAttribute('aria-pressed', 'false');
      el.drawTile.setAttribute('aria-pressed', 'false');
      refreshTileList();
    }
    setExtraButtonsPressed();
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  /* ---------------- symmetry centre tool --------------------- */

  function armSymmetry() {
    clearLiveOrbit();
    ui.symArmed = !ui.symArmed;
    if (ui.symArmed) {
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      ui.drawing = null;
      el.addCenter.setAttribute('aria-pressed', 'false');
      el.drawTile.setAttribute('aria-pressed', 'false');
      setExtraButtonsPressed();
      refreshTileList();
    }
    el.addSymmetry.setAttribute('aria-pressed', String(ui.symArmed));
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  // Place (or move) the symmetry centre; keeps kind/b/alignment.
  function placeSymmetry(w) {
    clearLiveOrbit();
    var p = { x: w.x, y: w.y };
    if (state.opts.snap) {
      var sd = pointSnapDelta(p);
      if (sd) { p.x += sd.dx; p.y += sd.dy; }
    }
    if (state.symmetry) {
      state.symmetry.x = p.x;
      state.symmetry.y = p.y;
    } else {
      state.symmetry = { x: p.x, y: p.y, kind: 'D', b: state.n, rot: 0 };
    }
    ui.symSelected = true;
    ui.selectedInstances = new Set();
    ui.selectedExtra = null;
    ui.selectedCenter = null;
    updateSelInstUI();
    saveSoon();
    updateHint('Symmetry ' + symLabel() + ' at (' + fmt(p.x) + ', ' + fmt(p.y) +
      ') — tiles, lines & starbursts repeat by ' + (state.symmetry.kind === 'D' ? 'rotations + reflections' : 'rotations') +
      ' · R aligns · F toggles C/D · b in the directions box · Del removes');
  }

  // Hit-test the symmetry marker (design mode).
  function symAt(w) {
    var s = state.symmetry;
    if (!s) return false;
    return Math.hypot(w.x - s.x, w.y - s.y) <= CENTER_HIT / state.view.scale;
  }

  function dropExtra() {
    var g = ui.ghostExtra;
    if (!g) return;
    if (g.type === 'starburst') {
      var bp = g.petals || pendingPetals();
      var cCopies = symmetryCenterCopies({ x: g.x, y: g.y, rot: g.rot || 0, petals: bp });
      var createdRefs = [];
      cCopies.forEach(function (cp) {
        var dup = state.centers.some(function (ex) { return sameStarburst(ex, cp); });
        if (dup) return;
        var c = { x: cp.x, y: cp.y };
        if (cp.rot) c.rot = cp.rot;
        if (bp !== state.n) c.petals = bp;
        state.centers.push(c);
        createdRefs.push(c);
      });
      if (!createdRefs.length) return;
      if (state.symmetry) {
        ui.liveOrbit = { kind: 'starburst', primary: createdRefs[0], members: createdRefs };
        ui.armedExtra = null;
        ui.ghostExtra = null;
        ui.ghostExtraCopies = null;
        setExtraButtonsPressed();
        ui.selectedCenter = state.centers.indexOf(createdRefs[0]);
        ui.selectedInstances = new Set();
        ui.selectedExtra = null;
        ui.selectedRiver = null;
        ui.symSelected = false;
      }
      touchCustom();
      rebuild();
      refreshCentersList();
      updateSelInstUI();
      if (state.symmetry) {
        updateHint(createdRefs.length + (createdRefs.length === 1 ? ' starburst' : ' symmetric starbursts') +
          ' live (' + symLabel() + ') — drag to position · R rotate · F flip · Esc locks in');
      }
      saveSoon();
      requestDraw();
      return;
    }
    var copies = symmetryExtraCopies(g);
    var createdIds = [];
    copies.forEach(function (cp) {
      if (cp.type === 'line') {
        var ln = lineExtraLine(cp);
        var dup = state.extras.some(function (ex) {
          return ex.type === 'line' && sameInfiniteLine(lineExtraLine(ex), ln);
        });
        if (dup) return;
      }
      var id = 'extra-' + (nextExtra++);
      var rec = {
        id: id,
        type: cp.type, x: cp.x, y: cp.y, rot: cp.rot || 0
      };
      state.extras.push(rec);
      createdIds.push(id);
    });
    if (!createdIds.length) return;
    if (state.symmetry) {
      ui.liveOrbit = { kind: 'line', primary: createdIds[0], members: createdIds };
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      setExtraButtonsPressed();
      ui.selectedExtra = createdIds[0];
      ui.selectedInstances = new Set();
      ui.selectedCenter = null;
      ui.selectedRiver = null;
      ui.symSelected = false;
    }
    rebuild();            // dropped line(s) become arrangement lines
    updateSelInstUI();
    if (state.symmetry) {
      updateHint(createdIds.length + (createdIds.length === 1 ? ' line' : ' symmetric lines') +
        ' live (' + symLabel() + ') — drag to position · R rotate · F flip · Esc locks in');
    }
    saveSoon();
    requestDraw();
  }

  // Hit-test a construction aid: starbursts at their centre anchor,
  // lines anywhere within 7 px of the (infinite) line.
  function extraAt(w) {
    for (var i = state.extras.length - 1; i >= 0; i--) {
      var ex = state.extras[i];
      if (ex.type === 'starburst') {
        if (Math.hypot(w.x - ex.x, w.y - ex.y) <= CENTER_HIT / state.view.scale) return ex;
      } else {
        var ang = ex.rot * Math.PI / state.n;
        var nx = -Math.sin(ang), ny = Math.cos(ang);
        if (Math.abs((w.x - ex.x) * nx + (w.y - ex.y) * ny) <= 7 / state.view.scale) return ex;
      }
    }
    return null;
  }

  // Nearest vertex of this instance within CENTER_HIT px (screen) of the
  // pointer — grabbing here switches the drag to translate-only mode.
  function vertexOnInstance(tile, inst, sx, sy) {
    var pts = instanceVertices(tile, inst);
    var best = null, bestD = CENTER_HIT;
    pts.forEach(function (v) {
      var s = toScreen(v.x, v.y);
      var d = Math.hypot(s.x - sx, s.y - sy);
      if (d < bestD) { bestD = d; best = v; }
    });
    return best;
  }

  // Snap a world point while drawing a tile: the closing target (first
  // clicked point) wins, then vertices/crossings (including crossings of
  // nearby tile edges), then skeleton lines.
  function snapPointForDrawing(w) {
    var pts = ui.drawing ? ui.drawing.pts : [];
    if (pts.length >= 3) {
      var s0 = toScreen(pts[0].x, pts[0].y);
      var sc = toScreen(w.x, w.y);
      if (Math.hypot(s0.x - sc.x, s0.y - sc.y) <= 10) return { x: pts[0].x, y: pts[0].y };
    }
    if (state.opts.snap) {
      var targets = collectTargetVertices(null).concat(crossingTargetsNear([w]));
      var vd = vertexSnapDelta([w], targets);
      if (vd) return { x: w.x + vd.dx, y: w.y + vd.dy };
      var ld = lineSnapDelta([w], collectTargetLines(null));
      if (ld) return { x: w.x + ld.dx, y: w.y + ld.dy };
    }
    return w;
  }

  function drawingClick(p) {
    var pt = ui.drawing.cursor || toWorld(p.sx, p.sy);
    var pts = ui.drawing.pts;
    if (pts.length >= 3) {
      var s0 = toScreen(pts[0].x, pts[0].y);
      if (Math.hypot(s0.x - p.sx, s0.y - p.sy) <= 10) { finishDrawing(); return; }
    }
    if (pts.length) {
      var last = pts[pts.length - 1];
      if (Math.hypot(last.x - pt.x, last.y - pt.y) < 1e-9) return;
    }
    pts.push({ x: pt.x, y: pt.y });
    updateHint(pts.length < 3
      ? 'Keep clicking vertices — a tile needs at least 3'
      : 'Click the first point again or press Enter to finish · Esc cancels');
    requestDraw();
  }

  function finishDrawing() {
    if (!ui.drawing) return;
    var pts = ui.drawing.pts;
    ui.drawing = null;
    el.drawTile.setAttribute('aria-pressed', 'false');
    var msg = null;
    if (pts.length >= 3) {
      var tile = T.tileFromPoints(pts, state.centers);
      if (tile) {
        var match = T.findShapeMatch(state.tiles, tile.loops, shapeCloseEps());
        if (match.exact) {
          msg = 'Same shape as “' + match.exact.name + '” — already in the library, nothing added';
        } else {
          state.tiles.push(tile);
          refreshTileList();
          msg = match.close
            ? 'Tile “' + tile.name + '” added — but it’s ' + match.close.dist.toFixed(3) +
              ' from “' + match.close.tile.name + '”, likely a duplicate'
            : 'Tile “' + tile.name + '” added to the library';
          saveSoon();
        }
      } else {
        msg = 'Those points don’t make a closed tile';
      }
    }
    updateHint(msg);
    requestDraw();
  }

  // After loading a project, keep new ids ahead of the restored ones.
  function bumpCounters() {
    function maxSuffix(items, prefix) {
      var m = 0;
      items.forEach(function (it) {
        if (it.id && it.id.indexOf(prefix) === 0) {
          var v = parseInt(it.id.slice(prefix.length), 10);
          if (isFinite(v) && v > m) m = v;
        }
      });
      return m;
    }
    nextInstance = Math.max(nextInstance, maxSuffix(state.instances, 'inst-') + 1);
    nextExtra = Math.max(nextExtra, maxSuffix(state.extras, 'extra-') + 1);
    nextRiver = Math.max(nextRiver, maxSuffix(state.rivers, 'river-') + 1);
  }

  function toggleDrawing() {
    clearLiveOrbit();
    if (ui.drawing) {
      ui.drawing = null;
      el.drawTile.setAttribute('aria-pressed', 'false');
    } else {
      ui.drawing = { pts: [], cursor: null };
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      ui.symArmed = false;
      el.addCenter.setAttribute('aria-pressed', 'false');
      el.addSymmetry.setAttribute('aria-pressed', 'false');
      setExtraButtonsPressed();
      el.drawTile.setAttribute('aria-pressed', 'true');
      refreshTileList();
    }
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  function eachSelectedInstance(fn) {
    state.instances.forEach(function (inst) {
      if (ui.selectedInstances.has(inst.id)) fn(inst);
    });
  }

  function deleteSelected() {
    var did = false, removedCenter = false;
    if (ui.liveOrbit) {
      var orb = ui.liveOrbit;
      ui.liveOrbit = null;
      if (orb.kind === 'tile') {
        var idSet = new Set(orb.members);
        state.instances = state.instances.filter(function (i) { return !idSet.has(i.id); });
        ui.selectedInstances = new Set();
        did = true;
      } else if (orb.kind === 'line') {
        var exSet = new Set(orb.members);
        state.extras = state.extras.filter(function (e) { return !exSet.has(e.id); });
        ui.selectedExtra = null;
        did = true;
      } else if (orb.kind === 'starburst') {
        var cSet = new Set(orb.members);
        state.centers = state.centers.filter(function (c) { return !cSet.has(c); });
        ui.selectedCenter = null;
        removedCenter = true;
        did = true;
      }
      if (did) {
        rebuild();
        if (removedCenter) { touchCustom(); refreshCentersList(); }
        updateSelInstUI();
        updateHint();
        requestDraw();
        saveSoon();
      }
      return;
    }
    if (ui.symSelected && state.symmetry) {
      state.symmetry = null;
      ui.symSelected = false;
      did = true;
    }
    if (ui.selectedCenter != null) {
      state.centers.splice(ui.selectedCenter, 1);
      ui.selectedCenter = null;
      removedCenter = true;
      did = true;
    }
    if (ui.selectedInstances.size) {
      state.instances = state.instances.filter(function (i) {
        return !ui.selectedInstances.has(i.id);
      });
      ui.selectedInstances = new Set();
      did = true;
    }
    if (ui.selectedExtra) {
      state.extras = state.extras.filter(function (e) { return e.id !== ui.selectedExtra; });
      ui.selectedExtra = null;
      did = true;
    }
    if (ui.selectedRiver) {
      state.rivers = state.rivers.filter(function (r) { return r.id !== ui.selectedRiver; });
      ui.selectedRiver = null;
      did = true;
    }
    if (!did) return;
    rebuild();          // a deleted line extra stops cutting the arrangement
    if (removedCenter) { touchCustom(); refreshCentersList(); }
    updateSelInstUI();
    requestDraw();
    saveSoon();
  }

  // Toggle the is-selected class on the centres-list rows to match
  // ui.selectedCenter (refreshCentersList sets it at build time; this
  // keeps rows in sync when the selection changes without a rebuild).
  function syncCenterRows() {
    var rows = el.centersList.children;
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('is-selected', ui.selectedCenter === i);
    }
  }

  function pointInTileLoops(loops, x, y) {
    var odd = false;
    for (var i = 0; i < loops.length; i++) {
      if (geo.pointInPolygon(loops[i], x, y)) odd = !odd;
    }
    return odd;
  }

  // Create a new library tile by boolean union ('union') or difference
  // ('subtract', first selected minus the rest) of selected placed tiles.
  function createTileFromBoolean(op) {
    var ids;
    if (op === 'union' && ui.liveOrbit && ui.liveOrbit.kind === 'tile' &&
        ui.liveOrbit.members.length >= 2) {
      ids = ui.liveOrbit.members.slice();
    } else {
      ids = Array.from(ui.selectedInstances);
    }
    var entries = [];
    for (var i = 0; i < ids.length; i++) {
      var inst = findInstance(ids[i]);
      if (!inst) continue;
      var tile = R.tileById(state, inst.tileId);
      if (!tile || !tile.loops || !tile.loops.length) continue;
      var loops = tile.loops.map(function (loop) {
        return T.transformLoop(loop, inst, state.n);
      });
      entries.push({ inst: inst, tile: tile, loops: loops });
    }
    if (entries.length < 2) {
      updateHint('Select at least 2 placed tiles first');
      return;
    }

    // Overall bounding box + padded clip rect
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var segs = [];
    var bridgeXs = [];
    entries.forEach(function (ent) {
      ent.loops.forEach(function (wl) {
        if (wl.length < 3) return;
        var lbb = geo.polygonBBox(wl);
        if (lbb.minX < minX) minX = lbb.minX;
        if (lbb.minY < minY) minY = lbb.minY;
        if (lbb.maxX > maxX) maxX = lbb.maxX;
        if (lbb.maxY > maxY) maxY = lbb.maxY;
        bridgeXs.push((lbb.minX + lbb.maxX) / 2);
        for (var k = 0; k < wl.length; k++) {
          segs.push({ a: wl[k], b: wl[(k + 1) % wl.length] });
        }
      });
    });
    if (!isFinite(minX)) return;
    var margin = Math.max(0.5, 0.2 * Math.max(maxX - minX, maxY - minY));
    var rect = {
      minX: minX - margin, minY: minY - margin,
      maxX: maxX + margin, maxY: maxY + margin
    };
    // Close outer rect
    segs.push({ a: { x: rect.minX, y: rect.minY }, b: { x: rect.maxX, y: rect.minY } });
    segs.push({ a: { x: rect.maxX, y: rect.minY }, b: { x: rect.maxX, y: rect.maxY } });
    segs.push({ a: { x: rect.maxX, y: rect.maxY }, b: { x: rect.minX, y: rect.maxY } });
    segs.push({ a: { x: rect.minX, y: rect.maxY }, b: { x: rect.minX, y: rect.minY } });
    // Vertical bridge lines through each loop's mid-x guarantee every
    // nested/disjoint hole connects to its enclosing boundary in the
    // planar graph; boundaryLoops cancels shared edges automatically.
    bridgeXs.sort(function (a, b) { return a - b; });
    var uniqX = [];
    for (var bx = 0; bx < bridgeXs.length; bx++) {
      if (!uniqX.length || bridgeXs[bx] - uniqX[uniqX.length - 1] > 1e-5) {
        uniqX.push(bridgeXs[bx]);
      }
    }
    uniqX.forEach(function (xm) {
      segs.push({ a: { x: xm, y: rect.minY }, b: { x: xm, y: rect.maxY } });
    });

    var arr = geo.computeSegmentArrangement(segs, rect);
    var kept = new Set();
    var removedCount = 0;
    for (var fi = 0; fi < arr.faces.length; fi++) {
      var pt = geo.interiorPoint(arr.faces[fi].pts);
      if (!pt) continue;
      if (op === 'union') {
        for (var j = 0; j < entries.length; j++) {
          if (pointInTileLoops(entries[j].loops, pt.x, pt.y)) {
            kept.add(fi);
            break;
          }
        }
      } else {
        if (!pointInTileLoops(entries[0].loops, pt.x, pt.y)) continue;
        var cut = false;
        for (var j2 = 1; j2 < entries.length; j2++) {
          if (pointInTileLoops(entries[j2].loops, pt.x, pt.y)) {
            cut = true;
            break;
          }
        }
        if (cut) removedCount++;
        else kept.add(fi);
      }
    }

    if (op === 'subtract' && removedCount === 0) {
      updateHint('Cutter tiles don’t overlap the base tile “' + entries[0].tile.name + '”');
      return;
    }
    if (!kept.size) {
      updateHint(op === 'subtract'
        ? 'Nothing left after subtracting — click the base tile first, then Shift+click the cutter'
        : 'Selected tiles produced no closed outline');
      return;
    }

    var newTile = T.createTile(arr.faces, kept, arr.verts, state.centers);
    if (!newTile) {
      updateHint('Selected tiles produced no closed outline');
      return;
    }
    newTile.color = entries[0].tile.color;

    var match = T.findShapeMatch(state.tiles, newTile.loops, shapeCloseEps());
    if (match.exact) {
      if (ui.armedTileId !== match.exact.id) armTile(match.exact.id);
      updateHint('Same shape as “' + match.exact.name + '” — already in the library, that one is armed');
      return;
    }
    state.tiles.push(newTile);
    refreshTileList();
    saveSoon();
    var verb = op === 'union'
      ? 'Merged ' + entries.length + ' tiles into “' + newTile.name + '”'
      : 'Subtracted into new tile “' + newTile.name + '”';
    updateHint(match.close
      ? verb + ' — note: ' + match.close.dist.toFixed(3) + ' from “' + match.close.tile.name + '”'
      : verb + ' — added to the library');
  }

  function updateSelInstUI() {
    var k = ui.selectedInstances.size;
    updatePetalsUI();
    syncCenterRows();
    var canMerge = false, canSubtract = false;
    if (el.subtractTiles) {
      el.subtractTiles.title = 'Subtract the other selected tiles from the first-selected tile into a new library tile';
    }
    if (ui.liveOrbit && state.symmetry) {
      var nOrb = ui.liveOrbit.members.length;
      var kindLbl = ui.liveOrbit.kind === 'tile' ? (nOrb === 1 ? 'TILE' : 'TILES')
        : ui.liveOrbit.kind === 'line' ? (nOrb === 1 ? 'LINE' : 'LINES')
        : (nOrb === 1 ? 'STARBURST' : 'STARBURSTS');
      canMerge = ui.liveOrbit.kind === 'tile' && nOrb >= 2;
      el.selInst.textContent = nOrb + ' SYMMETRIC ' + kindLbl + ' LIVE (' + symLabel() +
        ') · DRAG · R ROTATE · F FLIP' + (canMerge ? ' · MERGE INTO TILE' : '') + ' · DEL REMOVES ALL · ESC LOCKS IN';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete ' + nOrb + ' symmetric ' + kindLbl.toLowerCase();
    } else if (ui.symSelected && state.symmetry) {
      el.selInst.textContent = 'SYMMETRY ' + symLabel() +
        ' SELECTED · DRAG TO MOVE · R ALIGN · F C/D · B IN DIRECTIONS BOX · DEL REMOVES';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete symmetry centre';
    } else if (ui.selectedRiver) {
      el.selInst.textContent = 'RIVER SELECTED · DEL REMOVES IT · ESC DESELECTS';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete river';
    } else if (ui.selectedExtra) {
      var ex = findExtra(ui.selectedExtra);
      el.selInst.textContent = ex
        ? (ex.type === 'line' ? 'LINE' : 'STARBURST') + ' SELECTED · DRAG TO MOVE' +
          (ex.type === 'line' ? ' · R ROTATE · F FLIP ANGLE' : '')
        : 'NO SELECTION';
      el.deleteInstance.disabled = !ex;
      el.deleteInstance.textContent = 'Delete selected';
    } else if (ui.selectedCenter != null && state.centers[ui.selectedCenter]) {
      el.selInst.textContent = centerTag(ui.selectedCenter) +
        ' SELECTED · DRAG TO MOVE · R ROTATE ' + rotStepLabel() + ' · F FLIP' +
        ' · B IN DIRECTIONS BOX · DEL REMOVES';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete selected centre';
    } else if (k === 1) {
      var id = ui.selectedInstances.values().next().value;
      var inst = findInstance(id);
      var tile = inst && R.tileById(state, inst.tileId);
      el.selInst.textContent = (tile ? tile.name.toUpperCase() : 'TILE') +
        ' SELECTED · DRAG TO MOVE · R ROTATE · F REFLECT · SHIFT+CLICK ANOTHER TO MERGE/SUBTRACT';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete selected tile';
    } else if (k > 1) {
      canMerge = true;
      canSubtract = true;
      var firstId = ui.selectedInstances.values().next().value;
      var baseInst = findInstance(firstId);
      var baseTile = baseInst && R.tileById(state, baseInst.tileId);
      var baseName = baseTile ? baseTile.name : 'first tile';
      if (el.subtractTiles) {
        el.subtractTiles.title = 'Subtract the other ' + (k - 1) +
          (k - 1 === 1 ? ' tile' : ' tiles') + ' from “' + baseName + '” (first selected) into a new library tile';
      }
      el.selInst.textContent = k + ' TILES SELECTED (BASE: ' + baseName.toUpperCase() +
        ') · MERGE OR SUBTRACT INTO NEW TILE · DRAG · R/F';
      el.deleteInstance.disabled = false;
      el.deleteInstance.textContent = 'Delete ' + k + ' tiles';
    } else {
      el.selInst.textContent = 'NO SELECTION — CLICK A TILE OR A STARBURST CENTRE · DRAG EMPTY SPACE FOR A GROUP';
      el.deleteInstance.disabled = true;
      el.deleteInstance.textContent = 'Delete selected tile';
    }
    if (el.mergeTiles) el.mergeTiles.disabled = !canMerge;
    if (el.subtractTiles) el.subtractTiles.disabled = !canSubtract;
  }

  /* ---------------- symmetry stamping (C_b / D_b) ------------ */

  // The symmetry centre's alignment has period π/b (the reflection
  // lines repeat), i.e. n/b in ζ units.
  function normSymRot(r) {
    var per = state.n / state.symmetry.b;
    r = ((r % per) + per) % per;
    return (r < 1e-9 || r > per - 1e-9) ? 0 : r;
  }

  function symLabel() {
    var s = state.symmetry;
    return s ? s.kind + '_' + s.b : '';
  }

  function rotAboutSym(g, s, dZeta) {
    var ang = dZeta * Math.PI / state.n;
    var c = Math.cos(ang), si = Math.sin(ang);
    var dx = g.x - s.x, dy = g.y - s.y;
    return { x: s.x + c * dx - si * dy, y: s.y + si * dx + c * dy,
             rot: g.rot + dZeta, reflect: g.reflect };
  }

  // Mirror over the alignment line through s: orientation becomes
  // R(2φ−θ)·F^(f+1) (same conjugation as the group flip).
  function mirrorOverSym(g, s) {
    var ang = (s.rot || 0) * Math.PI / state.n;
    var c = Math.cos(ang), si = Math.sin(ang);
    var dx = g.x - s.x, dy = g.y - s.y;
    var u = c * dx + si * dy;          // along the line
    var v = -si * dx + c * dy;         // across the line
    return { x: s.x + c * u + si * v, y: s.y + si * u - c * v,
             rot: 2 * (s.rot || 0) - g.rot, reflect: !g.reflect };
  }

  // All distinct placements the active symmetry makes of a stamp:
  // b rotations for C_b, plus their mirrors for D_b.
  function symmetryCopies(g) {
    var s = state.symmetry;
    if (!s) return [g];
    var out = [], seen = {};
    function push(cp) {
      var key = Math.round(cp.x * 1e6) + ':' + Math.round(cp.y * 1e6) + ':' +
        Math.round((((cp.rot % (2 * state.n)) + 2 * state.n) % (2 * state.n)) * 1e6) + ':' +
        (cp.reflect ? 1 : 0);
      if (seen[key]) return;
      seen[key] = 1;
      out.push(cp);
    }
    var step = 2 * state.n / s.b;
    for (var k = 0; k < s.b; k++) {
      push(rotAboutSym(g, s, k * step));
      if (s.kind === 'D') push(rotAboutSym(mirrorOverSym(g, s), s, k * step));
    }
    return out;
  }

  // Two infinite lines in normal form {nx, ny, c} coincide iff their
  // normals are parallel (same or opposite sign) with matching offset.
  function sameInfiniteLine(l1, l2) {
    var dot = l1.nx * l2.nx + l1.ny * l2.ny;
    if (dot > 1 - 1e-10) return Math.abs(l1.c - l2.c) < 1e-5;
    if (dot < -1 + 1e-10) return Math.abs(l1.c + l2.c) < 1e-5;
    return false;
  }

  // Distinct symmetric copies of a line extra under state.symmetry,
  // collapsing coincident infinite lines (e.g. a line on a mirror axis).
  function symmetryLineCopies(g) {
    var s = state.symmetry;
    if (!s) return [g];
    var out = [], lines = [];
    function push(cp) {
      var cand = { type: 'line', x: cp.x, y: cp.y, rot: cp.rot };
      var ln = lineExtraLine(cand);
      for (var i = 0; i < lines.length; i++) {
        if (sameInfiniteLine(lines[i], ln)) return;
      }
      lines.push(ln);
      out.push(cand);
    }
    var step = 2 * state.n / s.b;
    for (var k = 0; k < s.b; k++) {
      push(rotAboutSym(g, s, k * step));
      if (s.kind === 'D') push(rotAboutSym(mirrorOverSym(g, s), s, k * step));
    }
    return out;
  }

  // Two starburst centres coincide iff they share position, petal count,
  // and normalized rotation (period 1 in petal-step units).
  function sameStarburst(a, b) {
    if ((a.petals || state.n) !== (b.petals || state.n)) return false;
    if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-5) return false;
    var ra = normCenterRot(a.rot || 0), rb = normCenterRot(b.rot || 0);
    var dr = Math.abs(ra - rb);
    if (dr > 0.5) dr = 1 - dr;
    return dr < 1e-5;
  }

  // Distinct symmetric copies of a starburst centre under state.symmetry.
  // Because starburstLines() steps by π/p (p = petals || n), physical
  // rotations by 2πk/b add 2pk/b in p-petal rot units, and reflection
  // across φ = s.rot·π/n maps rot → 2·s.rot·p/n − rot.
  function symmetryCenterCopies(c) {
    var p = c.petals || state.n;
    var baseRot = normCenterRot(c.rot || 0);
    var s = state.symmetry;
    if (!s) return [{ x: c.x, y: c.y, rot: baseRot, petals: p }];
    var out = [];
    function push(cand) {
      for (var i = 0; i < out.length; i++) {
        if (sameStarburst(out[i], cand)) return;
      }
      out.push(cand);
    }
    var dx = c.x - s.x, dy = c.y - s.y;
    var mdx = 0, mdy = 0, mrot = 0;
    if (s.kind === 'D') {
      var phi = (s.rot || 0) * Math.PI / state.n;
      var mc = Math.cos(phi), ms = Math.sin(phi);
      var u = mc * dx + ms * dy;
      var v = -ms * dx + mc * dy;
      mdx = mc * u + ms * v;
      mdy = ms * u - mc * v;
      mrot = normCenterRot(2 * (s.rot || 0) * p / state.n - baseRot);
    }
    for (var k = 0; k < s.b; k++) {
      var ang = k * 2 * Math.PI / s.b;
      var co = Math.cos(ang), si = Math.sin(ang);
      var dRot = k * 2 * p / s.b;
      push({
        x: s.x + co * dx - si * dy,
        y: s.y + si * dx + co * dy,
        rot: normCenterRot(baseRot + dRot),
        petals: p
      });
      if (s.kind === 'D') {
        push({
          x: s.x + co * mdx - si * mdy,
          y: s.y + si * mdx + co * mdy,
          rot: normCenterRot(mrot + dRot),
          petals: p
        });
      }
    }
    return out;
  }

  function symmetryExtraCopies(g) {
    if (g.type === 'starburst') {
      return symmetryCenterCopies(g).map(function (cp) {
        return { type: 'starburst', x: cp.x, y: cp.y, rot: cp.rot, petals: cp.petals };
      });
    }
    return symmetryLineCopies(g);
  }

  /* ---------------- live symmetric orbit ---------------------- */

  function clearLiveOrbit() {
    ui.liveOrbit = null;
  }

  function liveOrbitHas(kind, item) {
    return !!(ui.liveOrbit && ui.liveOrbit.kind === kind &&
      ui.liveOrbit.members.indexOf(item) !== -1);
  }

  function liveOrbitExcludedInstances(baseSet) {
    if (!ui.liveOrbit || ui.liveOrbit.kind !== 'tile') return baseSet;
    var s = new Set(baseSet || []);
    ui.liveOrbit.members.forEach(function (id) { s.add(id); });
    return s;
  }

  function liveOrbitExcludedExtras(baseId) {
    if (!ui.liveOrbit || ui.liveOrbit.kind !== 'line') return baseId;
    var s = new Set(ui.liveOrbit.members);
    if (baseId) s.add(baseId);
    return s;
  }

  // Recompute all symmetric partner copies in ui.liveOrbit from its
  // primary member, reusing existing partner objects in-place and adding
  // or removing partners smoothly if the primary crosses a mirror axis.
  function syncLiveOrbit() {
    var orb = ui.liveOrbit;
    if (!orb || !state.symmetry) { ui.liveOrbit = null; return false; }

    if (orb.kind === 'tile') {
      var pInst = findInstance(orb.primary);
      if (!pInst) { ui.liveOrbit = null; return false; }
      var copies = symmetryCopies({
        x: pInst.x, y: pInst.y, rot: pInst.rot, reflect: pInst.reflect
      });
      var sec = copies.slice(1);
      var oldSecs = [];
      orb.members.forEach(function (id) {
        if (id === pInst.id) return;
        var o = findInstance(id);
        if (o) oldSecs.push(o);
      });
      var nextIds = [pInst.id];
      for (var i = 0; i < sec.length; i++) {
        if (i < oldSecs.length) {
          oldSecs[i].x = sec[i].x;
          oldSecs[i].y = sec[i].y;
          oldSecs[i].rot = sec[i].rot;
          oldSecs[i].reflect = sec[i].reflect;
          nextIds.push(oldSecs[i].id);
        } else {
          var nid = 'inst-' + (nextInstance++);
          state.instances.push({
            id: nid, tileId: pInst.tileId,
            x: sec[i].x, y: sec[i].y, rot: sec[i].rot, reflect: sec[i].reflect
          });
          nextIds.push(nid);
        }
      }
      if (oldSecs.length > sec.length) {
        var dropIds = new Set();
        for (var j = sec.length; j < oldSecs.length; j++) dropIds.add(oldSecs[j].id);
        state.instances = state.instances.filter(function (it) { return !dropIds.has(it.id); });
      }
      orb.members = nextIds;
      invalidatePick();
      return true;
    }

    if (orb.kind === 'line') {
      var pEx = findExtra(orb.primary);
      if (!pEx) { ui.liveOrbit = null; return false; }
      var memberSet = new Set(orb.members);
      var otherLines = [];
      state.extras.forEach(function (ex) {
        if (ex.type === 'line' && !memberSet.has(ex.id)) otherLines.push(lineExtraLine(ex));
      });
      var lCopies = symmetryLineCopies(pEx).slice(1).filter(function (cp) {
        var ln = lineExtraLine(cp);
        return !otherLines.some(function (ol) { return sameInfiniteLine(ol, ln); });
      });
      var oldEx = [];
      orb.members.forEach(function (id) {
        if (id === pEx.id) return;
        var o = findExtra(id);
        if (o) oldEx.push(o);
      });
      var nextExIds = [pEx.id];
      for (var li = 0; li < lCopies.length; li++) {
        if (li < oldEx.length) {
          oldEx[li].x = lCopies[li].x;
          oldEx[li].y = lCopies[li].y;
          oldEx[li].rot = lCopies[li].rot || 0;
          nextExIds.push(oldEx[li].id);
        } else {
          var eid = 'extra-' + (nextExtra++);
          state.extras.push({
            id: eid, type: 'line',
            x: lCopies[li].x, y: lCopies[li].y, rot: lCopies[li].rot || 0
          });
          nextExIds.push(eid);
        }
      }
      if (oldEx.length > lCopies.length) {
        var dropEx = new Set();
        for (var lj = lCopies.length; lj < oldEx.length; lj++) dropEx.add(oldEx[lj].id);
        state.extras = state.extras.filter(function (ex) { return !dropEx.has(ex.id); });
      }
      orb.members = nextExIds;
      rebuild();
      return true;
    }

    if (orb.kind === 'starburst') {
      var pC = orb.primary;
      if (state.centers.indexOf(pC) === -1) { ui.liveOrbit = null; return false; }
      var bp = pC.petals || state.n;
      var cMemberSet = new Set(orb.members);
      var otherCenters = state.centers.filter(function (c) { return !cMemberSet.has(c); });
      var cCopies = symmetryCenterCopies(pC).slice(1).filter(function (cp) {
        return !otherCenters.some(function (oc) { return sameStarburst(oc, cp); });
      });
      var oldCs = orb.members.filter(function (c) {
        return c !== pC && state.centers.indexOf(c) !== -1;
      });
      var nextCs = [pC];
      for (var ci = 0; ci < cCopies.length; ci++) {
        if (ci < oldCs.length) {
          oldCs[ci].x = cCopies[ci].x;
          oldCs[ci].y = cCopies[ci].y;
          if (cCopies[ci].rot) oldCs[ci].rot = cCopies[ci].rot; else delete oldCs[ci].rot;
          if (bp !== state.n) oldCs[ci].petals = bp; else delete oldCs[ci].petals;
          nextCs.push(oldCs[ci]);
        } else {
          var nc = { x: cCopies[ci].x, y: cCopies[ci].y };
          if (cCopies[ci].rot) nc.rot = cCopies[ci].rot;
          if (bp !== state.n) nc.petals = bp;
          state.centers.push(nc);
          nextCs.push(nc);
        }
      }
      if (oldCs.length > cCopies.length) {
        var dropCs = new Set();
        for (var cj = cCopies.length; cj < oldCs.length; cj++) dropCs.add(oldCs[cj]);
        state.centers = state.centers.filter(function (c) { return !dropCs.has(c); });
      }
      orb.members = nextCs;
      var pIdx = state.centers.indexOf(pC);
      if (ui.selectedCenter != null) ui.selectedCenter = pIdx;
      if (ui.dragCenter != null) ui.dragCenter = pIdx;
      touchCustom();
      rebuild();
      refreshCentersList();
      return true;
    }

    return false;
  }

  /* ---------------- group actions --------------------------- */

  function selectionCentroid() {
    var sx = 0, sy = 0, k = 0;
    eachSelectedInstance(function (inst) { sx += inst.x; sy += inst.y; k++; });
    return k ? { x: sx / k, y: sy / k } : { x: 0, y: 0 };
  }

  function rotateSelection(dir) {
    // rotate the group about its centroid; every edge stays in-system
    var c = selectionCentroid();
    var ang = dir * Math.PI / state.n;
    var cos = Math.cos(ang), sin = Math.sin(ang);
    eachSelectedInstance(function (inst) {
      var dx = inst.x - c.x, dy = inst.y - c.y;
      inst.x = c.x + dx * cos - dy * sin;
      inst.y = c.y + dx * sin + dy * cos;
      inst.rot += dir;
    });
  }

  function reflectSelection() {
    // mirror the group over the horizontal line through its centroid:
    // positions flip in y, and each instance's rotation negates as its
    // reflection toggles — M·R(θ)·F^f = R(−θ)·F^(f+1)
    var c = selectionCentroid();
    eachSelectedInstance(function (inst) {
      inst.y = 2 * c.y - inst.y;
      inst.rot = ((-(inst.rot) % (2 * state.n)) + 2 * state.n) % (2 * state.n);
      inst.reflect = !inst.reflect;
    });
  }

  function copySelection() {
    if (!ui.selectedInstances.size) return;
    var minX = Infinity, minY = Infinity;
    eachSelectedInstance(function (inst) {
      minX = Math.min(minX, inst.x);
      minY = Math.min(minY, inst.y);
    });
    ui.clipboard = [];
    eachSelectedInstance(function (inst) {
      ui.clipboard.push({
        tileId: inst.tileId, dx: inst.x - minX, dy: inst.y - minY,
        rot: inst.rot, reflect: inst.reflect
      });
    });
    updateHint(ui.clipboard.length +
      (ui.clipboard.length === 1 ? ' tile' : ' tiles') + ' copied — Ctrl+V pastes at the cursor');
  }

  function pasteClipboard() {
    if (!ui.clipboard || !ui.clipboard.length) return;
    var at = ui.lastCursor;
    var sel = new Set();
    ui.clipboard.forEach(function (c) {
      if (!R.tileById(state, c.tileId)) return;   // tile was deleted meanwhile
      var inst = {
        id: 'inst-' + (nextInstance++),
        tileId: c.tileId,
        x: c.dx + (at ? at.x : 0.75),
        y: c.dy + (at ? at.y : 0.75),
        rot: c.rot,
        reflect: c.reflect
      };
      state.instances.push(inst);
      sel.add(inst.id);
    });
    ui.selectedInstances = sel;
    ui.selectedExtra = null;
    invalidatePick();
    updateSelInstUI();
    requestDraw();
    saveSoon();
  }

  /* ---------------- snapping -------------------------------- */

  // Intersection point of segments s and t (small tolerance at the
  // ends), or null. Parallel segments never cross.
  function segCross(s, t) {
    var ax = s.b.x - s.a.x, ay = s.b.y - s.a.y;
    var bx = t.b.x - t.a.x, by = t.b.y - t.a.y;
    var den = ax * by - ay * bx;
    if (Math.abs(den) < 1e-12) return null;
    var cx = t.a.x - s.a.x, cy = t.a.y - s.a.y;
    var u = (cx * by - cy * bx) / den;
    var v = (cx * ay - cy * ax) / den;
    if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
    return { x: s.a.x + u * ax, y: s.a.y + u * ay };
  }

  // Crossings of the extras' construction lines with the skeleton and
  // with each other (a starburst extra's own crossings included). The
  // extras never pass through the arrangement, so these points are not
  // in state.verts — but they are exactly where a drawn tile's corners
  // want to land.
  function isExcludedExtra(ex, excl) {
    if (!excl) return false;
    return excl instanceof Set ? excl.has(ex.id) : ex.id === excl;
  }

  function extraCrossingTargets(excludeExtra) {
    var pts = [];
    if (!state.extras.length) return pts;
    var groups = [];
    state.extras.forEach(function (ex) {
      if (isExcludedExtra(ex, excludeExtra)) return;
      groups.push(extraSegments(ex));
    });
    var skel = skeletonSegments();
    for (var i = 0; i < groups.length; i++) {
      for (var k = 0; k < groups[i].length; k++) {
        var l, p;
        for (l = 0; l < skel.length; l++) {
          p = segCross(groups[i][k], skel[l]);
          if (p) pts.push(p);
        }
        for (var j = i; j < groups.length; j++) {
          for (l = (j === i ? k + 1 : 0); l < groups[j].length; l++) {
            p = segCross(groups[i][k], groups[j][l]);
            if (p) pts.push(p);
          }
        }
      }
    }
    return pts;
  }

  // Crossings of target segments (tile edges, skeleton, extras) around
  // the given point(s) — computed locally so the cost stays flat no
  // matter how many tiles are placed. Any crossing within snap range of
  // a point lies on two segments that both pass within that range of
  // it, so prefiltering the segments by distance loses nothing.
  // This is what makes EVERY intersection snappable: lines × starbursts,
  // lines × tile edges, starbursts × tile edges, tile edges × tile
  // edges, in every snapping context (draw, stamp, drag, place).
  function crossingTargetsNear(points, excludeSet, excludeExtra, excludeCenter) {
    if (!Array.isArray(points)) points = [points];
    var r = SNAP_DIST / state.view.scale;
    var segs = collectTargetLines(excludeSet, excludeExtra).filter(function (s) {
      for (var i = 0; i < points.length; i++) {
        if (geo.distToSegment(points[i], s.a, s.b) <= r) return true;
      }
      return false;
    });
    // While centre(s) or line(s) are being dragged their own lines move
    // with them, so their crossings are not snap targets — drop segments
    // lying on any excluded centre's or excluded line extra's lines.
    var dropLines = [];
    if (excludeCenter != null) {
      var exclCs = Array.isArray(excludeCenter)
        ? excludeCenter
        : (state.centers[excludeCenter] ? [state.centers[excludeCenter]] : []);
      exclCs.forEach(function (cc) {
        if (cc) dropLines = dropLines.concat(geo.starburstLines(cc.x, cc.y, cc.petals || state.n, cc.rot));
      });
    }
    if (excludeExtra) {
      state.extras.forEach(function (ex) {
        if (ex.type === 'line' && isExcludedExtra(ex, excludeExtra)) {
          dropLines.push(lineExtraLine(ex));
        }
      });
    }
    if (dropLines.length) {
      segs = segs.filter(function (s) {
        return !dropLines.some(function (L) {
          return Math.abs(s.a.x * L.nx + s.a.y * L.ny - L.c) < 1e-7 &&
                 Math.abs(s.b.x * L.nx + s.b.y * L.ny - L.c) < 1e-7;
        });
      });
    }
    var pts = [];
    for (var i = 0; i < segs.length; i++) {
      for (var j = i + 1; j < segs.length; j++) {
        var p = segCross(segs[i], segs[j]);
        if (p) pts.push(p);
      }
    }
    return pts;
  }

  // Point snap targets: starburst centres, skeleton crossings, extra
  // anchors, outer vertices of placed tiles, and the starburst centres
  // a tile includes (they ride with the instance). excludeSet: Set of
  // instance ids to skip (e.g. the dragged selection).
  function collectTargetVertices(excludeSet, excludeExtra) {
    var targets = state.centers.slice();
    if (state.verts) targets = targets.concat(state.verts);
    targets = targets.concat(extraCrossingTargets(excludeExtra));
    state.extras.forEach(function (ex) {
      if (isExcludedExtra(ex, excludeExtra)) return;
      targets.push({ x: ex.x, y: ex.y });
    });
    state.instances.forEach(function (other) {
      if (excludeSet && excludeSet.has(other.id)) return;
      var ot = R.tileById(state, other.tileId);
      if (!ot) return;
      var oc = ot.outerCount || 1;
      for (var oi = 0; oi < oc; oi++) {
        ot.loops[oi].forEach(function (p) {
          targets.push(T.transformPoint(p, other, state.n));
        });
      }
      if (ot.centers) {
        ot.centers.forEach(function (p) {
          targets.push(T.transformPoint(p, other, state.n));
        });
      }
    });
    return targets;
  }

  // The skeleton as segments (state.edges resolved to points, minus the
  // clip-rect border) — the "underlying lines" design mode snaps to.
  // Line extras are part of the arrangement now, so their clipped edges
  // are included here like any starburst line.
  function skeletonSegments() {
    if (!state.clipRect || !state.edges) return [];
    var r = state.clipRect, out = [];
    state.edges.forEach(function (e) {
      var a = state.verts[e.a], b = state.verts[e.b];
      if (!onBorderEdge(a, b, r)) out.push({ a: a, b: b });
    });
    return out;
  }

  function longSegment(nx, ny, c) {
    var dx = -ny, dy = nx, ox = nx * c, oy = ny * c, L = 60;
    return { a: { x: ox - L * dx, y: oy - L * dy }, b: { x: ox + L * dx, y: oy + L * dy } };
  }

  function extraSegments(ex) {
    if (ex.type === 'starburst') {
      return geo.starburstLines(ex.x, ex.y, ex.petals || state.n, ex.rot).map(function (L) {
        return longSegment(L.nx, L.ny, L.c);
      });
    }
    var ang = ex.rot * Math.PI / state.n;
    var nx = -Math.sin(ang), ny = Math.cos(ang);
    return [longSegment(nx, ny, ex.x * nx + ex.y * ny)];
  }

  // Line snap targets: the skeleton, other tiles' edges, extras' lines.
  function collectTargetLines(excludeSet, excludeExtra) {
    var segs = skeletonSegments();
    state.instances.forEach(function (other) {
      if (excludeSet && excludeSet.has(other.id)) return;
      var ot = R.tileById(state, other.tileId);
      if (ot) segs = segs.concat(instanceEdgesWorld(ot, other));
    });
    state.extras.forEach(function (ex) {
      if (isExcludedExtra(ex, excludeExtra)) return;
      segs = segs.concat(extraSegments(ex));
    });
    return segs;
  }

  function instanceVertices(tile, inst) {
    var pts = [];
    var oc = tile.outerCount || 1;
    for (var li = 0; li < oc; li++) {
      tile.loops[li].forEach(function (p) {
        pts.push(T.transformPoint(p, inst, state.n));
      });
    }
    return pts;
  }

  function instanceEdgesWorld(tile, inst) {
    var edges = [];
    var oc = tile.outerCount || 1;
    for (var li = 0; li < oc; li++) {
      var loop = T.transformLoop(tile.loops[li], inst, state.n);
      for (var i = 0; i < loop.length; i++) {
        edges.push({ a: loop[i], b: loop[(i + 1) % loop.length] });
      }
    }
    return edges;
  }

  // Best vertex-to-vertex snap delta within SNAP_DIST, or null.
  function vertexSnapDelta(mine, targets) {
    var best = null, bestD = SNAP_DIST / state.view.scale;
    mine.forEach(function (m) {
      targets.forEach(function (t) {
        var d = Math.hypot(m.x - t.x, m.y - t.y);
        if (d < bestD) { bestD = d; best = { dx: t.x - m.x, dy: t.y - m.y }; }
      });
    });
    return best;
  }

  // Edge-guide snap: if a dragged edge is nearly parallel to a target
  // edge, close to its line, and overlapping along it, snap the dragged
  // tile along the edge normal so the two edges become collinear.
  function edgeGuideDelta(mineEdges, targetEdges) {
    var best = null, bestGap = SNAP_DIST / state.view.scale;
    var ANG_TOL = 1.5 * Math.PI / 180;
    mineEdges.forEach(function (e) {
      var eAng = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x);
      var eMid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
      targetEdges.forEach(function (t) {
        var tAng = Math.atan2(t.b.y - t.a.y, t.b.x - t.a.x);
        var d = Math.abs(eAng - tAng) % Math.PI;
        if (d > Math.PI / 2) d = Math.PI - d;
        if (d > ANG_TOL) return;
        // target edge normal and the signed gap between the two lines
        var ux = Math.cos(tAng), uy = Math.sin(tAng);
        var nx = -uy, ny = ux;
        var tMid = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 };
        var gap = (eMid.x - tMid.x) * nx + (eMid.y - tMid.y) * ny;
        if (Math.abs(gap) > bestGap) return;
        // projections must overlap along the edge direction
        function proj(p) { return p.x * ux + p.y * uy; }
        var e0 = Math.min(proj(e.a), proj(e.b)), e1 = Math.max(proj(e.a), proj(e.b));
        var t0 = Math.min(proj(t.a), proj(t.b)), t1 = Math.max(proj(t.a), proj(t.b));
        if (Math.max(e0, t0) > Math.min(e1, t1) + 1e-9) return;
        bestGap = Math.abs(gap);
        best = { dx: -gap * nx, dy: -gap * ny };
      });
    });
    return best;
  }

  // Point-to-line snap: nearest perpendicular projection within range.
  function lineSnapDelta(points, segments) {
    var best = null, bestD = SNAP_DIST / state.view.scale;
    points.forEach(function (p) {
      segments.forEach(function (s) {
        var dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
        var l2 = dx * dx + dy * dy;
        if (!l2) return;
        var t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2;
        if (t < -0.02 || t > 1.02) return;      // stay near the drawn part
        var qx = s.a.x + t * dx, qy = s.a.y + t * dy;
        var d = Math.hypot(p.x - qx, p.y - qy);
        if (d < bestD && d > 1e-9) {
          bestD = d;
          best = { dx: qx - p.x, dy: qy - p.y };
        }
      });
    });
    return best;
  }

  // Snap for a single point (grabbed vertex, extra anchor, draw-tile
  // click, symmetry centre, river start): point targets (vertices,
  // centres, tile-included centres) and every intersection near the
  // point first, then the skeleton / lines.
  function pointSnapDelta(p) {
    var exclInst = liveOrbitExcludedInstances(ui.selectedInstances);
    var exclExtra = ui.dragExtra ? liveOrbitExcludedExtras(ui.dragExtra.id) : null;
    var targets = collectTargetVertices(exclInst, exclExtra)
      .concat(crossingTargetsNear([p], exclInst, exclExtra));
    return vertexSnapDelta([p], targets) ||
           lineSnapDelta([p], collectTargetLines(exclInst, exclExtra));
  }

  // Snap for a dragged tile: grabbed-vertex drags snap only that vertex;
  // middle drags try all vertices, then the lines, then edge alignment.
  function computeSnapDelta(inst, grabPoint) {
    var tile = R.tileById(state, inst.tileId);
    if (!tile) return null;
    var excl = liveOrbitExcludedInstances(ui.selectedInstances);
    if (grabPoint) return pointSnapDelta(grabPoint);
    var verts = instanceVertices(tile, inst);
    var targets = collectTargetVertices(excl).concat(crossingTargetsNear(verts, excl));
    var delta = vertexSnapDelta(verts, targets);
    if (!delta) delta = lineSnapDelta(verts, collectTargetLines(excl));
    if (!delta) {
      var targetEdges = [];
      state.instances.forEach(function (other) {
        if (excl.has(other.id)) return;
        var ot = R.tileById(state, other.tileId);
        if (ot) targetEdges = targetEdges.concat(instanceEdgesWorld(ot, other));
      });
      delta = edgeGuideDelta(instanceEdgesWorld(tile, inst), targetEdges);
    }
    return delta;
  }

  /* ---------------- edge mating (ghost placement) ------------ */

  // If the cursor is near an edge of a placed tile and the armed tile
  // has an edge of matching length, return the mated ghost transform.
  function findMate(cursorWorld) {
    var tile = R.tileById(state, ui.armedTileId);
    if (!tile) return null;
    var near = 26 / state.view.scale;
    var best = null;
    state.instances.forEach(function (inst) {
      var ot = R.tileById(state, inst.tileId);
      if (!ot) return;
      instanceEdgesWorld(ot, inst).forEach(function (edge) {
        var d = geo.distToSegment(cursorWorld, edge.a, edge.b);
        if (d > near) return;
        var m = T.mateToEdge(tile, state.n, ui.armedReflect, edge.a, edge.b);
        if (!m) return;
        if (!best || Math.abs(m.dLen) < Math.abs(best.dLen) ||
            (Math.abs(m.dLen) === Math.abs(best.dLen) && d < best.cursorDist)) {
          best = m;
          best.cursorDist = d;
          best.mateEdge = { a: edge.a, b: edge.b };
        }
      });
    });
    return best;
  }

  /* ---------------- pointer ---------------------------------- */

  function canvasPos(ev) {
    var r = canvas.getBoundingClientRect();
    return { sx: ev.clientX - r.left, sy: ev.clientY - r.top };
  }

  function toWorld(sx, sy) {
    return R.screenToWorld(state.view, canvas.clientWidth, canvas.clientHeight, sx, sy);
  }

  canvas.addEventListener('pointerdown', function (ev) {
    canvas.setPointerCapture(ev.pointerId);
    var p = canvasPos(ev);
    ui.downPos = { sx: p.sx, sy: p.sy, button: ev.button };
    var w = toWorld(p.sx, p.sy);

    if (ev.button === 1 || ui.spaceDown) {
      ui.panning = true;
      ui.panStart = { sx: p.sx, sy: p.sy, cx: state.view.cx, cy: state.view.cy };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (ev.button !== 0) return;

    if (state.mode === 'pick') {
      ui.panning = true;
      ui.panStart = { sx: p.sx, sy: p.sy, cx: state.view.cx, cy: state.view.cy };
    } else {
      if (ui.riverArmed || ui.spacingPick) {
        // clicks commit on pointerup
      } else if (ui.armedTileId || ui.armedExtra || ui.symArmed) {
        // stamp / drop / place on pointerup if it was a click
      } else if (ui.drawing) {
        // add a vertex on pointerup if it was a click
      } else if (ui.addCenterArmed) {
        // centre drops on pointerup
      } else {
        // free canvas — precise point targets first, then area grabs:
        // symmetry marker, a starburst centre, a line crossing (grab a
        // starburst by it), a tile, a line extra, a river band, then
        // empty space starts a marquee
        if (symAt(w)) {
          clearLiveOrbit();
          ui.symSelected = true;
          ui.selectedCenter = null;
          ui.selectedInstances = new Set();
          ui.selectedExtra = null;
          ui.dragSym = { startX: w.x, startY: w.y, ox: state.symmetry.x, oy: state.symmetry.y };
          updateSelInstUI();
          updateHint();
          requestDraw();
          return;
        }
        ui.symSelected = false;
        // any other free-canvas click re-aims the selection (a centre hit
        // below sets its own)
        ui.selectedCenter = null;
        var ci = centerAt(p.sx, p.sy);
        if (ci != null) {
          var hitC = state.centers[ci];
          if (liveOrbitHas('starburst', hitC)) ui.liveOrbit.primary = hitC;
          else clearLiveOrbit();
          ui.selectedCenter = ci;
          ui.selectedInstances = new Set();
          ui.selectedExtra = null;
          ui.selectedRiver = null;
          ui.dragCenter = ci;
          ui.dragGrab = { x: 0, y: 0 };
          ui.centerSnapTargets = buildCenterSnapTargets(
            ui.liveOrbit && ui.liveOrbit.kind === 'starburst' ? new Set(ui.liveOrbit.members) : ci
          );
          updateSelInstUI();
          updateHint();
          requestDraw();
        } else {
          var cg = crossingAt(p.sx, p.sy);
          if (cg) {
            var gc = state.centers[cg.index];
            if (liveOrbitHas('starburst', gc)) ui.liveOrbit.primary = gc;
            else clearLiveOrbit();
            ui.selectedCenter = cg.index;
            ui.selectedInstances = new Set();
            ui.selectedExtra = null;
            ui.selectedRiver = null;
            ui.dragCenter = cg.index;
            ui.dragGrab = { x: cg.point.x - gc.x, y: cg.point.y - gc.y };
            ui.centerSnapTargets = buildCenterSnapTargets(
              ui.liveOrbit && ui.liveOrbit.kind === 'starburst' ? new Set(ui.liveOrbit.members) : cg.index
            );
            updateSelInstUI();
            updateHint();
            requestDraw();
          } else {
            var inst = instanceAt(w);
            if (inst) {
              if (ev.shiftKey) {
                clearLiveOrbit();
                // shift-click adds / removes from the group, no drag
                if (ui.selectedInstances.has(inst.id)) ui.selectedInstances.delete(inst.id);
                else ui.selectedInstances.add(inst.id);
                ui.selectedExtra = null;
                updateSelInstUI();
                updateHint();
                requestDraw();
              } else {
                if (liveOrbitHas('tile', inst.id)) {
                  ui.liveOrbit.primary = inst.id;
                  ui.selectedInstances = new Set([inst.id]);
                } else {
                  clearLiveOrbit();
                  if (!ui.selectedInstances.has(inst.id)) {
                    ui.selectedInstances = new Set([inst.id]);
                  }
                }
                ui.selectedExtra = null;
                var tile0 = R.tileById(state, inst.tileId);
                var gv = tile0 ? vertexOnInstance(tile0, inst, p.sx, p.sy) : null;
                var origins = {};
                eachSelectedInstance(function (o) { origins[o.id] = { x: o.x, y: o.y }; });
                ui.dragInstance = {
                  id: inst.id, startX: w.x, startY: w.y,
                  origins: origins, vertex: gv
                };
                updateSelInstUI();
                updateHint();
                requestDraw();
              }
            } else {
              var ex0 = extraAt(w);
              if (ex0) {
                if (!ev.shiftKey && liveOrbitHas('line', ex0.id)) {
                  ui.liveOrbit.primary = ex0.id;
                } else {
                  clearLiveOrbit();
                }
                ui.selectedExtra = ex0.id;
                if (!ev.shiftKey) ui.selectedInstances = new Set();
                ui.dragExtra = { id: ex0.id, startX: w.x, startY: w.y, ox: ex0.x, oy: ex0.y };
                updateSelInstUI();
                updateHint();
                requestDraw();
              } else {
                clearLiveOrbit();
                var rvc = riverAt(w);          // a river band grabs the click before the marquee
                if (rvc) {
                  ui.selectedRiver = rvc.id;
                  updateHint('River selected — Del removes it · Esc deselects');
                  updateSelInstUI();
                  requestDraw();
                } else {
                  ui.selectedRiver = null;
                  // empty canvas: marquee select (pan is space-drag / middle-drag)
                  if (!ev.shiftKey) {
                    ui.selectedInstances = new Set();
                    ui.selectedExtra = null;
                  }
                  ui.marquee = { x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy, additive: ev.shiftKey };
                  updateSelInstUI();
                  updateHint();
                  requestDraw();
                }
              }
            }
          }
        }
      }
    }
  });

  canvas.addEventListener('pointermove', function (ev) {
    var p = canvasPos(ev);
    var w = toWorld(p.sx, p.sy);
    ui.lastCursor = w;
    el.readout.textContent =
      'X ' + fmt(w.x) + ' · Y ' + fmt(w.y) + ' · N ' + state.n + ' · A ' + fmt(state.spacing);

    if (ui.panning && ui.panStart) {
      state.view.cx = ui.panStart.cx - (p.sx - ui.panStart.sx) / state.view.scale;
      state.view.cy = ui.panStart.cy + (p.sy - ui.panStart.sy) / state.view.scale;
      requestDraw();
      return;
    }
    if (ui.dragCenter != null) {
      var c = state.centers[ui.dragCenter];
      var grab = ui.dragGrab || { x: 0, y: 0 };
      // the grabbed point (centre or own-crossing) rides under the cursor
      var snapped = null;
      if (state.opts.snap) {
        var bestD = SNAP_DIST / state.view.scale;
        var scanTargets = function (t) {
          var d = Math.hypot(t.x - w.x, t.y - w.y);
          if (d < bestD) { bestD = d; snapped = t; }
        };
        if (ui.centerSnapTargets) ui.centerSnapTargets.forEach(scanTargets);
        // live: every STATIC intersection near the cursor — tile×tile,
        // skeleton×tile edge (line extras and other centres included),
        // extra×tile edge. The dragged centre's own lines (and live-orbit
        // partner centres' lines) are excluded so nothing self-snaps.
        var exclC = (ui.liveOrbit && ui.liveOrbit.kind === 'starburst')
          ? ui.liveOrbit.members : ui.dragCenter;
        crossingTargetsNear([w], null, null, exclC).forEach(scanTargets);
      }
      if (snapped) {
        c.x = snapped.x - grab.x;
        c.y = snapped.y - grab.y;
      } else {
        c.x = Math.round((w.x - grab.x) * 1000) / 1000;
        c.y = Math.round((w.y - grab.y) * 1000) / 1000;
      }
      if (snapped !== ui.centerSnap) { ui.centerSnap = snapped; }
      if (liveOrbitHas('starburst', c)) {
        syncLiveOrbit();
        updateSelInstUI();
      } else {
        touchCustom();
        rebuild();           // live: re-cut the arrangement while dragging
        refreshCentersList();
      }
      saveSoon(true);
      return;
    }
    if (ui.dragInstance) {
      var d0 = ui.dragInstance;
      var g0 = findInstance(d0.id);
      if (g0) {
        var cand = { dx: w.x - d0.startX, dy: w.y - d0.startY };
        g0.x = d0.origins[d0.id].x + cand.dx;
        g0.y = d0.origins[d0.id].y + cand.dy;
        var sd = null;
        if (state.opts.snap) {
          // vertex-grab: snap only the grabbed vertex; middle-drag: full snap
          sd = computeSnapDelta(g0, d0.vertex
            ? { x: d0.vertex.x + cand.dx, y: d0.vertex.y + cand.dy }
            : null);
        }
        if (sd) { cand.dx += sd.dx; cand.dy += sd.dy; }
        Object.keys(d0.origins).forEach(function (oid) {
          var o = findInstance(oid);
          if (o) {
            o.x = d0.origins[oid].x + cand.dx;
            o.y = d0.origins[oid].y + cand.dy;
          }
        });
        if (liveOrbitHas('tile', d0.id)) {
          syncLiveOrbit();
          updateSelInstUI();
        }
        requestDraw();
      }
      return;
    }
    if (ui.dragExtra) {
      var exd = findExtra(ui.dragExtra.id);
      if (exd) {
        exd.x = ui.dragExtra.ox + (w.x - ui.dragExtra.startX);
        exd.y = ui.dragExtra.oy + (w.y - ui.dragExtra.startY);
        if (state.opts.snap) {
          var sd2 = pointSnapDelta({ x: exd.x, y: exd.y });
          if (sd2) { exd.x += sd2.dx; exd.y += sd2.dy; }
        }
        if (liveOrbitHas('line', exd.id)) {
          syncLiveOrbit();
          updateSelInstUI();
        } else if (exd.type === 'line') {
          rebuild();   // the line re-cuts the arrangement
        } else {
          requestDraw();
        }
      }
      return;
    }
    if (ui.dragSym) {
      var ds = state.symmetry;
      if (ds) {
        ds.x = ui.dragSym.ox + (w.x - ui.dragSym.startX);
        ds.y = ui.dragSym.oy + (w.y - ui.dragSym.startY);
        if (state.opts.snap) {
          var sd3 = pointSnapDelta({ x: ds.x, y: ds.y });
          if (sd3) { ds.x += sd3.dx; ds.y += sd3.dy; }
        }
        requestDraw();
      }
      return;
    }
    if (ui.marquee) {
      ui.marquee.x1 = p.sx;
      ui.marquee.y1 = p.sy;
      requestDraw();
      return;
    }

    // hover states
    if (ui.riverArmed) {
      if (!ui.river) ui.river = { pts: [], cand: null };
      var rv2 = ui.river;
      if (rv2.pts.length) {
        var cand = riverConstrain(rv2.pts[rv2.pts.length - 1], w);
        cand.closing = false;
        if (rv2.pts.length >= 3) {
          var s0r = toScreen(rv2.pts[0].x, rv2.pts[0].y);
          var scr = toScreen(cand.x, cand.y);
          if (Math.hypot(s0r.x - scr.x, s0r.y - scr.y) <= 10) {
            cand.closing = true;
            cand.x = rv2.pts[0].x;
            cand.y = rv2.pts[0].y;
          }
        }
        rv2.cand = cand;
      } else {
        rv2.cand = riverStartSnap(w);
      }
      canvas.style.cursor = 'copy';
      requestDraw();
      return;
    }
    if (ui.spacingPick && state.mode === 'design') {
      var ciS = centerAt(p.sx, p.sy);
      ui.spacingPick.cursor = ciS != null
        ? { x: state.centers[ciS].x, y: state.centers[ciS].y } : w;
      canvas.style.cursor = ciS != null ? 'copy' : 'crosshair';
      requestDraw();
      return;
    }
    if (state.mode === 'pick') {
      var fi = faceAt(w);
      var hfs = fi != null ? symmetryFacesFor(fi, ev.altKey) : null;
      var sameHover = (fi === ui.hoverFace) &&
        ((!hfs && !ui.hoverFaces) ||
         (hfs && ui.hoverFaces && hfs.length === ui.hoverFaces.length &&
          hfs.every(function (v, idx) { return v === ui.hoverFaces[idx]; })));
      if (!sameHover) { ui.hoverFace = fi; ui.hoverFaces = hfs; requestDraw(); }
      canvas.style.cursor = fi != null ? 'pointer' : 'crosshair';
    } else {
      if (ui.addCenterArmed) {
        // live preview of the new centre at its snapped position
        var gp2 = { x: w.x, y: w.y };
        if (state.opts.snap) {
          var ad = pointSnapDelta(gp2);
          if (ad) { gp2.x += ad.dx; gp2.y += ad.dy; }
        }
        if (!ui.addCenterGhost ||
            Math.hypot(ui.addCenterGhost.x - gp2.x, ui.addCenterGhost.y - gp2.y) > 1e-12) {
          ui.addCenterGhost = gp2;
          ui.addCenterGhostCopies = symmetryCenterCopies({
            x: gp2.x, y: gp2.y, rot: 0, petals: pendingPetals()
          });
          requestDraw();
        }
        canvas.style.cursor = 'copy';
        return;
      }
      var ci = centerAt(p.sx, p.sy);
      var cg = ci == null ? crossingAt(p.sx, p.sy) : null;
      var hc = cg ? cg.point : null;
      if (ci !== ui.hoverCenter) { ui.hoverCenter = ci; requestDraw(); }
      if ((!hc) !== (!ui.hoverCrossing) ||
          (hc && ui.hoverCrossing &&
            (hc.x !== ui.hoverCrossing.x || hc.y !== ui.hoverCrossing.y))) {
        ui.hoverCrossing = hc;
        requestDraw();
      }
      var hot = (!ui.armedTileId && !ui.armedExtra && !ui.drawing) &&
        (instanceAt(w) || extraAt(w));
      canvas.style.cursor =
        (ui.armedTileId || ui.armedExtra || ui.drawing) ? 'copy' :
        (ci != null || cg || hot) ? 'move' : 'crosshair';
    }
    if (ui.armedTileId && state.mode === 'design') {
      var ghost = {
        tileId: ui.armedTileId, x: w.x, y: w.y,
        rot: ui.armedRot, reflect: ui.armedReflect, mateEdge: null
      };
      var mate = state.opts.mating ? findMate(w) : null;
      if (mate) {
        ghost.x = mate.x; ghost.y = mate.y;
        ghost.rot = mate.rot; ghost.reflect = mate.reflect;
        ghost.mateEdge = mate.mateEdge;
        // keep the mated orientation when the cursor leaves the edge
        ui.armedRot = mate.rot;
        ui.armedReflect = mate.reflect;
      } else if (state.opts.snap) {
        var gtile = R.tileById(state, ui.armedTileId);
        if (gtile) {
          var gv = instanceVertices(gtile, ghost);
          var gtargets = collectTargetVertices(null).concat(crossingTargetsNear(gv, null));
          var gd = vertexSnapDelta(gv, gtargets);
          if (!gd) gd = lineSnapDelta(gv, collectTargetLines(null));
          if (gd) { ghost.x += gd.dx; ghost.y += gd.dy; }
        }
      }
      ui.ghost = ghost;
      ui.ghostCopies = symmetryCopies(ghost);
      requestDraw();
    }
    if (ui.armedExtra && state.mode === 'design') {
      var gp = { x: w.x, y: w.y };
      if (state.opts.snap) {
        var gsd = pointSnapDelta(gp);
        if (gsd) { gp.x += gsd.dx; gp.y += gsd.dy; }
      }
      ui.ghostExtra = { type: ui.armedExtra, x: gp.x, y: gp.y,
        rot: ui.armedExtraRot, petals: pendingPetals() };
      ui.ghostExtraCopies = symmetryExtraCopies(ui.ghostExtra);
      requestDraw();
    } else if (ui.ghostExtra) {
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      requestDraw();
    }
    if (ui.drawing && state.mode === 'design') {
      ui.drawing.cursor = snapPointForDrawing(w);
      requestDraw();
    }
  });

  canvas.addEventListener('pointerup', function (ev) {
    var p = canvasPos(ev);
    var wasClick = ui.downPos &&
      Math.hypot(p.sx - ui.downPos.sx, p.sy - ui.downPos.sy) < CLICK_TOLERANCE &&
      ui.downPos.button === 0 && !ui.spaceDown;
    var w = toWorld(p.sx, p.sy);

    ui.panning = false;
    ui.panStart = null;
    canvas.style.cursor = 'crosshair';

    if (ui.dragCenter != null) {
      ui.dragCenter = null;
      ui.dragGrab = null;
      ui.centerSnap = null;
      ui.centerSnapTargets = null;
      rebuild();
      saveSoon();
      return;
    }
    if (ui.dragInstance) {
      var d1 = ui.dragInstance;
      ui.dragInstance = null;
      // plain click on a tile inside a multi-selection collapses to just it
      if (wasClick && ui.selectedInstances.size > 1) {
        ui.selectedInstances = new Set([d1.id]);
        updateSelInstUI();
        requestDraw();
      }
      saveSoon();
      return;
    }
    if (ui.dragExtra) { ui.dragExtra = null; saveSoon(); return; }
    if (ui.dragSym) { ui.dragSym = null; saveSoon(); return; }
    if (ui.marquee) {
      var m = ui.marquee;
      ui.marquee = null;
      var big = Math.hypot(m.x1 - m.x0, m.y1 - m.y0) >= CLICK_TOLERANCE;
      if (big) {
        var w0 = toWorld(Math.min(m.x0, m.x1), Math.min(m.y0, m.y1));
        var w1 = toWorld(Math.max(m.x0, m.x1), Math.max(m.y0, m.y1));
        var minX = Math.min(w0.x, w1.x), maxX = Math.max(w0.x, w1.x);
        var minY = Math.min(w0.y, w1.y), maxY = Math.max(w0.y, w1.y);
        var sel2 = m.additive ? ui.selectedInstances : new Set();
        state.instances.forEach(function (inst) {
          if (inst.x >= minX && inst.x <= maxX && inst.y >= minY && inst.y <= maxY) {
            sel2.add(inst.id);
          }
        });
        ui.selectedInstances = sel2;
        updateSelInstUI();
        requestDraw();
      }
      return;
    }
    if (!wasClick) return;

    if (state.mode === 'pick') {
      var fi = faceAt(w);
      if (fi != null) toggleFace(fi, ev.altKey);
    } else {
      if (ui.riverArmed) riverClick(w);
      else if (ui.spacingPick) spacingPickClick(p);
      else if (ui.addCenterArmed) {
        var at = ui.addCenterGhost || w;
        var bp = pendingPetals();
        var baseC = {
          x: state.symmetry ? at.x : Math.round(at.x * 1000) / 1000,
          y: state.symmetry ? at.y : Math.round(at.y * 1000) / 1000,
          rot: 0,
          petals: bp
        };
        var cCopies = symmetryCenterCopies(baseC);
        var createdRefs = [];
        cCopies.forEach(function (cp) {
          var dup = state.centers.some(function (ex) { return sameStarburst(ex, cp); });
          if (dup) return;
          var c = { x: cp.x, y: cp.y };
          if (cp.rot) c.rot = cp.rot;
          if (bp !== state.n) c.petals = bp;
          state.centers.push(c);
          createdRefs.push(c);
        });
        if (createdRefs.length) {
          if (state.symmetry) {
            ui.liveOrbit = { kind: 'starburst', primary: createdRefs[0], members: createdRefs };
            ui.addCenterArmed = false;
            ui.addCenterGhost = null;
            ui.addCenterGhostCopies = null;
            el.addCenter.setAttribute('aria-pressed', 'false');
            ui.selectedCenter = state.centers.indexOf(createdRefs[0]);
            ui.selectedInstances = new Set();
            ui.selectedExtra = null;
            ui.selectedRiver = null;
            ui.symSelected = false;
          }
          touchCustom();
          rebuild();
          refreshCentersList();
          updateSelInstUI();
          if (state.symmetry) {
            updateHint(createdRefs.length + (createdRefs.length === 1 ? ' starburst' : ' symmetric starbursts') +
              ' live (' + symLabel() + ') — drag to position · R rotate · F flip · Esc locks in');
          }
          saveSoon();
        }
      }
      else if (ui.drawing) drawingClick(p);
      else if (ui.symArmed) placeSymmetry(w);
      else if (ui.armedTileId) stampInstance(w.x, w.y);
      else if (ui.armedExtra) dropExtra();
    }
  });

  canvas.addEventListener('pointerleave', function () {
    ui.hoverFace = null;
    ui.hoverFaces = null;
    ui.hoverCenter = null;
    ui.hoverCrossing = null;
    ui.ghost = null;
    ui.ghostCopies = null;
    ui.ghostExtra = null;
    ui.ghostExtraCopies = null;
    ui.addCenterGhost = null;
    ui.addCenterGhostCopies = null;
    el.readout.textContent = '—';
    requestDraw();
  });

  canvas.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var p = canvasPos(ev);
    var before = toWorld(p.sx, p.sy);
    var factor = Math.pow(1.0015, -ev.deltaY);
    state.view.scale = Math.min(3000, Math.max(4, state.view.scale * factor));
    var after = toWorld(p.sx, p.sy);
    state.view.cx += before.x - after.x;
    state.view.cy += before.y - after.y;
    requestDraw();
  }, { passive: false });

  function centerAt(sx, sy) {
    var w = canvas.clientWidth, h = canvas.clientHeight;
    for (var i = 0; i < state.centers.length; i++) {
      var s = R.worldToScreen(state.view, w, h, state.centers[i]);
      if (Math.hypot(s.x - sx, s.y - sy) < CENTER_HIT) return i;
    }
    return null;
  }

  // Nearest own-crossing of any starburst within CENTER_HIT px —
  // lets the user grab a starburst by one of its line crossings.
  function crossingAt(sx, sy) {
    var w = canvas.clientWidth, h = canvas.clientHeight;
    var best = null, bestD = CENTER_HIT;
    for (var i = 0; i < state.centers.length; i++) {
      var c = state.centers[i];
      var pts = geo.starburstCrossings(c.x, c.y, c.petals || state.n, c.rot);
      for (var k = 0; k < pts.length; k++) {
        var s = R.worldToScreen(state.view, w, h, pts[k]);
        var d = Math.hypot(s.x - sx, s.y - sy);
        if (d < bestD) { bestD = d; best = { index: i, point: pts[k] }; }
      }
    }
    return best;
  }

  /* ---------------- keyboard -------------------------------- */

  window.addEventListener('keydown', function (ev) {
    var tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (ev.key === ' ') { ui.spaceDown = true; canvas.style.cursor = 'grab'; ev.preventDefault(); }
    else if (ev.key === '1') setMode('design');
    else if (ev.key === '2') setMode('pick');
    else if (ev.key === 'Escape') {
      if (!el.modalBackdrop.hidden) { hideModal(); }
      else if (ui.drawing) {
        ui.drawing = null;
        el.drawTile.setAttribute('aria-pressed', 'false');
        updateHint();
      }
      else if (ui.armedTileId) { ui.armedTileId = null; ui.ghost = null; ui.ghostCopies = null; refreshTileList(); updateHint(); }
      else if (ui.armedExtra) {
        ui.armedExtra = null;
        ui.ghostExtra = null;
        ui.ghostExtraCopies = null;
        setExtraButtonsPressed();
        updateHint();
      }
      else if (ui.addCenterArmed) {
        ui.addCenterArmed = false;
        ui.addCenterGhost = null;
        ui.addCenterGhostCopies = null;
        el.addCenter.setAttribute('aria-pressed', 'false');
        updateHint();
      }
      else if (ui.symArmed) { armSymmetry(); }
      else if (ui.symSelected) { ui.symSelected = false; updateSelInstUI(); }
      else if (ui.liveOrbit) {
        clearLiveOrbit();
        ui.selectedInstances = new Set();
        ui.selectedExtra = null;
        ui.selectedCenter = null;
        updateSelInstUI();
        updateHint('Symmetric copies locked in');
      }
      else if (ui.river && ui.river.pts.length) {
        ui.river = { pts: [], cand: null };
        updateHint();
      }
      else if (ui.riverArmed) { armRiver(); }
      else if (ui.spacingPick) {
        ui.spacingPick = null;
        el.pickSpacing.setAttribute('aria-pressed', 'false');
        updateHint();
      }
      else if (ui.selectedRiver) { ui.selectedRiver = null; updateSelInstUI(); updateHint(); }
      else if (state.selection.size) { state.selection.clear(); updateSelectionUI(); }
      else if (ui.selectedInstances.size || ui.selectedExtra || ui.selectedCenter != null) {
        ui.selectedInstances = new Set();
        ui.selectedExtra = null;
        ui.selectedCenter = null;
        updateSelInstUI();
      }
      requestDraw();
    }
    else if (ev.key === 'Enter') { if (ui.drawing) finishDrawing(); }
    else if ((ev.key === 'z' || ev.key === 'Z') && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      if (ev.shiftKey) redo(); else undo();
    }
    else if ((ev.key === 'y' || ev.key === 'Y') && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      redo();
    }
    else if ((ev.key === 'c' || ev.key === 'C') && (ev.ctrlKey || ev.metaKey)) {
      if (ui.selectedInstances.size) { copySelection(); ev.preventDefault(); }
    }
    else if ((ev.key === 'v' || ev.key === 'V') && (ev.ctrlKey || ev.metaKey)) {
      if (ui.clipboard.length) { pasteClipboard(); ev.preventDefault(); }
    }
    else if (ev.key === 'Delete' || ev.key === 'Backspace') deleteSelected();
    else if (ev.key === 'r' || ev.key === 'R') rotateArmedOrSelected(ev.shiftKey ? -1 : 1);
    else if (ev.key === 'f' || ev.key === 'F') reflectArmedOrSelected();
    else if (ev.key === 'g' || ev.key === 'G') { state.opts.grid = !state.opts.grid; el.optGrid.checked = state.opts.grid; requestDraw(); saveSoon(); }
  });
  window.addEventListener('keyup', function (ev) {
    if (ev.key === ' ') { ui.spaceDown = false; canvas.style.cursor = 'crosshair'; }
  });

  /* ---------------- controls --------------------------------- */

  document.querySelectorAll('.mode').forEach(function (b) {
    b.addEventListener('click', function () { setMode(b.dataset.mode); });
  });

  /* ---------------- modal ------------------------------------ */

  // Minimal in-app dialog. choices: [{label, primary, action}]; Esc or
  // the backdrop closes it without firing anything.
  function showModal(title, body, choices) {
    el.modalTitle.textContent = title;
    el.modalBody.textContent = body;
    el.modalButtons.innerHTML = '';
    choices.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'btn' + (c.primary ? ' primary' : '');
      b.textContent = c.label;
      b.addEventListener('click', function () {
        hideModal();
        c.action();
      });
      el.modalButtons.appendChild(b);
    });
    el.modalBackdrop.hidden = false;
    var first = el.modalButtons.querySelector('.btn.primary') || el.modalButtons.firstChild;
    if (first) first.focus();
  }

  function hideModal() {
    el.modalBackdrop.hidden = true;
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    canvas.focus && canvas.focus();
  }

  el.modalBackdrop.addEventListener('pointerdown', function (ev) {
    if (ev.target === el.modalBackdrop) hideModal();
  });

  /* ---------------- n ----------------------------------------- */

  // Changing n re-angles everything. With content on the sheet, ask:
  // clear it all and start fresh with this n (like restarting on a
  // blank sheet — default arrangement and spacing), or keep the work
  // and just change n.
  function setN(n) {
    n = Math.min(16, Math.max(2, n));
    if (n === state.n || el.modalBackdrop.hidden === false) return;
    var hasContent = state.centers.length || state.extras.length ||
      state.tiles.length || state.instances.length || state.rivers.length;
    if (!hasContent) { applyN(n, false); return; }
    showModal('Change to n = ' + n + '?',
      'The angles become ' + trimDeg(180 / n) + '°. Start fresh with n = ' + n +
      ' — clearing all centres, lines, tiles, the tile library and the composition — ' +
      'or keep the current work and just change n?',
      [
        { label: 'Clear all · start fresh', primary: true, action: function () { applyN(n, true); } },
        { label: 'Keep work · change n', action: function () { applyN(n, false); } }
      ]);
  }

  function applyN(n, clear) {
    state.n = n;
    el.nVal.textContent = n;
    var deg = 180 / n;
    el.nInfo.textContent = 'N-FOLD · ANGLES AT ' + trimDeg(deg) + '° · ' + (2 * n) + ' DIRECTIONS';
    updateRotStepUI();
    updatePetalsUI();
    if (clear) {
      state.centers = [];
      state.extras = [];
      state.tiles = [];
      state.instances = [];
      state.rivers = [];
      state.symmetry = null;
      state.preset = null;
      clearLiveOrbit();
      ui.symSelected = false;
      ui.symArmed = false;
      el.addSymmetry.setAttribute('aria-pressed', 'false');
      ui.selectedInstances = new Set();
      ui.selectedExtra = null;
      ui.selectedCenter = null;
      ui.selectedRiver = null;
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      ui.drawing = null;
      ui.river = null;
      ui.riverArmed = false;
      el.addCenter.setAttribute('aria-pressed', 'false');
      el.drawRiver.setAttribute('aria-pressed', 'false');
      el.drawTile.setAttribute('aria-pressed', 'false');
      setExtraButtonsPressed();
      state.spacing = geo.defaultSpacing(n);
      el.spacing.value = state.spacing;
      el.spacingNum.value = round5(state.spacing);
      applyPreset('rhombus-1', true); // the fresh-sheet default arrangement
      refreshTileList();
      updateSelInstUI();
      updateHint('Fresh sheet at n=' + n + ' — default arrangement, default spacing');
    } else {
      clearLiveOrbit();
      rebuild();
      updateHint('n=' + n + ' — the existing work is kept (tiles made for another n may not mate)');
    }
    refreshPresets();
    refreshCentersList();
    saveSoon();
    requestDraw();
  }
  $('n-down').addEventListener('click', function () { setN(state.n - 1); });
  $('n-up').addEventListener('click', function () { setN(state.n + 1); });

  function setSpacing(a, fromPresetKeep, skipHistory) {
    a = Math.min(20, Math.max(0.1, a));
    state.spacing = a;
    el.spacing.value = a;
    el.spacingNum.value = round5(a);
    if (state.preset && !fromPresetKeep) applyPreset(state.preset, skipHistory);
    else rebuild();
    saveSoon(skipHistory);
  }
  el.spacing.addEventListener('input', function () {
    setSpacing(parseFloat(el.spacing.value), false, true);
  });
  el.spacing.addEventListener('change', function () { commitHistory(); });
  el.spacingNum.addEventListener('change', function () {
    var v = parseFloat(el.spacingNum.value);
    if (isFinite(v)) setSpacing(v);
  });
  $('spacing-reset').addEventListener('click', function () {
    setSpacing(geo.defaultSpacing(state.n));
  });

  function toggleAddCenter() {
    clearLiveOrbit();
    ui.addCenterArmed = !ui.addCenterArmed;
    if (!ui.addCenterArmed) {
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
    }
    el.addCenter.setAttribute('aria-pressed', String(ui.addCenterArmed));
    if (ui.addCenterArmed) {
      if (ui.riverArmed) armRiver();
      ui.spacingPick = null;
      el.pickSpacing.setAttribute('aria-pressed', 'false');
      ui.armedTileId = null;
      ui.ghost = null;
      ui.ghostCopies = null;
      ui.armedExtra = null;
      ui.ghostExtra = null;
      ui.ghostExtraCopies = null;
      ui.symArmed = false;
      ui.drawing = null;
      el.addSymmetry.setAttribute('aria-pressed', 'false');
      setExtraButtonsPressed();
      el.drawTile.setAttribute('aria-pressed', 'false');
      refreshTileList();
    }
    updateSelInstUI();
    updateHint();
    requestDraw();
  }

  el.addCenter.addEventListener('click', toggleAddCenter);

  el.pickSpacing.addEventListener('click', function () {
    clearLiveOrbit();
    ui.spacingPick = ui.spacingPick ? null : { first: null, cursor: null };
    el.pickSpacing.setAttribute('aria-pressed', String(!!ui.spacingPick));
    if (ui.spacingPick) {
      if (ui.riverArmed) armRiver();
      ui.addCenterArmed = false;
      ui.addCenterGhost = null;
      ui.addCenterGhostCopies = null;
      el.addCenter.setAttribute('aria-pressed', 'false');
    }
    updateSelInstUI();
    updateHint();
    requestDraw();
  });

  el.drawRiver.addEventListener('click', armRiver);

  $('clear-centers').addEventListener('click', function () {
    clearLiveOrbit();
    state.centers = [];
    ui.selectedCenter = null;
    touchCustom();
    rebuild();
    refreshCentersList();
    updateSelInstUI();
    saveSoon();
  });

  el.optGrid.addEventListener('change', function () {
    state.opts.grid = el.optGrid.checked; requestDraw(); saveSoon();
  });
  el.optSnap.addEventListener('change', function () {
    state.opts.snap = el.optSnap.checked; saveSoon();
  });
  el.optConstruction.addEventListener('change', function () {
    state.opts.construction = el.optConstruction.checked; requestDraw(); saveSoon();
  });
  el.optMating.addEventListener('change', function () {
    state.opts.mating = el.optMating.checked; saveSoon();
  });

  $('fit-view').addEventListener('click', fitView);

  el.makeTile.addEventListener('click', createTileFromSelection);
  el.clearSel.addEventListener('click', function () {
    state.selection.clear(); updateSelectionUI(); requestDraw();
  });

  el.rotNeg.addEventListener('click', function () { rotateArmedOrSelected(-1); });
  el.rotPos.addEventListener('click', function () { rotateArmedOrSelected(1); });
  el.rotDiv.addEventListener('change', function () {
    var v = parseFloat(String(el.rotDiv.value).replace(',', '.'));
    ui.rotDiv = (isFinite(v) && v > 0) ? v : 1;
    updateRotStepUI();
    updateHint('Rotation step is ' + rotStepLabel() + ' = ' +
      trimDeg(180 / state.n * rotStep()) + '° per press');
  });
  el.petals.addEventListener('change', function () {
    var v = parseInt(el.petals.value, 10);
    if (ui.symSelected && state.symmetry) {
      if (isFinite(v) && v >= 1) {
        state.symmetry.b = Math.min(64, v);
        state.symmetry.rot = normSymRot(state.symmetry.rot || 0);
        saveSoon();
        updateHint('Symmetry is now ' + symLabel());
      }
    } else if (ui.selectedCenter != null && state.centers[ui.selectedCenter]) {
      var c = state.centers[ui.selectedCenter];
      if (isFinite(v) && v >= 2) c.petals = Math.min(64, v);
      else delete c.petals;              // blank: follow the project n
      if (liveOrbitHas('starburst', c)) {
        syncLiveOrbit();
        updateSelInstUI();
      } else {
        touchCustom();
        rebuild();
        refreshCentersList();
      }
      saveSoon();
      var curDirs = c.petals || state.n;
      updateHint(centerTag(state.centers.indexOf(c)) + ' now has ' + curDirs +
        ' directions (' + (2 * curDirs) + ' petals)' + (c.petals ? '' : ' — follows n=' + state.n));
    } else {
      ui.extraPetals = (isFinite(v) && v >= 2) ? Math.min(64, v) : 0;
      updateHint(ui.extraPetals
        ? 'New starburst centres will have ' + ui.extraPetals + ' directions (' + (2 * ui.extraPetals) + ' petals)'
        : 'New starburst centres follow the project n=' + state.n + ' (' + (2 * state.n) + ' petals)');
    }
    if (ui.ghostExtra && ui.ghostExtra.type === 'starburst') {
      ui.ghostExtra.petals = pendingPetals();
      ui.ghostExtraCopies = symmetryExtraCopies(ui.ghostExtra);
    }
    updatePetalsUI();
    requestDraw();
  });
  $('reflect').addEventListener('click', reflectArmedOrSelected);
  $('clear-compose').addEventListener('click', function () {
    clearLiveOrbit();
    state.instances = [];
    state.extras = [];
    state.rivers = [];
    state.symmetry = null;
    ui.symSelected = false;
    ui.selectedInstances = new Set();
    ui.selectedExtra = null;
    ui.selectedRiver = null;
    rebuild();
    updateSelInstUI();
    requestDraw();
    saveSoon();
  });

  el.deleteInstance.addEventListener('click', deleteSelected);
  if (el.mergeTiles) el.mergeTiles.addEventListener('click', function () { createTileFromBoolean('union'); });
  if (el.subtractTiles) el.subtractTiles.addEventListener('click', function () { createTileFromBoolean('subtract'); });

  if (el.addStarburst) el.addStarburst.addEventListener('click', function () { armExtra('starburst'); });
  el.addLine.addEventListener('click', function () { armExtra('line'); });
  el.addSymmetry.addEventListener('click', armSymmetry);
  el.drawTile.addEventListener('click', toggleDrawing);

  /* ---------------- helpers ---------------------------------- */

  function refreshCentersList() {
    el.centersList.innerHTML = '';
    state.centers.forEach(function (c, i) {
      var li = document.createElement('li');
      if (ui.selectedCenter === i) li.classList.add('is-selected');
      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = centerTag(i);
      var coords = document.createElement('span');
      coords.className = 'coords';
      coords.textContent = '(' + fmt(c.x) + ', ' + fmt(c.y) + ')';
      var rotWrap = document.createElement('span');
      rotWrap.className = 'rot-wrap';
      var rot = document.createElement('input');
      rot.className = 'rot';
      rot.type = 'text';
      rot.inputMode = 'decimal';
      rot.autoComplete = 'off';
      rot.spellcheck = false;
      rot.value = rotDegLabel(normCenterRot(c.rot || 0));
      rot.title = 'Rotate this starburst: degrees (22.5 or a fraction like 90/7) ' +
        'or ζ units (0.5ζ, ζ/2) — one ζ step is ' + rotDegLabel(1) + '° at n=' +
        state.n + ' and values wrap · click the centre (or hover it) and press R / ⇧R to step by ' +
        rotStepLabel() + ' · F mirrors it';
      rot.setAttribute('aria-label', 'Rotation of centre ' + tag.textContent);
      rot.addEventListener('change', function () {
        var p = parseRotInput(rot.value);
        if (p) setCenterRot(i, p.zeta ? p.v : p.v / (180 / state.n), !p.zeta);
        else rot.value = rotDegLabel(normCenterRot(c.rot || 0));
      });
      rotWrap.appendChild(rot);
      rotWrap.appendChild(document.createTextNode('°'));
      var del = document.createElement('button');
      del.textContent = '×';
      del.title = 'Remove centre';
      del.setAttribute('aria-label', 'Remove centre ' + tag.textContent);
      del.addEventListener('click', function () {
        clearLiveOrbit();
        state.centers.splice(i, 1);
        if (ui.selectedCenter === i) ui.selectedCenter = null;
        else if (ui.selectedCenter > i) ui.selectedCenter--;
        touchCustom();
        rebuild();
        refreshCentersList();
        updateSelInstUI();
        updateHint();
        saveSoon();
      });
      li.appendChild(tag); li.appendChild(coords);
      li.appendChild(rotWrap); li.appendChild(del);
      // click the row (outside its input/buttons) to select the centre
      li.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('input,button')) return;
        if (liveOrbitHas('starburst', c)) ui.liveOrbit.primary = c;
        else clearLiveOrbit();
        ui.selectedCenter = i;
        ui.selectedInstances = new Set();
        ui.selectedExtra = null;
        ui.symSelected = false;
        ui.selectedRiver = null;
        refreshCentersList();
        updateSelInstUI();
        updateHint();
        requestDraw();
      });
      el.centersList.appendChild(li);
    });
  }

  function updateStats() {
    var faces = state.faces, verts = state.verts;
    if (state.mode === 'pick') {
      var pa = getPickArrangement();
      faces = pa.faces;
      verts = pa.verts;
    }
    el.stats.textContent = faces.length +
      (faces.length === 1 ? ' REGION' : ' REGIONS') +
      ' · ' + verts.length + ' VERTICES';
  }

  function fitView() {
    var bb = null;
    // prefer the full arrangement bounds (includes the starburst arms)
    if (state.clipRect && state.mode === 'pick') {
      var r = state.clipRect;
      bb = { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY };
    }
    var pts = state.centers.slice();
    state.instances.forEach(function (inst) {
      var tile = R.tileById(state, inst.tileId);
      if (!tile) return;
      tile.loops.forEach(function (loop) {
        pts = pts.concat(T.transformLoop(loop, inst, state.n));
      });
    });
    if (pts.length) {
      var pb = geo.polygonBBox(pts);
      bb = bb ? {
        minX: Math.min(bb.minX, pb.minX), minY: Math.min(bb.minY, pb.minY),
        maxX: Math.max(bb.maxX, pb.maxX), maxY: Math.max(bb.maxY, pb.maxY)
      } : pb;
    }
    if (!bb) return;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    var cw = Math.max(bb.maxX - bb.minX, 1), ch = Math.max(bb.maxY - bb.minY, 1);
    state.view.scale = Math.min(w / (cw * 1.15), h / (ch * 1.15));
    state.view.cx = (bb.minX + bb.maxX) / 2;
    state.view.cy = (bb.minY + bb.maxY) / 2;
    requestDraw();
  }

  function fmt(v) { return (v < 0 ? '−' : '') + Math.abs(v).toFixed(3); }
  function round5(v) { return Math.round(v * 100000) / 100000; }
  function trimDeg(d) {
    var s = d.toFixed(2);
    return s.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  }

  /* ---------------- drawing ---------------------------------- */

  function requestDraw() {
    if (ui.needsDraw) return;
    ui.needsDraw = true;
    requestAnimationFrame(function () {
      ui.needsDraw = false;
      R.draw(canvas, state, {
        hoverFace: ui.hoverFace,
        hoverFaces: ui.hoverFaces,
        hoverCenter: ui.hoverCenter,
        dragCenter: ui.dragCenter,
        selectedCenter: ui.selectedCenter,
        selectedInstances: ui.selectedInstances,
        selectedExtra: ui.selectedExtra,
        ghostExtra: ui.ghostExtra,
        ghostExtraCopies: ui.ghostExtraCopies,
        drawing: ui.drawing,
        marquee: ui.marquee,
        river: ui.river,
        selectedRiver: ui.selectedRiver,
        spacingPick: ui.spacingPick,
        centerSnap: ui.centerSnap,
        hoverCrossing: ui.hoverCrossing,
        ghost: ui.ghost,
        ghostCopies: ui.ghostCopies,
        symSelected: ui.symSelected,
        liveOrbit: ui.liveOrbit,
        addCenterGhost: ui.addCenterGhost,
        addCenterGhostCopies: ui.addCenterGhostCopies,
        pick: state.mode === 'pick' ? getPickArrangement() : null
      });
    });
  }

  window.addEventListener('resize', requestDraw);

  /* ---------------- file: save / load / SVG export ----------- */

  var FILE_VERSION = 1;

  function projectData() {
    return {
      app: 'zellij-workshop',
      version: FILE_VERSION,
      n: state.n,
      spacing: state.spacing,
      centers: state.centers,
      preset: state.preset,
      tiles: state.tiles,
      instances: state.instances,
      extras: state.extras,
      rivers: state.rivers,
      symmetry: state.symmetry,
      opts: state.opts
    };
  }

  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function fileStamp() {
    return new Date().toISOString().slice(0, 10);
  }

  function saveProject() {
    var blob = new Blob([JSON.stringify(projectData(), null, 2)],
      { type: 'application/json' });
    downloadBlob(blob, 'zellij-n' + state.n + '-' + fileStamp() + '.json');
    updateHint('Project saved — centres, tile library and composition included');
  }

  function loadProjectData(d) {
    if (!d || d.app !== 'zellij-workshop' ||
        !Array.isArray(d.centers) || !Array.isArray(d.tiles)) {
      updateHint('That is not a Zellij Workshop project file');
      return false;
    }
    state.n = Math.min(16, Math.max(2, d.n || 4));
    state.spacing = d.spacing || geo.defaultSpacing(state.n);
    state.centers = d.centers;
    state.preset = d.preset ? normPreset(d.preset) : null;
    state.tiles = d.tiles;
    state.instances = Array.isArray(d.instances) ? d.instances : [];
    state.extras = Array.isArray(d.extras) ? d.extras : [];
    state.rivers = Array.isArray(d.rivers) ? d.rivers : [];
    convertLegacyExtras();
    invalidatePick();
    state.symmetry = (d.symmetry && isFinite(d.symmetry.x) && isFinite(d.symmetry.y) &&
      (d.symmetry.kind === 'C' || d.symmetry.kind === 'D') &&
      isFinite(d.symmetry.b) && d.symmetry.b >= 1)
      ? { x: d.symmetry.x, y: d.symmetry.y, kind: d.symmetry.kind,
          b: Math.round(d.symmetry.b), rot: d.symmetry.rot || 0 }
      : null;
    ui.symArmed = false;
    ui.symSelected = false;
    el.addSymmetry.setAttribute('aria-pressed', 'false');
    if (d.opts) state.opts = Object.assign(state.opts, d.opts);
    bumpCounters();
    // transient UI back to neutral
    clearLiveOrbit();
    state.selection.clear();
    ui.selectedInstances = new Set();
    ui.selectedExtra = null;
    ui.selectedCenter = null;
    ui.armedTileId = null;
    ui.armedExtra = null;
    ui.ghost = null;
    ui.ghostCopies = null;
    ui.ghostExtra = null;
    ui.ghostExtraCopies = null;
    ui.addCenterArmed = false;
    ui.addCenterGhost = null;
    ui.addCenterGhostCopies = null;
    ui.drawing = null;
    ui.river = null;
    ui.riverArmed = false;
    ui.selectedRiver = null;
    el.addCenter.setAttribute('aria-pressed', 'false');
    setExtraButtonsPressed();
    el.drawRiver.setAttribute('aria-pressed', 'false');
    ui.hoverFace = null;
    ui.hoverFaces = null;
    syncControls();
    rebuild();
    refreshCentersList();
    refreshPresets();
    refreshTileList();
    updateSelInstUI();
    fitView();
    saveSoon();
    return true;
  }

  el.saveProject.addEventListener('click', saveProject);
  el.loadProject.addEventListener('click', function () { el.loadFile.click(); });
  el.loadFile.addEventListener('change', function () {
    var f = el.loadFile.files && el.loadFile.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = JSON.parse(rd.result);
        if (loadProjectData(d)) {
          updateHint('Project loaded — ' + state.tiles.length +
            (state.tiles.length === 1 ? ' tile' : ' tiles') + ' in the library');
        }
      } catch (e) {
        updateHint('Could not read that file');
      }
      el.loadFile.value = '';
    };
    rd.readAsText(f);
  });

  /* -------- import tiles from another project file ------------ */

  var importTileCounter = 1;

  function freshTileId() {
    var id;
    do {
      id = 'tile-' + Date.now().toString(36) + '-i' + (importTileCounter++);
    } while (R.tileById(state, id));
    return id;
  }

  // Accepts a tile object from any project file; returns a clean copy
  // or null if the outline data is unusable.
  function sanitizeTile(raw) {
    if (!raw || !Array.isArray(raw.loops) || !raw.loops.length) return null;
    var loops = [];
    for (var i = 0; i < raw.loops.length; i++) {
      var loop = raw.loops[i];
      if (!Array.isArray(loop) || loop.length < 3) return null;
      var pts = [];
      for (var j = 0; j < loop.length; j++) {
        var p = loop[j];
        if (!p || !isFinite(p.x) || !isFinite(p.y)) return null;
        pts.push({ x: p.x, y: p.y });
      }
      loops.push(pts);
    }
    var centers = [];
    if (Array.isArray(raw.centers)) {
      raw.centers.forEach(function (p) {
        if (p && isFinite(p.x) && isFinite(p.y)) centers.push({ x: p.x, y: p.y });
      });
    }
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : null,
      name: typeof raw.name === 'string' && raw.name ? raw.name : 'Tile',
      vertices: isFinite(raw.vertices) && raw.vertices >= 3 ?
        raw.vertices : loops[0].length,
      loops: loops,
      centers: centers,
      outerCount: Math.min(loops.length, Math.max(1, raw.outerCount || 1)),
      color: typeof raw.color === 'string' ? raw.color : T.GLAZES[0]
    };
  }

  // Same shape = the same tile, whatever the ids or vertex order:
  // exact shape matches are skipped (a rename in either file survives
  // too), an id clash with different geometry gets a fresh id instead,
  // and geometry that comes suspiciously close to an existing tile is
  // added but reported. Composition instances are never touched.
  function mergeTiles(rawTiles) {
    var byId = {};
    state.tiles.forEach(function (t) { byId[t.id] = t; });
    var added = 0, dupes = 0, near = [];
    var closeEps = shapeCloseEps();
    rawTiles.forEach(function (raw) {
      var tile = sanitizeTile(raw);
      if (!tile) return;
      var existing = tile.id && byId[tile.id];
      if (existing &&
          JSON.stringify(existing.loops) === JSON.stringify(tile.loops)) {
        dupes++;
        return;
      }
      var match = T.findShapeMatch(state.tiles, tile.loops, closeEps);
      if (match.exact) { dupes++; return; }
      if (!tile.id || existing) tile.id = freshTileId();
      byId[tile.id] = tile;
      state.tiles.push(tile);
      added++;
      if (match.close) {
        near.push({ name: tile.name, other: match.close.tile.name,
                    dist: match.close.dist });
      }
    });
    return { added: added, dupes: dupes, near: near };
  }

  el.importTiles.addEventListener('click', function () { el.importTilesFile.click(); });
  el.importTilesFile.addEventListener('change', function () {
    var f = el.importTilesFile.files && el.importTilesFile.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = JSON.parse(rd.result);
        var rawTiles = Array.isArray(d) ? d : d && d.tiles;
        if (!Array.isArray(rawTiles)) {
          updateHint('That file has no tile library in it');
        } else {
          var res = mergeTiles(rawTiles);
          if (res.added) {
            refreshTileList();
            saveSoon();
          }
          var msg;
          if (res.added) {
            msg = 'Added ' + res.added +
              (res.added === 1 ? ' tile' : ' tiles');
            if (res.dupes) msg += ' — ' + res.dupes + ' already there';
          } else if (res.dupes) {
            msg = 'Nothing new — all ' + res.dupes +
              (res.dupes === 1 ? ' tile is' : ' tiles are') +
              ' already in the library';
          } else {
            msg = 'No usable tiles found in that file';
          }
          if (res.near && res.near.length) {
            msg += ' · very close to existing: ' +
              res.near.slice(0, 2).map(function (n) {
                return '“' + n.name + '”≈“' + n.other + '” ' + n.dist.toFixed(3);
              }).join(', ') +
              (res.near.length > 2 ? ' +' + (res.near.length - 2) : '');
          }
          if (!Array.isArray(d) && d && d.n && d.n !== state.n) {
            msg += ' · drawn for n=' + d.n + ', angles may not mate here';
          }
          updateHint(msg);
        }
      } catch (e) {
        updateHint('Could not read that file');
      }
      el.importTilesFile.value = '';
    };
    rd.readAsText(f);
  });

  // SVG export: the placed tiles as filled vector paths (world y-up,
  // so the group is flipped). With no composition, exports the
  // arrangement regions as outlines instead.
  function svgPathFromLoop(loop) {
    var d = '';
    loop.forEach(function (p, i) {
      d += (i ? 'L' : 'M') + round5(p.x) + ' ' + round5(p.y);
    });
    return d + 'Z';
  }

  function exportSVG() {
    var paths = [];
    var bb = null;
    function grow(b2) {
      if (!bb) { bb = { minX: b2.minX, minY: b2.minY, maxX: b2.maxX, maxY: b2.maxY }; return; }
      bb.minX = Math.min(bb.minX, b2.minX); bb.maxX = Math.max(bb.maxX, b2.maxX);
      bb.minY = Math.min(bb.minY, b2.minY); bb.maxY = Math.max(bb.maxY, b2.maxY);
    }
    state.instances.forEach(function (inst) {
      var tile = R.tileById(state, inst.tileId);
      if (!tile) return;
      var d = '';
      tile.loops.forEach(function (loop) {
        var wl = T.transformLoop(loop, inst, state.n);
        d += svgPathFromLoop(wl);
        grow(geo.polygonBBox(wl));
      });
      paths.push('    <path d="' + d + '" fill="' + tile.color + '"/>');
    });
    var outlined = false;
    if (!paths.length && state.faces.length) {
      outlined = true;
      state.faces.forEach(function (f) {
        paths.push('    <path d="' + svgPathFromLoop(f.pts) + '" fill="none"/>');
      });
      grow({
        minX: state.clipRect.minX, minY: state.clipRect.minY,
        maxX: state.clipRect.maxX, maxY: state.clipRect.maxY
      });
    }
    if (!paths.length) { updateHint('Nothing to export yet'); return; }
    var pad = 0.25;
    var minX = round5(bb.minX - pad), minY = round5(-bb.maxY - pad);
    var wdt = round5(bb.maxX - bb.minX + 2 * pad);
    var hgt = round5(bb.maxY - bb.minY + 2 * pad);
    var svg = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + minX + ' ' + minY +
      ' ' + wdt + ' ' + hgt + '">\n' +
      '  <g transform="scale(1,-1)" fill-rule="evenodd" stroke="#171717" stroke-width="0.02">\n' +
      paths.join('\n') + '\n  </g>\n</svg>\n';
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }),
      (outlined ? 'zellij-arrangement-n' : 'zellij-composition-n') + state.n +
      '-' + fileStamp() + '.svg');
    updateHint(outlined ? 'Arrangement regions exported as SVG outlines'
                        : 'Composition exported as SVG');
  }

  el.exportSvg.addEventListener('click', exportSVG);

  /* ---------------- undo / redo ------------------------------ */

  var MAX_HISTORY = 80;
  var undoStack = [];
  var redoStack = [];
  var headSnap = null;
  var applyingHistory = false;

  function snapshotJSON() {
    return JSON.stringify({
      n: state.n,
      spacing: state.spacing,
      centers: state.centers,
      preset: state.preset,
      tiles: state.tiles,
      instances: state.instances,
      extras: state.extras,
      rivers: state.rivers,
      symmetry: state.symmetry
    });
  }

  function resetHistory() {
    undoStack = [];
    redoStack = [];
    headSnap = snapshotJSON();
  }

  function commitHistory() {
    if (applyingHistory) return;
    var snap = snapshotJSON();
    if (headSnap === null) { headSnap = snap; return; }
    if (snap === headSnap) return;
    undoStack.push(headSnap);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    headSnap = snap;
    redoStack = [];
  }

  function restoreSnapshot(snap) {
    var d;
    try { d = JSON.parse(snap); } catch (e) { return; }
    applyingHistory = true;
    try {
      clearLiveOrbit();
      state.n = Math.min(16, Math.max(2, d.n || 4));
      state.spacing = (typeof d.spacing === 'number' && isFinite(d.spacing))
        ? d.spacing : geo.defaultSpacing(state.n);
      state.centers = Array.isArray(d.centers) ? d.centers : [];
      state.preset = d.preset || null;
      state.tiles = Array.isArray(d.tiles) ? d.tiles : [];
      state.instances = Array.isArray(d.instances) ? d.instances : [];
      state.extras = Array.isArray(d.extras) ? d.extras : [];
      state.rivers = Array.isArray(d.rivers) ? d.rivers : [];
      state.symmetry = d.symmetry || null;
      bumpCounters();
      // Keep pan/zoom camera intact; clear transient selections and drags
      state.selection.clear();
      ui.selectedInstances = new Set();
      ui.selectedExtra = null;
      ui.selectedCenter = null;
      ui.selectedRiver = null;
      ui.symSelected = false;
      ui.hoverFace = null;
      ui.hoverFaces = null;
      ui.hoverCenter = null;
      ui.hoverCrossing = null;
      ui.dragCenter = null;
      ui.dragInstance = null;
      ui.dragExtra = null;
      ui.dragSym = null;
      ui.centerSnap = null;
      ui.centerSnapTargets = null;
      if (ui.armedTileId && !R.tileById(state, ui.armedTileId)) {
        ui.armedTileId = null;
        ui.ghost = null;
        ui.ghostCopies = null;
      }
      if (ui.ghost) ui.ghostCopies = symmetryCopies(ui.ghost);
      if (ui.ghostExtra) ui.ghostExtraCopies = symmetryExtraCopies(ui.ghostExtra);
      if (ui.addCenterGhost) {
        ui.addCenterGhostCopies = symmetryCenterCopies({
          x: ui.addCenterGhost.x, y: ui.addCenterGhost.y, rot: 0, petals: pendingPetals()
        });
      }
      syncControls();
      rebuild();
      refreshCentersList();
      refreshPresets();
      refreshTileList();
      updateSelInstUI();
      requestDraw();
    } finally {
      applyingHistory = false;
    }
    headSnap = snap;
    saveSoon(true);
  }

  function undo() {
    if (!undoStack.length) { updateHint('Nothing to undo'); return; }
    redoStack.push(headSnap);
    var prev = undoStack.pop();
    restoreSnapshot(prev);
    updateHint('Undo' + (undoStack.length ? ' (' + undoStack.length + ' left)' : ''));
  }

  function redo() {
    if (!redoStack.length) { updateHint('Nothing to redo'); return; }
    undoStack.push(headSnap);
    var next = redoStack.pop();
    restoreSnapshot(next);
    updateHint('Redo' + (redoStack.length ? ' (' + redoStack.length + ' left)' : ''));
  }

  /* ---------------- persistence (this browser only) ---------- */

  var saveTimer = null;
  function saveSoon(skipHistory) {
    if (!skipHistory && ui.dragCenter == null) commitHistory();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 350);
  }
  function save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        n: state.n,
        spacing: state.spacing,
        centers: state.centers,
        preset: state.preset,
        tiles: state.tiles,
        instances: state.instances,
        extras: state.extras,
        rivers: state.rivers,
        symmetry: state.symmetry,
        opts: state.opts
      }));
    } catch (e) { /* storage full or blocked — the app still works */ }
  }
  function load() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      var d = JSON.parse(raw);
      if (!d || !Array.isArray(d.centers)) return false;
      state.n = Math.min(16, Math.max(2, d.n || 4));
      state.spacing = d.spacing || geo.defaultSpacing(state.n);
      state.centers = d.centers;
      state.preset = d.preset ? normPreset(d.preset) : null;
      state.tiles = Array.isArray(d.tiles) ? d.tiles : [];
      state.instances = Array.isArray(d.instances) ? d.instances : [];
      state.extras = Array.isArray(d.extras) ? d.extras : [];
      state.rivers = Array.isArray(d.rivers) ? d.rivers : [];
      state.symmetry = (d.symmetry && isFinite(d.symmetry.x) && isFinite(d.symmetry.y) &&
        (d.symmetry.kind === 'C' || d.symmetry.kind === 'D') &&
        isFinite(d.symmetry.b) && d.symmetry.b >= 1)
        ? { x: d.symmetry.x, y: d.symmetry.y, kind: d.symmetry.kind,
            b: Math.round(d.symmetry.b), rot: d.symmetry.rot || 0 }
        : null;
      if (d.opts) state.opts = Object.assign(state.opts, d.opts);
      convertLegacyExtras();
      invalidatePick();
      bumpCounters();
      return true;
    } catch (e) { return false; }
  }

  /* ---------------- boot -------------------------------------- */

  function syncControls() {
    el.nVal.textContent = state.n;
    var deg = 180 / state.n;
    el.nInfo.textContent = 'N-FOLD · ANGLES AT ' + trimDeg(deg) + '° · ' + (2 * state.n) + ' DIRECTIONS';
    updateRotStepUI();
    updatePetalsUI();
    el.spacing.value = state.spacing;
    el.spacingNum.value = round5(state.spacing);
    el.optGrid.checked = state.opts.grid;
    el.optSnap.checked = state.opts.snap;
    el.optConstruction.checked = state.opts.construction;
    el.optMating.checked = state.opts.mating !== false;
  }

  function boot() {
    var restored = load();
    if (!restored) applyPreset('rhombus-1', true); // the ζ rhombus is the default arrangement
    syncControls();
    rebuild();
    refreshCentersList();
    refreshPresets();
    refreshTileList();
    updateSelInstUI();
    fitView();
    resetHistory();
    updateHint();
  }

  boot();

  // exposed for debugging and scripted tests
  ZW.state = state;
  ZW.ui = ui;
})(window.ZW);
