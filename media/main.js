// @ts-check
(function () {
  const vscode = acquireVsCodeApi();
  const SVGNS = 'http://www.w3.org/2000/svg';

  const HEADER_H = 28;
  const ROW_H = 22;
  const PAD_X = 10;
  const GUTTER = 30; // left column for PK/FK tag
  const COL_GAP = 80;
  const ROW_GAP = 44;
  const MIN_W = 170;
  const MAX_W = 360;

  // Crow's foot marker geometry
  const FOOT = 13;
  const SPREAD = 6;
  const BAR_GAP = 9;
  const BAR_HALF = 7;

  // Header color is derived from the table-name prefix (segment before the
  // first '_'), so tables in the same group share a color. A curated palette
  // is indexed by a stable hash of the prefix — works for any schema, no
  // project-specific names hardcoded.
  const GROUP_PALETTE = [
    '#4ea1ff', // blue
    '#3fb950', // green
    '#bc7cf0', // purple
    '#ff9d4e', // orange
    '#e3c04e', // yellow
    '#ff6b6b', // red
    '#2ec9c9', // teal
    '#f06caa', // pink
    '#9d8cff', // indigo
    '#7ec96f', // lime
  ];
  const DEFAULT_COLOR = '#8aa0b6';
  const colorCache = new Map();

  const svg = /** @type {SVGSVGElement} */ (document.getElementById('canvas'));
  const titleEl = document.getElementById('title');
  const statsEl = document.getElementById('stats');
  const tooltip = document.getElementById('tooltip');

  // text measurement
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const measure = (text, size, bold) => {
    mctx.font = `${bold ? '700 ' : ''}${size}px ${fontFamily}`;
    return mctx.measureText(text || '').width;
  };

  /** @type {{tables:any[], refs:any[]}} */
  let schema = { tables: [], refs: [] };
  /** @type {Map<string, {x:number,y:number,w:number,h:number}>} */
  let layout = new Map();
  let view = { k: 1, panX: 0, panY: 0 };

  let viewport, edgeLayer, boxLayer;
  let currentTitle = '';
  let strings = { stats: '{0} tables · {1} relations', matches: '{0} / {1} matched' };
  let focusedTable = null; // string | null — click a table to show only its neighbors
  let searchTerm = '';

  const isFiltered = () => !!focusedTable || searchTerm.trim().length > 0;

  // lookups rebuilt on each render
  const tableByName = new Map();
  const boxEls = new Map(); // name -> <g>
  let edgeEls = []; // [{g, fromTable, toTable}]
  const graph = new Map(); // name -> {tables:Set, edges:Set<number>}

  function el(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function tableColor(name) {
    const prefix = name.split('_')[0];
    // A name with no prefix segment falls back to the neutral default.
    if (!prefix || prefix === name) return DEFAULT_COLOR;
    let color = colorCache.get(prefix);
    if (color) return color;
    // FNV-1a hash → stable palette index, so a prefix always maps to one color.
    let h = 0x811c9dc5;
    for (let i = 0; i < prefix.length; i++) {
      h ^= prefix.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    color = GROUP_PALETTE[(h >>> 0) % GROUP_PALETTE.length];
    colorCache.set(prefix, color);
    return color;
  }

  function buildLayers() {
    svg.innerHTML = '';
    viewport = el('g', {}, svg);
    edgeLayer = el('g', { class: 'edge-layer' }, viewport);
    boxLayer = el('g', { class: 'box-layer' }, viewport);
  }

  function applyTransform() {
    viewport.setAttribute('transform', `translate(${view.panX},${view.panY}) scale(${view.k})`);
  }

  // ---- sizing & layout ----------------------------------------------------

  function sizeTable(t) {
    let maxRow = 0;
    for (const c of t.columns) {
      const nameW = measure(c.name, 12, c.pk);
      const typeW = measure(c.type, 11, false);
      maxRow = Math.max(maxRow, GUTTER + nameW + 16 + typeW);
    }
    const titleW = measure(t.name, 13, true) + 28;
    let w = Math.max(titleW, maxRow) + PAD_X * 2;
    w = Math.max(MIN_W, Math.min(MAX_W, Math.round(w)));
    const h = HEADER_H + t.columns.length * ROW_H;
    return { w, h };
  }

  // Layered (Sugiyama-lite) layout: assign each table to a column by FK depth
  // — referenced (parent) tables sit left of the tables that reference them —
  // then order rows within each column by the barycenter of their neighbors to
  // pull connected tables level with each other and cut edge crossings.
  function autoLayout() {
    layout = new Map();
    const n = schema.tables.length;
    if (!n) return;
    const sizes = schema.tables.map(sizeTable);
    const names = schema.tables.map((t) => t.name);
    const idx = new Map(names.map((nm, i) => [nm, i]));

    // directed: child -> referenced parents; undirected neighbors for ordering
    const parents = names.map(() => /** @type {number[]} */ ([]));
    const neighbors = names.map(() => /** @type {Set<number>} */ (new Set()));
    for (const ref of schema.refs) {
      const c = idx.get(ref.fromTable);
      const p = idx.get(ref.toTable);
      if (c == null || p == null || c === p) continue;
      parents[c].push(p);
      neighbors[c].add(p);
      neighbors[p].add(c);
    }

    // column = longest dependency chain to a referenced table (cycle-safe)
    const col = new Array(n).fill(-1);
    const state = new Array(n).fill(0); // 0=unseen 1=on-stack 2=done
    const depth = (i) => {
      if (state[i] === 2) return col[i];
      if (state[i] === 1) return 0; // back-edge in an FK cycle — stop recursing
      state[i] = 1;
      let d = 0;
      for (const p of parents[i]) d = Math.max(d, depth(p) + 1);
      col[i] = d;
      state[i] = 2;
      return d;
    };
    for (let i = 0; i < n; i++) depth(i);

    // bucket tables into columns, seeded in declaration order
    const colCount = Math.max(...col) + 1;
    const cols = Array.from({ length: colCount }, () => /** @type {number[]} */ ([]));
    for (let i = 0; i < n; i++) cols[col[i]].push(i);

    // barycenter sweeps: reorder each column by the mean row of its neighbors
    const pos = new Array(n).fill(0);
    const reindex = () => cols.forEach((c) => c.forEach((i, r) => (pos[i] = r)));
    reindex();
    for (let sweep = 0; sweep < 6; sweep++) {
      for (const c of cols) {
        c.sort((a, b) => {
          const ba = bary(a), bb = bary(b);
          return (ba === bb ? pos[a] - pos[b] : ba - bb);
        });
      }
      reindex();
    }
    function bary(i) {
      let sum = 0, cnt = 0;
      neighbors[i].forEach((j) => { sum += pos[j]; cnt++; });
      return cnt ? sum / cnt : pos[i];
    }

    // x per column (own max width), y stacked per column then vertically centered
    const colW = cols.map((c) => Math.max(0, ...c.map((i) => sizes[i].w)));
    const colX = new Array(colCount).fill(0);
    for (let c = 1; c < colCount; c++) colX[c] = colX[c - 1] + colW[c - 1] + COL_GAP;
    const colH = cols.map((c) => c.reduce((s, i) => s + sizes[i].h + ROW_GAP, -ROW_GAP));
    const maxH = Math.max(0, ...colH);

    cols.forEach((c, ci) => {
      let y = (maxH - colH[ci]) / 2;
      for (const i of c) {
        layout.set(names[i], { x: colX[ci], y, w: sizes[i].w, h: sizes[i].h });
        y += sizes[i].h + ROW_GAP;
      }
    });
  }

  // ---- cardinality (industry-standard crow's foot) ------------------------

  // child end (FK side): "many" unless the FK columns are exactly the child PK
  // (then 1:1). optional (zero) when any FK column is nullable.
  // parent end (referenced PK side): always mandatory "one".
  function cardinality(ref) {
    const child = tableByName.get(ref.fromTable);
    let childMany = true;
    let childOptional = false;
    if (child) {
      const pk = child.columns.filter((c) => c.pk).map((c) => c.name);
      const isPk =
        pk.length > 0 &&
        pk.length === ref.fromCols.length &&
        ref.fromCols.every((c) => pk.includes(c));
      childMany = !isPk;
      childOptional = ref.fromCols.some((n) => {
        const c = child.columns.find((x) => x.name === n);
        return c && c.nullable;
      });
    }
    return { childMany, childOptional };
  }

  // ---- rendering: tables --------------------------------------------------

  function rowY(box, colIndex) {
    return box.y + HEADER_H + (colIndex + 0.5) * ROW_H;
  }
  function colIndexOf(t, colName) {
    return t.columns.findIndex((c) => c.name === colName);
  }

  function renderTable(t) {
    const box = layout.get(t.name);
    const color = tableColor(t.name);
    const g = el('g', { class: 'table-box', transform: `translate(${box.x},${box.y})` }, boxLayer);
    g.dataset.table = t.name;
    boxEls.set(t.name, g);

    el('rect', { class: 'table-bg', x: 0, y: 0, width: box.w, height: box.h, rx: 6 }, g);
    // tinted header + full-color top accent
    el('path', {
      class: 'table-header-bg',
      d: `M0 6 a6 6 0 0 1 6 -6 H${box.w - 6} a6 6 0 0 1 6 6 V${HEADER_H} H0 Z`,
      fill: color,
      'fill-opacity': '0.16',
    }, g);
    el('path', {
      class: 'table-accent',
      d: `M0 6 a6 6 0 0 1 6 -6 H${box.w - 6} a6 6 0 0 1 6 6 V4 H0 Z`,
      fill: color,
    }, g);

    const title = el('text', {
      class: 'table-title',
      x: PAD_X,
      y: HEADER_H / 2 + 1,
      'dominant-baseline': 'central',
    }, g);
    title.textContent = t.name;

    if (t.comment) {
      title.style.cursor = 'help';
      title.addEventListener('pointerenter', (e) => showTip(e, `${t.name}\n\n${t.comment}`));
      title.addEventListener('pointermove', moveTip);
      title.addEventListener('pointerleave', hideTip);
    }

    t.columns.forEach((c, i) => {
      const y = HEADER_H + i * ROW_H;
      if (i > 0) el('line', { class: 'row-sep', x1: 0, y1: y, x2: box.w, y2: y }, g);

      const row = el('g', { class: 'col-row' }, g);
      row.dataset.col = c.name.toLowerCase();
      el('rect', { class: 'row-hit', x: 1, y: y, width: box.w - 2, height: ROW_H }, row);

      const tag = c.pk ? 'PK' : c.fk ? 'FK' : '';
      if (tag) {
        const tg = el('text', {
          class: 'col-key',
          x: PAD_X,
          y: y + ROW_H / 2,
          'dominant-baseline': 'central',
          fill: c.pk ? 'var(--vscode-charts-yellow, #e2c08d)' : 'var(--vscode-charts-blue, #4ea1ff)',
        }, row);
        tg.textContent = c.pk && c.fk ? 'PK·FK' : tag;
      }

      const nm = el('text', {
        class: 'col-name' + (c.pk ? ' pk' : ''),
        x: PAD_X + GUTTER,
        y: y + ROW_H / 2,
        'dominant-baseline': 'central',
      }, row);
      nm.textContent = c.name;

      const ty = el('text', {
        class: 'col-type',
        x: box.w - PAD_X,
        y: y + ROW_H / 2,
        'text-anchor': 'end',
        'dominant-baseline': 'central',
      }, row);
      ty.textContent = c.type;

      const tipParts = [`${c.name}  ${c.type}`, c.nullable ? 'NULL' : 'NOT NULL'];
      if (c.comment) tipParts.push('', c.comment);
      row.addEventListener('pointerenter', (e) => showTip(e, tipParts.join('\n')));
      row.addEventListener('pointermove', moveTip);
      row.addEventListener('pointerleave', hideTip);
    });

    enableBoxDrag(g, t.name);
    g.addEventListener('pointerenter', () => highlightTable(t.name));
    g.addEventListener('pointerleave', clearHighlight);
  }

  // ---- rendering: edges + crow's foot markers -----------------------------

  function endGeometry(ref) {
    const from = layout.get(ref.fromTable);
    const to = layout.get(ref.toTable);
    if (!from || !to) return null;
    const fromT = tableByName.get(ref.fromTable);
    const toT = tableByName.get(ref.toTable);

    const fi = fromT ? colIndexOf(fromT, ref.fromCols[0]) : -1;
    const ti = toT ? colIndexOf(toT, ref.toCols[0]) : -1;
    const y1 = fi >= 0 ? rowY(from, fi) : from.y + from.h / 2;
    const y2 = ti >= 0 ? rowY(to, ti) : to.y + to.h / 2;

    const fromRight = from.x + from.w / 2 < to.x + to.w / 2;
    const x1 = fromRight ? from.x + from.w : from.x; // child (FK) end
    const x2 = fromRight ? to.x : to.x + to.w; // parent (PK) end
    const childOut = fromRight ? 1 : -1; // outward dir from child box along line
    return { x1, y1, x2, y2, childOut };
  }

  // Build the connector path. The child end is inset by `childInset` so the
  // curve begins at the crow's-foot apex rather than the table edge — the foot's
  // prongs span edge→apex, and the line picks up from the apex, so the two meet
  // cleanly instead of the line stabbing through the marker.
  function curvePath(g, childInset) {
    const x1 = g.x1 + g.childOut * (childInset || 0);
    const dx = Math.max(46, Math.abs(g.x2 - x1) * 0.5);
    const c1 = x1 + g.childOut * dx;
    const c2 = g.x2 - g.childOut * dx;
    return `M${x1},${g.y1} C${c1},${g.y1} ${c2},${g.y2} ${g.x2},${g.y2}`;
  }

  // outX: outward unit (±1) from the table edge along the line
  function drawEnd(parent, x, y, outX, kind, optional) {
    if (kind === 'many') {
      const px = x + outX * FOOT;
      el('line', { class: 'marker', x1: px, y1: y, x2: x, y2: y - SPREAD }, parent);
      el('line', { class: 'marker', x1: px, y1: y, x2: x, y2: y + SPREAD }, parent);
      el('line', { class: 'marker', x1: px, y1: y, x2: x, y2: y }, parent);
    } else {
      const bx = x + outX * BAR_GAP;
      el('line', { class: 'marker', x1: bx, y1: y - BAR_HALF, x2: bx, y2: y + BAR_HALF }, parent);
    }
    if (optional) {
      el('circle', { class: 'marker zero', cx: x + outX * (FOOT + 6), cy: y, r: 4 }, parent);
    }
  }

  function renderEdges() {
    while (edgeLayer.firstChild) edgeLayer.removeChild(edgeLayer.firstChild);
    edgeEls = [];

    schema.refs.forEach((ref, idx) => {
      const geo = endGeometry(ref);
      if (!geo) {
        edgeEls.push(null);
        return;
      }
      const card = cardinality(ref);
      const eg = el('g', { class: 'edge-group' }, edgeLayer);

      // crow's-foot prongs span the edge→apex stub; start the line at the apex
      const childInset = card.childMany ? FOOT : 0;
      const d = curvePath(geo, childInset);
      el('path', { class: 'edge', d }, eg);
      el('path', { class: 'edge flow', d }, eg);

      // child (FK) end: many/one, optional if FK nullable
      drawEnd(eg, geo.x1, geo.y1, geo.childOut, card.childMany ? 'many' : 'one', card.childOptional);
      // parent (PK) end: mandatory one
      drawEnd(eg, geo.x2, geo.y2, -geo.childOut, 'one', false);

      // wide invisible hit path for hover
      const hit = el('path', { class: 'edge-hit', d }, eg);
      const label = `${ref.fromTable}(${ref.fromCols.join(', ')})  →  ${ref.toTable}(${ref.toCols.join(', ')})`;
      hit.addEventListener('pointerenter', (e) => {
        highlightEdge(idx);
        showTip(e, label);
      });
      hit.addEventListener('pointermove', moveTip);
      hit.addEventListener('pointerleave', () => {
        clearHighlight();
        hideTip();
      });

      edgeEls.push({ g: eg, fromTable: ref.fromTable, toTable: ref.toTable });
    });
  }

  function buildGraph() {
    graph.clear();
    for (const t of schema.tables) graph.set(t.name, { tables: new Set(), edges: new Set() });
    schema.refs.forEach((ref, idx) => {
      const a = graph.get(ref.fromTable);
      const b = graph.get(ref.toTable);
      if (a) {
        a.tables.add(ref.toTable);
        a.edges.add(idx);
      }
      if (b) {
        b.tables.add(ref.fromTable);
        b.edges.add(idx);
      }
    });
  }

  // ---- highlight / dim ----------------------------------------------------

  function setDim(relatedTables, relatedEdges) {
    boxLayer.classList.add('has-hover');
    edgeLayer.classList.add('has-hover');
    boxEls.forEach((g, name) => g.classList.toggle('dim', !relatedTables.has(name)));
    edgeEls.forEach((e, idx) => {
      if (!e) return;
      const active = relatedEdges.has(idx);
      e.g.classList.toggle('dim', !active);
      e.g.classList.toggle('active', active);
    });
  }

  function highlightTable(name) {
    if (isFiltered()) return;
    const node = graph.get(name);
    const tables = new Set(node ? node.tables : []);
    tables.add(name);
    setDim(tables, node ? node.edges : new Set());
  }

  function highlightEdge(idx) {
    if (isFiltered()) return;
    const e = edgeEls[idx];
    if (!e) return;
    setDim(new Set([e.fromTable, e.toTable]), new Set([idx]));
  }

  function clearHighlight() {
    boxLayer.classList.remove('has-hover');
    edgeLayer.classList.remove('has-hover');
    boxEls.forEach((g) => g.classList.remove('dim'));
    edgeEls.forEach((e) => e && e.g.classList.remove('dim', 'active'));
  }

  // ---- focus (neighbors-only) + search filtering --------------------------

  function searchMatches() {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return null;
    const set = new Set();
    for (const t of schema.tables) {
      if (
        t.name.toLowerCase().includes(term) ||
        t.columns.some((c) => c.name.toLowerCase().includes(term))
      ) {
        set.add(t.name);
      }
    }
    return set;
  }

  // Apply the current focus/search state to box + edge visibility.
  // Runs after every render so the state survives re-parsing.
  function applyView() {
    clearHighlight();
    const focusOn = !!focusedTable && graph.has(focusedTable);
    const focusNode = focusOn ? graph.get(focusedTable) : null;
    const match = focusOn ? null : searchMatches();
    const term = searchTerm.trim().toLowerCase();

    boxEls.forEach((g, name) => {
      g.classList.remove('hidden', 'faded', 'focused');
      if (focusOn) {
        if (name === focusedTable) g.classList.add('focused');
        else if (!focusNode.tables.has(name)) g.classList.add('hidden');
      } else if (match) {
        if (!match.has(name)) g.classList.add('faded');
      }
      // highlight the individual column rows that matched the search term
      const matchedHere = match && match.has(name) && term;
      g.querySelectorAll('.col-row').forEach((row) => {
        row.classList.toggle('col-match', !!matchedHere && row.dataset.col.includes(term));
      });
    });

    // stats reflect the live match count while searching
    if (match) {
      statsEl.textContent = strings.matches
        .replace('{0}', String(match.size))
        .replace('{1}', String(schema.tables.length));
    } else {
      statsEl.textContent = strings.stats
        .replace('{0}', String(schema.tables.length))
        .replace('{1}', String(schema.refs.length));
    }

    edgeEls.forEach((e, idx) => {
      if (!e) return;
      e.g.classList.remove('hidden', 'faded');
      if (focusOn) {
        if (!focusNode.edges.has(idx)) e.g.classList.add('hidden');
      } else if (match) {
        if (!(match.has(e.fromTable) && match.has(e.toTable))) e.g.classList.add('faded');
      }
    });
  }

  function handleTableClick(name) {
    focusedTable = focusedTable === name ? null : name;
    applyView();
    fit(true);
  }

  function clearFocus() {
    if (!focusedTable) return;
    focusedTable = null;
    applyView();
    fit(true);
  }

  // ---- top-level render ---------------------------------------------------

  function render() {
    buildLayers();
    tableByName.clear();
    boxEls.clear();
    for (const t of schema.tables) tableByName.set(t.name, t);
    buildGraph();
    schema.tables.forEach(renderTable);
    renderEdges();
    applyTransform();
    titleEl.textContent = currentTitle;
    statsEl.textContent = strings.stats
      .replace('{0}', String(schema.tables.length))
      .replace('{1}', String(schema.refs.length));
    applyView();
  }

  // ---- interactions -------------------------------------------------------

  function enableBoxDrag(g, name) {
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const box = layout.get(name);
      const startX = e.clientX;
      const startY = e.clientY;
      const ox = box.x;
      const oy = box.y;
      g.classList.add('dragging');
      g.setPointerCapture(e.pointerId);
      let moved = false;
      const move = (ev) => {
        if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) > 3) moved = true;
        box.x = ox + (ev.clientX - startX) / view.k;
        box.y = oy + (ev.clientY - startY) / view.k;
        g.setAttribute('transform', `translate(${box.x},${box.y})`);
        renderEdges();
        if (isFiltered()) applyView();
        else if (moved) highlightTable(name); // keep connected edges live while dragging
      };
      const up = () => {
        g.classList.remove('dragging');
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        if (moved) persistLayout();
        else handleTableClick(name); // a click (no drag) toggles focus
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
    });
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const px = view.panX;
    const py = view.panY;
    svg.classList.add('panning');
    svg.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (ev) => {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) > 3) moved = true;
      view.panX = px + (ev.clientX - startX);
      view.panY = py + (ev.clientY - startY);
      applyTransform();
    };
    const up = () => {
      svg.classList.remove('panning');
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      if (!moved) clearFocus(); // click on empty background exits focus
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
  });

  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const newK = Math.max(0.2, Math.min(2.5, view.k * factor));
      const scale = newK / view.k;
      view.panX = mx - (mx - view.panX) * scale;
      view.panY = my - (my - view.panY) * scale;
      view.k = newK;
      applyTransform();
    },
    { passive: false }
  );

  function fit(animate) {
    if (!layout.size) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let any = false;
    for (const [name, b] of layout) {
      const g = boxEls.get(name);
      // frame only the relevant tables: visible (focus) and matching (search)
      if (g && (g.classList.contains('hidden') || g.classList.contains('faded'))) continue;
      any = true;
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    if (!any) return;
    const rect = svg.getBoundingClientRect();
    const pad = 50;
    // Guard the denominators: content extent is at least 1px, and the available
    // viewport is at least 1px even before the panel has been laid out — keeps
    // k finite (a zero divisor would yield Infinity).
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const availW = Math.max(1, rect.width - pad * 2);
    const availH = Math.max(1, rect.height - pad * 2);
    const k = Math.min(availW / contentW, availH / contentH, 1.5);
    view.k = Math.max(0.2, k);
    view.panX = pad - minX * view.k + (availW - contentW * view.k) / 2;
    view.panY = pad - minY * view.k;
    if (animate) {
      viewport.classList.add('animated');
      applyTransform();
      setTimeout(() => viewport.classList.remove('animated'), 360);
    } else {
      applyTransform();
    }
  }

  // ---- tooltip ------------------------------------------------------------

  function showTip(e, text) {
    tooltip.textContent = text;
    tooltip.hidden = false;
    moveTip(e);
  }
  function moveTip(e) {
    if (tooltip.hidden) return;
    const offset = 14;
    let x = e.clientX + offset;
    let y = e.clientY + offset;
    const r = tooltip.getBoundingClientRect();
    if (x + r.width > window.innerWidth) x = e.clientX - r.width - offset;
    if (y + r.height > window.innerHeight) y = e.clientY - r.height - offset;
    tooltip.style.left = x + 'px';
    tooltip.style.top = y + 'px';
  }
  function hideTip() {
    tooltip.hidden = true;
  }

  // ---- toolbar ------------------------------------------------------------

  document.getElementById('fit').addEventListener('click', () => fit(true));
  document.getElementById('reset').addEventListener('click', () => {
    autoLayout();
    render();
    fit(true);
    vscode.postMessage({ type: 'clearLayout' });
  });
  document.getElementById('export-png').addEventListener('click', () => exportImage('png'));
  document.getElementById('export-svg').addEventListener('click', () => exportImage('svg'));
  document.getElementById('export-md').addEventListener('click', exportMarkdown);

  const searchInput = document.getElementById('search');
  searchInput.addEventListener('input', () => {
    searchTerm = searchInput.value;
    applyView();
  });
  // Enter zooms the view to the current matches (live re-fit per keystroke would
  // be jarring, so it's an explicit step).
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchMatches()?.size) fit(true);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    let changed = false;
    if (focusedTable) { focusedTable = null; changed = true; }
    if (searchTerm) { searchTerm = ''; searchInput.value = ''; changed = true; }
    if (changed) {
      applyView();
      fit(true);
    }
  });

  // ---- layout persistence -------------------------------------------------

  function persistLayout() {
    const obj = {};
    layout.forEach((b, name) => {
      obj[name] = { x: Math.round(b.x), y: Math.round(b.y) };
    });
    vscode.postMessage({ type: 'saveLayout', layout: obj });
  }

  function applySavedLayout(saved) {
    for (const name in saved) {
      const b = layout.get(name);
      if (b && saved[name]) {
        b.x = saved[name].x;
        b.y = saved[name].y;
      }
    }
  }

  // ---- export (PNG / SVG) -------------------------------------------------

  const INLINE_PROPS = [
    'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray',
    'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor',
    'dominant-baseline',
  ];

  function inlineStyles(srcRoot, dstRoot) {
    const src = srcRoot.querySelectorAll('*');
    const dst = dstRoot.querySelectorAll('*');
    for (let i = 0; i < src.length; i++) {
      const cs = getComputedStyle(src[i]);
      let decl = '';
      for (const p of INLINE_PROPS) {
        const v = cs.getPropertyValue(p);
        // keep 'none' (e.g. fill:none on edge paths) — skipping it lets paths
        // fall back to the default black fill and become solid blobs.
        if (v && v !== 'normal') decl += `${p}:${v};`;
      }
      if (decl) dst[i].setAttribute('style', decl);
    }
  }

  function buildExportSvg() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of layout.values()) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const pad = 40;
    const x = minX - pad, y = minY - pad;
    const width = maxX - minX + pad * 2;
    const height = maxY - minY + pad * 2;

    const out = document.createElementNS(SVGNS, 'svg');
    out.setAttribute('xmlns', SVGNS);
    out.setAttribute('width', String(Math.round(width)));
    out.setAttribute('height', String(Math.round(height)));
    out.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);

    const bg = document.createElementNS(SVGNS, 'rect');
    bg.setAttribute('x', String(x));
    bg.setAttribute('y', String(y));
    bg.setAttribute('width', String(width));
    bg.setAttribute('height', String(height));
    bg.setAttribute('fill', getComputedStyle(document.body).backgroundColor || '#1e1e1e');
    out.appendChild(bg);

    const clone = viewport.cloneNode(true);
    clone.removeAttribute('transform');
    inlineStyles(viewport, clone);
    // drop invisible hit areas and the (hover-only) flow paths from the export
    clone.querySelectorAll('.edge-hit, .edge.flow').forEach((n) => n.remove());
    out.appendChild(clone);

    return { svg: new XMLSerializer().serializeToString(out), width, height };
  }

  // ---- export: data dictionary (Markdown) ---------------------------------

  function mdCell(s) {
    return String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  }

  function buildMarkdown() {
    const out = [];
    out.push(`# ${currentTitle || 'Schema'} — Data Dictionary`, '');
    out.push(`> ${schema.tables.length} tables · ${schema.refs.length} relations`, '');

    for (const t of schema.tables) {
      out.push(`## ${t.name}`, '');
      if (t.comment) out.push(t.comment, '');
      out.push('| Column | Type | Key | Null | Comment |', '|---|---|---|---|---|');
      for (const c of t.columns) {
        const key = c.pk && c.fk ? 'PK,FK' : c.pk ? 'PK' : c.fk ? 'FK' : '';
        out.push(
          `| ${mdCell(c.name)} | ${mdCell(c.type)} | ${key} | ${c.nullable ? 'YES' : 'NO'} | ${mdCell(c.comment)} |`
        );
      }
      const rels = schema.refs.filter((r) => r.fromTable === t.name);
      if (rels.length) {
        out.push('', '**Relations**', '');
        for (const r of rels) {
          out.push(`- \`${r.fromCols.join(', ')}\` → \`${r.toTable}\` (\`${r.toCols.join(', ')}\`)`);
        }
      }
      out.push('');
    }
    return out.join('\n');
  }

  function exportMarkdown() {
    if (!schema.tables.length) return;
    vscode.postMessage({ type: 'export', format: 'md', data: buildMarkdown() });
  }

  function exportImage(format) {
    if (!layout.size) return;
    const { svg, width, height } = buildExportSvg();
    if (format === 'svg') {
      vscode.postMessage({ type: 'export', format: 'svg', data: svg });
      return;
    }
    // PNG: rasterize via canvas at 2x
    const dataUrl = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      vscode.postMessage({ type: 'export', format: 'png', data: canvas.toDataURL('image/png') });
    };
    img.src = dataUrl;
  }

  // ---- messaging ----------------------------------------------------------

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'schema') {
      schema = msg.schema || { tables: [], refs: [] };
      currentTitle = msg.title || '';
      if (msg.strings) strings = { ...strings, ...msg.strings };
      autoLayout();
      if (msg.layout) applySavedLayout(msg.layout);
      render();
      fit(false);
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
