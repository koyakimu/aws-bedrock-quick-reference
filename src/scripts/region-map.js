// データの流れ図 (FLOW-001 v2 / D-022)。起点と推論先を世界地図の上に置き、推論の入力・応答・ログ記録を線で示す。
// 詳細パネル (detail-view.js) がレーンごとに buildRegionMap を呼んで直接組み立てる。後から差し替えない。
// 図の中の文字列はすべて i18n の `flow.*` から引く (AC-009)。見た目は src/styles/region-map.css が持つ。
import land from '../assets/ne_110m_land.json';
import { countryLabel, geoAreaLabel } from './geo-labels.js';
import { t, getLang } from './i18n.js';
import { regionName } from './region-names.js';
import { splitDestinations } from './flow-model.mjs';
import { retentionNotice } from './model-policy.mjs';

const LAND = land.features.flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates);

// リージョンの所在都市の代表点 [経度, 緯度]。データセンターの所在地ではない (AC-002)。
// 対象リージョン (region-notes.json のキー) は全件をここに持つ。
export const REGION_COORDINATES = Object.freeze({
  'af-south-1':[18.42,-33.93],'ap-east-2':[121.56,25.03],
  'ap-northeast-1':[139.69,35.68],'ap-northeast-2':[126.98,37.57],'ap-northeast-3':[135.50,34.69],
  'ap-south-1':[72.88,19.08],'ap-south-2':[78.49,17.39],
  'ap-southeast-1':[103.82,1.35],'ap-southeast-2':[151.21,-33.87],'ap-southeast-3':[106.85,-6.21],
  'ap-southeast-4':[144.96,-37.81],'ap-southeast-5':[101.69,3.14],'ap-southeast-6':[174.76,-36.85],'ap-southeast-7':[100.50,13.76],
  'ca-central-1':[-73.57,45.50],'ca-west-1':[-114.07,51.05],
  'eu-central-1':[8.68,50.11],'eu-central-2':[8.54,47.38],'eu-north-1':[18.07,59.33],
  'eu-south-1':[9.19,45.46],'eu-south-2':[-3.70,40.42],'eu-west-1':[-6.26,53.35],'eu-west-2':[-0.13,51.51],'eu-west-3':[2.35,48.86],
  'il-central-1':[34.78,32.09],'me-central-1':[54.37,24.45],'me-south-1':[50.59,26.22],
  'mx-central-1':[-100.39,20.59],'sa-east-1':[-46.63,-23.55],
  'us-east-1':[-77.44,39.04],'us-east-2':[-82.99,39.96],'us-west-1':[-121.89,37.34],'us-west-2':[-122.68,45.52],
});

// Global の例示の方向 (AC-005)。対応する推論先の一覧ではない。地名は付けない。
const GLOBAL_DIRECTIONS = [[-123,46],[-78,38],[-47,-23],[-6,53],[10,50],[25,-28],[55,25],[77,19],[104,1],[151,-34],[127,38]];

// 「説明・出典」の開閉に置く AWS docs のページ (AC-007)。
const DOCS_BASE = 'https://docs.aws.amazon.com/bedrock/latest/userguide/';
const DOC_LINKS = [
  ['flow.docCrossRegion', 'cross-region-inference'],
  ['flow.docGeographic', 'geographic-cross-region-inference'],
  ['flow.docGlobal', 'global-cross-region-inference'],
  ['flow.docLogging', 'model-invocation-logging'],
];
const NATURAL_EARTH_TERMS = 'https://www.naturalearthdata.com/about/terms-of-use/';

const NS = 'http://www.w3.org/2000/svg';
// marker / clipPath の id は文書内で一意でなければならない。図は何枚でも同時に開ける。
let mapSequence = 0;
// 図 → 範囲の切り詰め。詳細パネルを DOM に入れてからでないと測れないので、後で fitRegionMaps から呼ぶ。
const fitters = new WeakMap();

