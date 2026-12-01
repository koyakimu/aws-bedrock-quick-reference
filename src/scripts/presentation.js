import { decorateOverview } from './region-overview.js';
import { mountTableScroll } from './table-scroll.js';
import { getLang, t } from './i18n.js';
// Layout enhancements preserve the application's existing data and event handlers.
window.addEventListener('load', () => {
  const $ = selector => document.querySelector(selector);
  const connection = document.createElement('details');
  connection.className = 'connection-details';
  const connectionTitle = document.createElement('summary');
  const connectionBody = document.createElement('div');
  connectionBody.className = 'connection-content';
  connection.append(connectionTitle, connectionBody);
  $('#source-bar').append(connection);
  for (const selector of ['#endpoint-line','#mantle-endpoint-line','#mantle-no-cris']) {
    const node = $(selector);
    if (node) connectionBody.append(node);
  }
  const guide = document.createElement('div');
  guide.className = 'compare-guide';
  const guideIntro = document.createElement('span');
  const guidePrice = document.createElement('span');
  const guideNote = document.createElement('a');
  guideNote.className = 'global-help';
  guideNote.href = 'https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html';
  guideNote.target = '_blank';
  guideNote.rel = 'noreferrer';
  guide.append(guideIntro, guidePrice, guideNote);
  // 機能列の凡例 (FEATURE-001)。中身と表示の有無は table-view.js が持つ。
  const featureLegend = $('#feature-legend');
  if (featureLegend) guide.append(featureLegend);
  $('#vp-origin .table-frame').before(guide);
  const pickers = new Map();
  const tableScrolls = new Map();
  const columnObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      const frame = entry.target.closest('.table-frame');
      frame?.style.setProperty('--measured-provider-width', `${entry.target.getBoundingClientRect().width}px`);
    }
  });
  function enhanceSelect(select) {
    let entry = pickers.get(select);
    if (!entry) {
      const details = document.createElement('details');
      details.className = 'multi-picker';
      const summary = document.createElement('summary');
      const menu = document.createElement('div');
      menu.className = 'multi-menu';
      details.append(summary, menu);
      select.before(details);
      select.hidden = true;
      const label = document.querySelector(`label[for="${select.id}"]`);
      // フォーカスを受けるのは summary なので、名前は summary に付ける (欄のラベル + 選択中の値)。
      summary.id = `${select.id}-summary`;
      if (label) { label.id = `${select.id}-label`; summary.setAttribute('aria-labelledby', `${label.id} ${summary.id}`); }
      details.addEventListener('toggle', () => {
        if (details.open) for (const value of pickers.values()) if (value.details !== details) value.details.open = false;
      });
      menu.addEventListener('change', event => {
        if (!event.target.matches('input')) return;
        const option = [...select.options].find(option => option.value === event.target.value);
        if (option) { option.selected = event.target.checked; select.dispatchEvent(new Event('change',{bubbles:true})); }
      });
      entry = {details, summary, menu, signature:''};
      pickers.set(select, entry);
    }
    const options = [...select.options];
    const signature = JSON.stringify(options.map(option => [option.value, option.textContent, option.selected])) + getLang();
    if (signature === entry.signature) return;
    entry.signature = signature;
    const selected = options.filter(option => option.selected);
    entry.summary.textContent = selected.length ? selected.map(option=>option.textContent).join(', ') : t('filter.all');
    const focused = entry.menu.contains(document.activeElement) ? document.activeElement.value : null;
    entry.menu.replaceChildren();
    for (const option of options) {
      const label = document.createElement('label');
      label.className = 'multi-option';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = option.value;
      checkbox.checked = option.selected;
      label.append(checkbox,document.createTextNode(option.textContent));
      entry.menu.append(label);
      if (focused === option.value) checkbox.focus();
    }
  }
  const write = (node, value) => { if(node && node.textContent !== value) node.textContent = value; };
  function decorate() {
    observer.disconnect();
    write(connectionTitle, t('source.connectionDetails'));
    write(guideIntro, t('table.guide.intro'));
    write(guidePrice, t('table.guide.price'));
    let priceSortHelp = guide.querySelector('.price-sort-help');
    if (!priceSortHelp) {
      priceSortHelp = document.createElement('span');
      priceSortHelp.className = 'price-sort-help';
      guide.append(priceSortHelp);
    }
    write(priceSortHelp, t('table.guide.priceSort'));
    write(guideNote, t('table.guide.globalHelp'));
    guide.hidden = $('#vp-origin .table-frame').hidden;
    for(const select of document.querySelectorAll('select[multiple]')) enhanceSelect(select);
    for (const grid of document.querySelectorAll('.detail-panel > .head-grid')) {
      const disclosure = document.createElement('details');
      disclosure.className = 'detail-connection';
      const summary = document.createElement('summary');
      disclosure.append(summary);
      grid.parentElement.append(disclosure);
      disclosure.append(grid);
    }
    for (const summary of document.querySelectorAll('.detail-connection > summary')) {
      write(summary, t('detail.connection'));
    }
    // A single profile can share the right-hand column with its price table.
    for (const panel of document.querySelectorAll('.lane-panel')) {
      const blocks = panel.querySelectorAll(':scope > .lane-block');
      const price = panel.querySelector(':scope > .detail-price');
      if (blocks.length === 1 && price) blocks[0].append(price);
    }
    for (const key of ['inRegion', 'geo', 'global']) {
      const cell = $(`.table-frame th[data-key="${key}"]`);
      if (cell) cell.dataset.description = t(`table.description.${key}`);
    }
    columnObserver.disconnect();
    for (const cell of document.querySelectorAll('#models-table th.sticky-provider,#regions-matrix th.sticky-1')) columnObserver.observe(cell);
    decorateOverview();
    for (const frame of document.querySelectorAll('#models-table, #regions-matrix')) {
      if (!tableScrolls.has(frame)) tableScrolls.set(frame, mountTableScroll(frame));
      tableScrolls.get(frame).update();
    }
    observer.observe($('#main'),{childList:true,subtree:true});
  }
  const observer = new MutationObserver(decorate);
  decorate();
  document.addEventListener('click',event=>{
    for(const entry of pickers.values()) if(!entry.details.contains(event.target)) entry.details.open=false;
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    for(const entry of pickers.values()) if(entry.details.open){entry.details.open=false;entry.summary.focus();}
  });
});
