/* ============================================================
   ZELLIJ WORKSHOP — canvas renderer
   ------------------------------------------------------------
   World coordinates are mathematical: +x right, +y up (so a
   "reflect over the x-axis" really is y -> -y). The view maps
   world -> screen with y flipped.

   view = { scale, cx, cy }   px per unit; world point (cx, cy)
   sits at the centre of the canvas.
   ============================================================ */
window.ZW = window.ZW || {};
(function (ZW) {
  'use strict';

  var INK = 'rgba(23,23,23,0.85)';
  var ACCENT = '#ff670d';

  function createView() {
    return { scale: 60, cx: 1.7, cy: 0 };
  }

  function worldToScreen(view, w, h, p) {
    return {
      x: (p.x - view.cx) * view.scale + w / 2,
      y: h / 2 - (p.y - view.cy) * view.scale
    };
  }

  function screenToWorld(view, w, h, sx, sy) {
    return {
      x: (sx - w / 2) / view.scale + view.cx,
      y: (h / 2 - sy) / view.scale + view.cy
    };
  }

  /* ---------- main draw ------------------------------------ */
  // state: the shared app state; ui: ephemeral hover/ghost info.
  function draw(canvas, state, ui) {
    var ctx = canvas.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var view = state.view;

    if (state.opts.grid) drawGrid(ctx, view, w, h);
    drawClipRect(ctx, state, view, w, h);

    if (state.opts.construction || state.mode === 'pick') {
      drawLines(ctx, state, view, w, h);
    }
    if (state.mode === 'pick') drawInstanceOutlines(ctx, state, view, w, h);
    if (state.mode === 'pick' && ui.pick) drawFaces(ctx, ui.pick.faces, state.selection, ui, view, w, h);
    drawExtras(ctx, state, ui, view, w, h);
    if (state.mode === 'design') drawInstances(ctx, state, ui, view, w, h);
    drawRivers(ctx, state, ui, view, w, h);
    if (state.mode === 'design') drawCenters(ctx, state, ui, view, w, h);
    drawSymmetry(ctx, state, ui, view, w, h);
    drawRiverPreview(ctx, state, ui, view, w, h);
    if (state.mode === 'design') drawSpacingPick(ctx, ui, view, w, h);
    if (ui.ghost) drawGhost(ctx, state, ui, view, w, h);
    if (ui.drawing) drawDrawing(ctx, ui, view, w, h);
    if (ui.marquee) drawMarquee(ctx, ui);
  }

  /* ---------- pieces ---------------------------------------- */

  function drawGrid(ctx, view, w, h) {
    var step = view.scale;                 // 1 world unit
    if (step < 14) step *= 2;              // keep the grid readable
    if (step < 14) step *= 2.5;
    ctx.lineWidth = 1;
    ctx.strokeStyle = getCss('--grid-line');
    ctx.beginPath();
    var x0 = w / 2 - view.cx * view.scale;
    for (var x = x0 % step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    var y0 = h / 2 + view.cy * view.scale;
    for (var y = y0 % step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    // axes
    ctx.strokeStyle = getCss('--axis-line');
    ctx.beginPath();
    if (x0 >= 0 && x0 <= w) { ctx.moveTo(x0, 0); ctx.lineTo(x0, h); }
    if (y0 >= 0 && y0 <= h) { ctx.moveTo(0, y0); ctx.lineTo(w, y0); }
    ctx.stroke();
  }

  function drawClipRect(ctx, state, view, w, h) {
    if (!state.clipRect || state.mode !== 'pick') return;
    var r = state.clipRect;
    var a = worldToScreen(view, w, h, { x: r.minX, y: r.maxY });
    var b = worldToScreen(view, w, h, { x: r.maxX, y: r.minY });
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(23,23,23,0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.restore();
  }

  function drawLines(ctx, state, view, w, h) {
    if (!state.edges || !state.verts) return;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 0; i < state.edges.length; i++) {
      var e = state.edges[i];
      var a = worldToScreen(view, w, h, state.verts[e.a]);
      var b = worldToScreen(view, w, h, state.verts[e.b]);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  function drawFaces(ctx, faces, selection, ui, view, w, h) {
    // hover fill (includes symmetric copies when symmetry is active)
    var hovers = (ui.hoverFaces && ui.hoverFaces.length)
      ? ui.hoverFaces
      : (ui.hoverFace != null ? [ui.hoverFace] : []);
    for (var hi = 0; hi < hovers.length; hi++) {
      var hf = faces[hovers[hi]];
      if (hf) fillPoly(ctx, hf.pts, view, w, h, 'rgba(255,103,13,0.16)');
    }
    // selected fills + outlines
    selection.forEach(function (fi) {
      var f = faces[fi];
      if (!f) return;
      fillPoly(ctx, f.pts, view, w, h, 'rgba(255,103,13,0.34)');
      strokePoly(ctx, f.pts, view, w, h, ACCENT, 1.5);
    });
  }

  function drawCenters(ctx, state, ui, view, w, h) {
    ctx.font = '500 10px "JetBrains Mono", Menlo, monospace';
    ctx.textBaseline = 'bottom';
    for (var i = 0; i < state.centers.length; i++) {
      var c = state.centers[i];
      var s = worldToScreen(view, w, h, c);
      var sel = ui.selectedCenter === i;
      var partner = !sel && ui.liveOrbit && ui.liveOrbit.kind === 'starburst' &&
        ui.liveOrbit.members.indexOf(c) !== -1;
      var hot = sel || partner || ui.hoverCenter === i || ui.dragCenter === i;
      if (sel) {
        // selection halo, same white-then-accent idiom as the tiles
        ctx.beginPath();
        ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
        ctx.strokeStyle = '#fcfcfc';
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (partner) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(s.x, s.y, hot ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = hot ? ACCENT : 'rgba(255,103,13,0.85)';
      ctx.fill();
      ctx.fillStyle = 'rgba(23,23,23,0.6)';
      ctx.fillText('SB-' + pad2(i + 1), s.x + 8, s.y - 6);
    }
    // mark an own-crossing that can grab this starburst
    if (ui.hoverCrossing) {
      var sh = worldToScreen(view, w, h, ui.hoverCrossing);
      ctx.beginPath();
      ctx.arc(sh.x, sh.y, 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // ring the crossing the dragged centre is snapped to
    if (ui.centerSnap) {
      var s2 = worldToScreen(view, w, h, ui.centerSnap);
      ctx.beginPath();
      ctx.arc(s2.x, s2.y, 9, 0, Math.PI * 2);
      ctx.strokeStyle = '#fcfcfc';
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s2.x, s2.y, 9, 0, Math.PI * 2);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // armed add-centre tool: preview dot at the snapped drop position
    // (and every symmetric copy when a symmetry centre is active)
    if (ui.addCenterGhost) {
      var cCopies = (ui.addCenterGhostCopies && ui.addCenterGhostCopies.length)
        ? ui.addCenterGhostCopies : [ui.addCenterGhost];
      cCopies.forEach(function (cp, ci) {
        var sg = worldToScreen(view, w, h, cp);
        ctx.save();
        if (ci > 0) ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.arc(sg.x, sg.y, 5, 0, Math.PI * 2);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sg.x, sg.y, 1.75, 0, Math.PI * 2);
        ctx.fillStyle = ACCENT;
        ctx.fill();
        ctx.restore();
      });
    }
  }

  function drawInstances(ctx, state, ui, view, w, h) {
    for (var i = 0; i < state.instances.length; i++) {
      var inst = state.instances[i];
      var tile = tileById(state, inst.tileId);
      if (!tile) continue;
      var loops = tile.loops.map(function (loop) {
        return ZW.tiles.transformLoop(loop, inst, state.n);
      });
      var selected = ui.selectedInstances && ui.selectedInstances.has(inst.id);
      var partner = !selected && ui.liveOrbit && ui.liveOrbit.kind === 'tile' &&
        ui.liveOrbit.members.indexOf(inst.id) !== -1;
      ctx.beginPath();
      loops.forEach(function (loop) { tracePoly(ctx, loop, view, w, h); });
      ctx.fillStyle = tile.color;
      ctx.globalAlpha = (selected || partner) ? 1 : 0.92;
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
      if (selected) {
        // crisp halo so the selection reads on any glaze colour
        ctx.strokeStyle = '#fcfcfc';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 2.25;
        ctx.stroke();
      } else if (partner) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.75;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }
  }

  function drawInstanceOutlines(ctx, state, view, w, h) {
    if (!state.instances || !state.instances.length) return;
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (var i = 0; i < state.instances.length; i++) {
      var inst = state.instances[i];
      var tile = tileById(state, inst.tileId);
      if (!tile) continue;
      for (var li = 0; li < tile.loops.length; li++) {
        tracePoly(ctx, ZW.tiles.transformLoop(tile.loops[li], inst, state.n), view, w, h);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- compose extras (starburst / line) ------------- */

  // Clip the infinite line p·n = c to the canvas; returns screen endpoints.
  function clipLine(view, w, h, nx, ny, c) {
    var tl = screenToWorld(view, w, h, 0, 0);
    var br = screenToWorld(view, w, h, w, h);
    var minX = Math.min(tl.x, br.x), maxX = Math.max(tl.x, br.x);
    var minY = Math.min(tl.y, br.y), maxY = Math.max(tl.y, br.y);
    var ox = nx * c, oy = ny * c, dx = -ny, dy = nx;
    var t0 = -Infinity, t1 = Infinity, ta, tb;
    if (Math.abs(dx) < 1e-12) { if (ox < minX || ox > maxX) return null; }
    else { ta = (minX - ox) / dx; tb = (maxX - ox) / dx; t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb)); }
    if (Math.abs(dy) < 1e-12) { if (oy < minY || oy > maxY) return null; }
    else { ta = (minY - oy) / dy; tb = (maxY - oy) / dy; t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb)); }
    if (t0 >= t1) return null;
    return [worldToScreen(view, w, h, { x: ox + t0 * dx, y: oy + t0 * dy }),
            worldToScreen(view, w, h, { x: ox + t1 * dx, y: oy + t1 * dy })];
  }

  function drawExtra(ctx, state, ex, view, w, h, selected, ghost, partner) {
    ctx.save();
    if (ghost) ctx.globalAlpha = 0.55;
    ctx.strokeStyle = (selected || partner) ? ACCENT : 'rgba(23,23,23,0.45)';
    ctx.lineWidth = selected ? 1.5 : 1;
    var s = worldToScreen(view, w, h, ex);
    if (ex.type === 'starburst') {
      var lines = ZW.geo.starburstLines(ex.x, ex.y, ex.petals || state.n, ex.rot);
      ctx.beginPath();
      lines.forEach(function (L) {
        var seg = clipLine(view, w, h, L.nx, L.ny, L.c);
        if (seg) { ctx.moveTo(seg[0].x, seg[0].y); ctx.lineTo(seg[1].x, seg[1].y); }
      });
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s.x, s.y, selected ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = selected ? ACCENT : 'rgba(23,23,23,0.55)';
      ctx.fill();
    } else {
      // a committed line extra is part of the arrangement (its edges are
      // drawn with the skeleton) — draw only its anchor handle here; the
      // ghost of an armed line (or selected/live-orbit line) also highlights the line
      if (ghost || selected || partner || !state.clipRect) {
        var ang = ex.rot * Math.PI / state.n;      // line direction, ζ steps
        var seg = clipLine(view, w, h, -Math.sin(ang), Math.cos(ang),
          ex.x * -Math.sin(ang) + ex.y * Math.cos(ang));
        if (seg) {
          if (partner && !selected) ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(seg[0].x, seg[0].y);
          ctx.lineTo(seg[1].x, seg[1].y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.fillStyle = (selected || partner) ? ACCENT : 'rgba(23,23,23,0.55)';
      ctx.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
    }
    ctx.restore();
  }

  function drawExtras(ctx, state, ui, view, w, h) {
    if (!state.extras) return;
    state.extras.forEach(function (ex) {
      var sel = ui.selectedExtra === ex.id;
      var partner = !sel && ui.liveOrbit && ui.liveOrbit.kind === 'line' &&
        ui.liveOrbit.members.indexOf(ex.id) !== -1;
      drawExtra(ctx, state, ex, view, w, h, sel, false, partner);
    });
    if (ui.ghostExtra) {
      var exCopies = (ui.ghostExtraCopies && ui.ghostExtraCopies.length)
        ? ui.ghostExtraCopies : [ui.ghostExtra];
      exCopies.forEach(function (g) {
        drawExtra(ctx, state, g, view, w, h, false, true, false);
      });
    }
  }

  /* ---------- symmetry centre (C_b / D_b) -------------------- */

  // Clip the ray starting at (ox, oy) in unit direction (dx, dy) to the canvas.
  function clipRay(view, w, h, ox, oy, dx, dy) {
    var tl = screenToWorld(view, w, h, 0, 0);
    var br = screenToWorld(view, w, h, w, h);
    var minX = Math.min(tl.x, br.x), maxX = Math.max(tl.x, br.x);
    var minY = Math.min(tl.y, br.y), maxY = Math.max(tl.y, br.y);
    var t0 = 0, t1 = Infinity, ta, tb;
    if (Math.abs(dx) < 1e-12) { if (ox < minX || ox > maxX) return null; }
    else { ta = (minX - ox) / dx; tb = (maxX - ox) / dx; t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb)); }
    if (Math.abs(dy) < 1e-12) { if (oy < minY || oy > maxY) return null; }
    else { ta = (minY - oy) / dy; tb = (maxY - oy) / dy; t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb)); }
    if (t0 >= t1) return null;
    return [worldToScreen(view, w, h, { x: ox + t0 * dx, y: oy + t0 * dy }),
            worldToScreen(view, w, h, { x: ox + t1 * dx, y: oy + t1 * dy })];
  }

  function drawSymmetry(ctx, state, ui, view, w, h) {
    var s = state.symmetry;
    if (!s) return;
    var inPick = state.mode === 'pick';
    var selected = !inPick && !!ui.symSelected;
    var col = selected ? ACCENT : 'rgba(15,111,106,0.9)';
    var ctr = worldToScreen(view, w, h, s);
    ctx.save();
    if (inPick) ctx.globalAlpha = 0.7;
    // solid teal mirror lines when reflections are active (D_b);
    // dotted teal sector rays when rotational-only (C_b)
    ctx.save();
    if (s.kind === 'D') {
      ctx.strokeStyle = selected ? 'rgba(15,111,106,0.75)' : 'rgba(15,111,106,0.55)';
      ctx.lineWidth = selected ? 1.5 : 1.25;
      ctx.setLineDash([]);
      ctx.beginPath();
      for (var k = 0; k < s.b; k++) {
        var ang = ((s.rot || 0) + k * state.n / s.b) * Math.PI / state.n;
        var nx = -Math.sin(ang), ny = Math.cos(ang);
        var seg = clipLine(view, w, h, nx, ny, s.x * nx + s.y * ny);
        if (seg) { ctx.moveTo(seg[0].x, seg[0].y); ctx.lineTo(seg[1].x, seg[1].y); }
      }
      ctx.stroke();
    } else {
      ctx.strokeStyle = selected ? 'rgba(15,111,106,0.8)' : 'rgba(15,111,106,0.6)';
      ctx.lineWidth = selected ? 1.75 : 1.5;
      ctx.lineCap = 'round';
      ctx.setLineDash([1.5, 5.5]);
      ctx.beginPath();
      for (var k2 = 0; k2 < s.b; k2++) {
        var ang2 = ((s.rot || 0) + k2 * 2 * state.n / s.b) * Math.PI / state.n;
        var ray = clipRay(view, w, h, s.x, s.y, Math.cos(ang2), Math.sin(ang2));
        if (ray) { ctx.moveTo(ray[0].x, ray[0].y); ctx.lineTo(ray[1].x, ray[1].y); }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(ctr.x, ctr.y, selected ? 7 : 5.5, 0, Math.PI * 2);
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ctr.x, ctr.y, 2, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.font = '500 10px "JetBrains Mono", Menlo, monospace';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = col;
    ctx.fillText(s.kind + '_' + s.b, ctr.x + 9, ctr.y - 7);
    ctx.restore();
  }

  /* ---------- rivers ---------------------------------------- */

  function traceRiver(ctx, pts, view, w, h, close, toPt) {
    ctx.beginPath();
    pts.forEach(function (p, i) {
      var s = worldToScreen(view, w, h, p);
      if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y);
    });
    if (toPt) {
      var s = worldToScreen(view, w, h, toPt);
      ctx.lineTo(s.x, s.y);
    }
    if (close) ctx.closePath();
  }

  // A river loop drawn with a stroke exactly 1 world unit wide IS the
  // band; its edges coincide with the vertex starbursts' lines.
  function drawRivers(ctx, state, ui, view, w, h) {
    if (!state.rivers) return;
    state.rivers.forEach(function (rv) {
      var sel = ui.selectedRiver === rv.id;
      ctx.lineJoin = 'round';
      traceRiver(ctx, rv.pts, view, w, h, true, null);
      ctx.strokeStyle = sel ? 'rgba(255,103,13,0.30)' : 'rgba(255,103,13,0.12)';
      ctx.lineWidth = view.scale;
      ctx.stroke();
      traceRiver(ctx, rv.pts, view, w, h, true, null);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = sel ? ACCENT : 'rgba(255,103,13,0.4)';
      ctx.lineWidth = sel ? 1.5 : 0.75;
      ctx.stroke();
      ctx.setLineDash([]);
    });
  }

  function drawRiverPreview(ctx, state, ui, view, w, h) {
    var rv = ui.river;
    if (!rv || !rv.pts.length) return;
    var cand = rv.cand;
    // midway result: the starbursts each committed vertex will place,
    // drawn as faint construction lines so the loop's effect is visible
    // before it is closed
    ctx.strokeStyle = 'rgba(23,23,23,0.18)';
    ctx.lineWidth = 1;
    rv.pts.forEach(function (p) {
      var lines = ZW.geo.starburstLines(p.x, p.y, state.n);
      ctx.beginPath();
      lines.forEach(function (L) {
        var seg = clipLine(view, w, h, L.nx, L.ny, L.c);
        if (seg) { ctx.moveTo(seg[0].x, seg[0].y); ctx.lineTo(seg[1].x, seg[1].y); }
      });
      ctx.stroke();
    });
    ctx.lineJoin = 'round';
    traceRiver(ctx, rv.pts, view, w, h, false, cand);
    ctx.strokeStyle = 'rgba(255,103,13,0.15)';
    ctx.lineWidth = view.scale;
    ctx.stroke();
    traceRiver(ctx, rv.pts, view, w, h, false, cand);
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
    rv.pts.forEach(function (p, i) {
      var s = worldToScreen(view, w, h, p);
      ctx.beginPath();
      ctx.arc(s.x, s.y, i === 0 ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? ACCENT : INK;
      ctx.fill();
    });
    if (cand) {
      var s = worldToScreen(view, w, h, cand);
      ctx.beginPath();
      ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = cand.closing ? ACCENT : 'rgba(23,23,23,0.6)';
      ctx.fill();
      if (cand.closing) {
        var s0 = worldToScreen(view, w, h, rv.pts[0]);
        ctx.beginPath();
        ctx.arc(s0.x, s0.y, 8, 0, Math.PI * 2);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (cand.label) {
        ctx.font = '500 11px "JetBrains Mono", Menlo, monospace';
        ctx.fillStyle = INK;
        ctx.fillText(cand.label, s.x + 10, s.y - 8);
      }
    }
  }

  // Two-centre spacing measure: dashed line from the first centre to the
  // cursor (snapped centre or raw point), with the distance that would
  // become a.
  function drawSpacingPick(ctx, ui, view, w, h) {
    var sp = ui.spacingPick;
    if (!sp || !sp.first) return;
    var a = worldToScreen(view, w, h, sp.first);
    var b = sp.cursor ? worldToScreen(view, w, h, sp.cursor) : a;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
    [a, b].forEach(function (s, i) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, i === 0 ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? ACCENT : 'rgba(23,23,23,0.6)';
      ctx.fill();
    });
    if (sp.cursor) {
      var d = Math.hypot(sp.cursor.x - sp.first.x, sp.cursor.y - sp.first.y);
      ctx.font = '500 11px "JetBrains Mono", Menlo, monospace';
      ctx.fillStyle = INK;
      ctx.fillText('a = ' + (Math.round(d * 100000) / 100000), b.x + 10, b.y - 8);
    }
  }

  /* ---------- marquee + tile drawing preview ----------------- */

  function drawMarquee(ctx, ui) {
    var m = ui.marquee;
    var x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1);
    var wdt = Math.abs(m.x1 - m.x0), hgt = Math.abs(m.y1 - m.y0);
    ctx.fillStyle = 'rgba(255,103,13,0.08)';
    ctx.fillRect(x, y, wdt, hgt);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, wdt, hgt);
    ctx.setLineDash([]);
  }

  function drawDrawing(ctx, ui, view, w, h) {
    var pts = ui.drawing.pts;
    var cur = ui.drawing.cursor;
    ctx.beginPath();
    pts.forEach(function (p, i) {
      var s = worldToScreen(view, w, h, p);
      if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y);
    });
    if (cur && pts.length) {
      var sc = worldToScreen(view, w, h, cur);
      ctx.lineTo(sc.x, sc.y);
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (pts.length > 1 && cur) {
      var a = worldToScreen(view, w, h, cur);
      var b = worldToScreen(view, w, h, pts[0]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    pts.forEach(function (p, i) {
      var s = worldToScreen(view, w, h, p);
      ctx.beginPath();
      ctx.arc(s.x, s.y, i === 0 ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? ACCENT : INK;
      ctx.fill();
    });
  }

  function drawGhost(ctx, state, ui, view, w, h) {
    var tile = tileById(state, ui.ghost.tileId);
    if (!tile) return;
    // with a symmetry centre active, preview every copy the stamp makes
    var copies = (ui.ghostCopies && ui.ghostCopies.length) ? ui.ghostCopies : [ui.ghost];
    copies.forEach(function (cp, ci) {
      var inst = { x: cp.x, y: cp.y, rot: cp.rot, reflect: cp.reflect };
      var loops = tile.loops.map(function (loop) {
        return ZW.tiles.transformLoop(loop, inst, state.n);
      });
      ctx.beginPath();
      loops.forEach(function (loop) { tracePoly(ctx, loop, view, w, h); });
      ctx.globalAlpha = ui.ghost.mateEdge && ci === 0 ? 0.7 : 0.45;
      ctx.fillStyle = tile.color;
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
      ctx.setLineDash(ui.ghost.mateEdge && ci === 0 ? [] : [5, 4]);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    });
    // highlight the shared edge when the ghost is mated to it:
    // ink core over a white halo, readable on any glaze colour
    if (ui.ghost.mateEdge) {
      var m = ui.ghost.mateEdge;
      var a = worldToScreen(view, w, h, m.a);
      var b = worldToScreen(view, w, h, m.b);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = '#fcfcfc';
      ctx.lineWidth = 5.5;
      ctx.stroke();
      ctx.strokeStyle = '#171717';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  /* ---------- helpers --------------------------------------- */

  function tileById(state, id) {
    for (var i = 0; i < state.tiles.length; i++) {
      if (state.tiles[i].id === id) return state.tiles[i];
    }
    return null;
  }

  function tracePoly(ctx, pts, view, w, h) {
    for (var i = 0; i < pts.length; i++) {
      var s = worldToScreen(view, w, h, pts[i]);
      if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
    }
    ctx.closePath();
  }

  function fillPoly(ctx, pts, view, w, h, style) {
    ctx.beginPath();
    tracePoly(ctx, pts, view, w, h);
    ctx.fillStyle = style;
    ctx.fill();
  }

  function strokePoly(ctx, pts, view, w, h, style, width) {
    ctx.beginPath();
    tracePoly(ctx, pts, view, w, h);
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function getCss(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function pad2(k) { return (k < 10 ? '0' : '') + k; }

  ZW.render = {
    createView: createView,
    worldToScreen: worldToScreen,
    screenToWorld: screenToWorld,
    draw: draw,
    tileById: tileById
  };
})(window.ZW);