const s = (tag, attrs = {}, value) => {
  const n = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  if (value) n.textContent = value;
  return n;
};
const h = (tag, cls, value) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (value) n.textContent = value;
  return n;
};
const link = (cls, text, href) => {
  const a = h('a', cls, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noreferrer';
  return a;
};

/**
 * 図の主張 (aria-label と figcaption)。AC-004 の国内 / 国外の言い分けはここ。
 * 文言は AC-008 の表に載る主張だけで組み立てる。
 */
function claimText(lane, { available, region, regionNotes, prefix, destinations }) {
  const lang = getLang();
  const place = regionName(region, lang, regionNotes);
  if (!available) {
    const key = lane === 'inRegion' ? 'InRegionOff' : 'Unavailable';
    return { aria: t(`flow.aria${key}`, { place }), caption: t(`flow.caption${key}`, { place }) };
  }
  if (lane === 'inRegion') return { aria: t('flow.ariaInRegion', { place }), caption: t('flow.captionInRegion', { place }) };
  if (lane === 'global') return { aria: t('flow.ariaGlobal', { place }), caption: t('flow.captionGlobal', { place }) };
  const area = prefix ? geoAreaLabel(prefix) : '';
  const split = splitDestinations(destinations, { origin: region, regionNotes, lang });
  if (!split.countryKnown) {
    return { aria: t('flow.ariaGeoUnknown', { place, area }), caption: t('flow.captionGeoUnknown', { place, area }) };
  }
  const country = countryLabel(regionNotes?.[region]?.country ?? '');
  // 推論先がすべて起点の国の中なら「国の外に出ることはあるが」とは言わない (Issue #30)。
  const key = split.domestic.length > 0 && split.foreign.length === 0 ? 'GeoDomestic' : 'Geo';
  return { aria: t(`flow.aria${key}`, { place, area, country }), caption: t(`flow.caption${key}`, { place, area, country }) };
}

function caption(text, { sources }) {
  const figcaption = h('figcaption');
  figcaption.append(h('p', 'flow-caption', text));
  if (sources) {
    // AC-007: 出典の行。C-5 (呼び出しログの所在) が推定であることをここで明示する (D-014)。
    const line = h('p', 'note-muted flow-sources', t('flow.sources'));
    line.dataset.claim = 'c5';
    figcaption.append(line);
  }
  return figcaption;
}

/** AC-003: 使えないレーン。地図・地点・線・チップを描かず、図そのものは残す。 */
function unavailableFigure(figure, lane, claim, place) {
  const empty = h('div', 'map-unavailable');
  empty.setAttribute('role', 'img');
  empty.setAttribute('aria-label', claim.aria);
  empty.append(
    h('strong', '', t('flow.unavailableTitle')),
    h('span', '', lane === 'inRegion' ? t('flow.notOfferedHere', { place }) : t('flow.unavailableBody')),
  );
  figure.append(empty, caption(claim.caption, { sources: false }));
  return figure;
}

/** AC-006: 不正利用検知の注意書き。Geo / Global は C-6、model-policies.json に載るモデルはモデル別の保存も。 */
function retentionNotes(lane, { modelId, policies }) {
  const notes = [];
  if (lane !== 'inRegion') {
    const warn = h('p', 'map-abuse-detection', t('flow.abuseDetection'));
    warn.dataset.claim = 'c6';
    notes.push(warn);
  }
  const policy = retentionNotice(modelId, policies);
  if (policy) {
    const note = h('p', 'map-retention-exception', t('flow.retention', {
      traffic: t(policy.traffic === 'all' ? 'flow.retentionTrafficAll' : 'flow.retentionTrafficFlagged'),
      location: t(lane === 'inRegion' ? 'flow.retentionAtOrigin' : 'flow.retentionAtDestination'),
      days: policy.maxDays,
      exception: policy.exception?.[getLang()] ?? '',
    }).trim());
    note.append(document.createTextNode(' '), link('', t('flow.retentionSource'), policy.sourceUrl));
    notes.push(note);
  }
  return notes;
}

/**
 * レーン 1 つぶんの図 (`figure.flow`)。
 *
 * @param {"inRegion"|"geo"|"global"} lane
 * @param {{ region: string, modelId: string, available: boolean, destinations?: string[],
 *           prefix?: string|null, regionNotes: object, policies?: object }} ctx
 */
export function buildRegionMap(lane, ctx) {
  const { region: origin, modelId, available, prefix = null, regionNotes, policies } = ctx;
  const lang = getLang();
  const name = code => regionName(code, lang, regionNotes);
  const figure = h('figure', 'flow');
  figure.dataset.lane = lane;
  if (prefix) figure.dataset.prefix = prefix;
  const destinations = !available ? [] : lane === 'geo' ? (ctx.destinations ?? []) : lane === 'inRegion' ? [origin] : [];
  const claim = claimText(lane, { available, region: origin, regionNotes, prefix, destinations });
  if (!available) return unavailableFigure(figure, lane, claim, name(origin));

  const shell = h('div', 'region-map');
  figure.append(shell);
  const global = lane === 'global';
  const header = h('div', 'map-header');
  const title = h('div', '');
  title.append(h('strong', 'map-title', global ? t('flow.titleGlobal') : lane === 'geo' ? t('flow.titleGeo') : name(origin)));
  header.append(title, h('span', 'map-count', global ? t('flow.countGlobal') : t('flow.countRegions', { count: destinations.length })));
  shell.append(header);
  const legend = h('div', 'map-legend');
  for (const [cls, key] of [['input', 'flow.legendInput'], ['output', 'flow.legendOutput'], ['logs', 'flow.legendLogs']]) legend.append(h('span', `map-legend-${cls}`, t(key)));
  shell.append(legend);

  const coordinates = REGION_COORDINATES;
  if (!coordinates[origin]) {
    // 座標を持たない起点では地図を描かない。キャプションと注記は残す。
    shell.append(h('p', 'map-explanation', t(global ? 'flow.explainGlobal' : lane === 'geo' ? 'flow.explainGeo' : 'flow.explainInRegion')));
    appendResidency(shell, lane, ctx);
    figure.append(caption(claim.caption, { sources: true }));
    return figure;
  }
  const points = [...new Set([origin, ...destinations])].filter(c => coordinates[c]);

  const svg = s('svg', { viewBox: '0 0 900 520', role: 'img', 'aria-label': claim.aria, class: 'inference-map' });
  const viewport = h('div', 'map-diagram-scroll');
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label', t('flow.mapViewport'));
  viewport.append(svg);
  shell.append(viewport);
  const mapId = `region-map-${++mapSequence}`;
  const defs = s('defs');
  for (const [key, color] of [['inference', '#6ce9ff'], ['storage', '#f3c783'], ['response', '#b8acff']]) {
    const marker = s('marker', { id: `${mapId}-${key}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    marker.append(s('path', { d: 'M1 1L9 5L1 9', fill: 'none', stroke: color, 'stroke-width': 1.5 }));
    defs.append(marker);
  }
  const clip = s('clipPath', { id: `${mapId}-clip` });
  clip.append(s('rect', { width: 900, height: 520 }));
  defs.append(clip);
  svg.append(defs);

  const cs = points.map(c => coordinates[c]);
  const [cx, cy] = coordinates[origin];
  const radiusX = Math.max(...cs.map(p => Math.abs(p[0] - cx)));
  const radiusY = Math.max(...cs.map(p => Math.abs(p[1] - cy)));
  const padding = lane === 'geo' ? 2.35 : 2.7;
  let spanY = Math.max(lane === 'geo' ? 7.5 : 13, radiusY * padding, radiusX * padding / (900 / 520)), spanX = spanY * (900 / 520);
  if (global) { spanY = Math.max(184.5, 2 * (85 + Math.abs(cy))); spanX = spanY * (900 / 520); }
  const project = ([lon, lat]) => [450 + (lon - cx) * 900 / spanX, 260 - (lat - cy) * 520 / spanY];
  const landLayer = s('g', { class: 'map-land', 'aria-hidden': 'true' });
  for (const offset of [-360, 0, 360]) for (const polygon of LAND) {
    landLayer.append(s('path', { d: polygon.map(ring => ring.map((p, i) => `${i ? 'L' : 'M'}${project([p[0] + offset, p[1]]).map(v => v.toFixed(1)).join(' ')}`).join(' ') + 'Z').join(' ') }));
  }
  landLayer.setAttribute('clip-path', `url(#${mapId}-clip)`);
  svg.append(landLayer);
  const grid = s('g', { class: 'map-grid', 'aria-hidden': 'true' });
  const interval = global ? 30 : spanX > 80 ? 20 : spanX > 35 ? 10 : 5;
  for (let lon = -180; lon <= 180; lon += interval) { const [x] = project([lon, 0]); if (x >= 0 && x <= 900) grid.append(s('path', { d: `M${x} 0V520` })); }
  for (let lat = -60; lat <= 85; lat += interval) { const [, y] = project([0, lat]); if (y >= 0 && y <= 520) grid.append(s('path', { d: `M0 ${y}H900` })); }
  svg.append(grid);

  const [ox, oy] = project(coordinates[origin]);
  const routes = s('g', { class: 'map-routes' });
  svg.append(routes);
  for (const code of destinations.filter(c => c !== origin && coordinates[c])) {
    const [x, y] = project(coordinates[code]);
    const qx = (ox + x) / 2, qy = Math.min(oy, y) - Math.max(35, Math.abs(x - ox) * .22);
    const length = Math.hypot(x - qx, y - qy);
    const ex = x - (x - qx) / length * 13, ey = y - (y - qy) / length * 13;
    routes.append(s('path', { d: `M${ox},${oy} Q${qx},${qy} ${ex},${ey}`, 'data-destination': code, class: 'map-route', 'marker-end': `url(#${mapId}-inference)` }));
  }
  if (destinations.includes(origin)) {
    // 起点も推論先の候補 (起点を含む Geo プロファイルを含む) のときの輪。
    const d = `M${ox - 8} ${oy - 20} C${ox - 115} ${oy - 130},${ox + 105} ${oy - 130},${ox + 8} ${oy - 20}`;
    routes.append(s('path', { d, class: 'map-local-route', 'data-destination': origin, 'marker-end': `url(#${mapId}-inference)` }));
    routes.append(s('path', { d, class: 'map-global-signal map-local-signal', 'data-destination': origin, pathLength: 100 }));
    routes.append(s('text', { x: ox, y: oy - 112, 'text-anchor': 'middle', class: 'map-inference-label' }, t('flow.inferenceHere')));
  }
  if (lane === 'geo') {
    for (const path of [...routes.querySelectorAll('.map-route')]) {
      const d = path.getAttribute('d'), code = path.dataset.destination;
      routes.append(s('path', { d, class: 'map-global-signal map-geo-signal', 'data-destination': code, pathLength: 100 }));
      routes.append(s('path', { d, class: 'map-response-route', 'data-destination': code, transform: 'translate(0 7)', 'marker-start': `url(#${mapId}-response)` }));
    }
  }

  const nodes = s('g');
  svg.append(nodes);
  const occupied = [{ x: ox - 65, y: oy - 122, w: 360, h: 225 }];
  for (const code of points) {
    const [x, y] = project(coordinates[code]), isOrigin = code === origin;
    const g = s('g', { 'data-destination': code, class: isOrigin ? 'map-point map-origin' : 'map-point' });
    g.append(s('circle', { cx: x, cy: y, r: isOrigin ? 21 : 12, class: 'map-halo' }), s('circle', { cx: x, cy: y, r: isOrigin ? 6 : 4, class: 'map-dot' }));
    if (isOrigin) {
      g.append(s('text', { x: x + 28, y: y - 14, class: 'map-place map-origin-name' }, name(code)), s('text', { x: x + 28, y: y + 5, class: 'map-origin-label' }, t('flow.requestOrigin')));
      const storage = s('g', { class: 'map-origin-storage' });
      storage.append(s('path', { d: `M${x} ${y + 23}V${y + 43}H${x + 25}`, class: 'map-storage-link' }));
      storage.append(s('text', { x: x + 32, y: y + 46, class: 'map-storage-title' }, t('flow.logsHere')));
      storage.append(s('text', { x: x + 32, y: y + 65, class: 'map-storage-detail' }, t('flow.logsServices')));
      g.append(storage);
    } else {
      // ラベルは地点の横に置き、混み合う地域でも重ならない位置を探す。
      const w = Math.max(88, name(code).length * (lang === 'en' ? 7 : 13) + 18), height = 40;
      const candidates = [];
      for (const dy of [-48, 14, -94, 58, -140, 102]) for (const dx of [-w - 18, 18]) candidates.push({ x: Math.max(12, Math.min(888 - w, x + dx)), y: Math.max(18, Math.min(460, y + dy)), w, h: height });
      const box = candidates.find(r => !occupied.some(o => r.x < o.x + o.w + 8 && r.x + r.w + 8 > o.x && r.y < o.y + o.h + 6 && r.y + r.h + 6 > o.y)) || candidates[0];
      occupied.push(box);
      g.append(s('path', { d: `M${x} ${y}L${Math.max(box.x, Math.min(box.x + w, x))} ${box.y + 20}`, class: 'map-label-link' }));
      g.append(s('text', { x: box.x + 8, y: box.y + 16, class: 'map-place' }, name(code)), s('text', { x: box.x + 8, y: box.y + 34, class: 'map-inference-label' }, t('flow.inferenceLabel')));
    }
    nodes.append(g);
  }
  if (global) {
    const illustration = s('g', { class: 'map-global-routes', 'aria-hidden': 'true' });
    GLOBAL_DIRECTIONS.forEach(([lon, lat], i) => {
      const wrapped = cx + ((lon - cx + 540) % 360) - 180;
      const [x, y] = project([wrapped, lat]);
      const qx = (ox + x) / 2, qy = Math.min(oy, y) - 45 - Math.abs(x - ox) * .25;
      const length = Math.hypot(x - qx, y - qy), ex = x - (x - qx) / length * 9, ey = y - (y - qy) / length * 9;
      const d = `M${ox} ${oy}Q${qx} ${qy} ${ex} ${ey}`;
      illustration.append(s('path', { d, class: 'map-global-route', 'marker-end': `url(#${mapId}-inference)` }));
      illustration.append(s('path', { d, class: 'map-response-route', transform: 'translate(0 7)', 'marker-start': `url(#${mapId}-response)` }));
      illustration.append(s('path', { d, class: 'map-global-signal', pathLength: 100, style: `animation-delay:-${i * .37}s` }));
      illustration.append(s('circle', { cx: x, cy: y, r: 6, class: 'map-global-endpoint' }));
    });
    routes.append(illustration);
  }

  // 拡大縮小。起点を中心に viewBox を変えるだけで、要素の大きさは変えない (AC-NFR-001)。
  const zoomControls = h('div', 'map-zoom');
  const zoomOut = h('button', '', '−'), resetZoom = h('button', '', t('flow.zoomFit')), zoomIn = h('button', '', '＋');
  for (const button of [zoomOut, resetZoom, zoomIn]) button.type = 'button';
  zoomOut.setAttribute('aria-label', t('flow.zoomOutLabel'));
  zoomIn.setAttribute('aria-label', t('flow.zoomInLabel'));
  resetZoom.setAttribute('aria-label', t('flow.zoomFitLabel'));
  let zoom = 1, halfHeight = 260;
  const setZoom = value => {
    zoom = Math.max(1, Math.min(2.5, value));
    const width = 900 / zoom, height = halfHeight * 2 / zoom;
    svg.setAttribute('viewBox', `${ox - width / 2} ${oy - height / 2} ${width} ${height}`);
    // 入れ物の寸法は変えず、見える範囲だけを変える。
    svg.style.aspectRatio = `900 / ${halfHeight * 2}`;
    zoomOut.disabled = zoom === 1; zoomIn.disabled = zoom === 2.5;
  };
  zoomOut.onclick = () => setZoom(zoom - .25); zoomIn.onclick = () => setZoom(zoom + .25); resetZoom.onclick = () => setZoom(1);
  zoomControls.append(zoomOut, resetZoom, zoomIn);
  header.append(zoomControls);
  setZoom(1);
  // 起点を中心に上下対称に切り詰め、全ての線と地名のラベルを残す。投影を変えないので地図は縮まない。
  // 実際のレイアウトが要るので、詳細パネルを DOM に入れた後に fitRegionMaps から呼ぶ。
  fitters.set(figure, () => {
    if (typeof routes.getBBox !== 'function' || !figure.isConnected) return;
    const measuringPanel = figure.closest('.lane-panel');
    const wasHidden = measuringPanel?.hidden;
    if (wasHidden) measuringPanel.hidden = false;
    const bounds = [routes.getBBox(), nodes.getBBox()];
    if (wasHidden) measuringPanel.hidden = true;
    halfHeight = Math.max(165, ...bounds.map(box => Math.max(Math.abs(box.y - oy), Math.abs(box.y + box.height - oy)) + 22));
    setZoom(zoom);
  });

  const list = h('div', 'map-destinations');
  if (lane === 'geo' && destinations.length > 0) {
    list.append(h('span', 'map-list-label', t('flow.destinationsLabel')));
    for (const code of destinations) {
      const b = h('button', 'map-region-chip', name(code));
      b.type = 'button'; b.title = code; b.dataset.region = code; b.setAttribute('aria-pressed', 'false');
      b.onclick = () => {
        const selected = b.getAttribute('aria-pressed') !== 'true';
        list.querySelectorAll('button').forEach(n => n.setAttribute('aria-pressed', String(selected && n === b)));
        svg.classList.toggle('has-selection', selected);
        svg.querySelectorAll('[data-destination]').forEach(n => n.classList.toggle('is-selected', selected && n.dataset.destination === code));
      };
      list.append(b);
    }
  }
  shell.append(list);
  shell.append(h('p', 'map-explanation', t(global ? 'flow.explainGlobal' : lane === 'geo' ? 'flow.explainGeo' : 'flow.explainInRegion')));
  appendResidency(shell, lane, ctx);
  figure.append(caption(claim.caption, { sources: true }));
  return figure;
}

/** 記録の注記: 不正利用検知の注意書き → 「説明・出典」の開閉 (AC-006 / AC-007)。 */
function appendResidency(shell, lane, { modelId, policies }) {
  const audit = h('div', 'map-residency-note');
  audit.append(...retentionNotes(lane, { modelId, policies }));
  const detail = h('details', 'map-audit-details');
  detail.append(h('summary', '', t('flow.detailsTitle')));
  detail.append(h('p', '', t(lane === 'inRegion' ? 'flow.detailsInRegion' : 'flow.detailsCrossRegion')));
  detail.append(h('p', '', t('flow.detailsSchematic')));
  const logging = h('p', 'map-logging-note', t('flow.detailsLogging'));
  logging.dataset.claim = 'c5';
  detail.append(logging);
  for (const [key, path] of DOC_LINKS) detail.append(link('', t(key), `${DOCS_BASE}${path}.html`));
  detail.append(link('', t('flow.naturalEarth'), NATURAL_EARTH_TERMS));
  audit.append(detail);
  shell.append(audit);
}

/** DOM に入った図の範囲を、線と地名のラベルが全て入る高さに切り詰める。 */
export function fitRegionMaps(root = document) {
  for (const figure of root.querySelectorAll('figure.flow')) fitters.get(figure)?.();
}

// レビュー用のリンク (#flow / #geo-map / #local-map / #global-map) で、最初の行の図を開いて見せる。
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    const hash = location.hash;
    if (!['#flow', '#geo-map', '#local-map', '#global-map'].includes(hash)) return;
    requestAnimationFrame(() => {
      const toggle = document.querySelector('#models-table .detail-toggle');
      if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
      requestAnimationFrame(() => {
        const lane = { '#local-map': 'inRegion', '#global-map': 'global', '#geo-map': 'geo' }[hash];
        if (lane) document.querySelector(`.lane-tab[data-lane="${lane}"]`)?.click();
        requestAnimationFrame(() => document.querySelector('.lane-panel:not([hidden]) figure.flow')?.scrollIntoView({ block: 'center' }));
      });
    });
  });
}
