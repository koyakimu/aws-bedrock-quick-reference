// Keep horizontal navigation reachable while reading long tables.
export function mountTableScroll(frame) {
  const wrapper = document.createElement('div');
  wrapper.className = 'table-scroll-wrapper';
  const controls = document.createElement('div');
  controls.className = 'table-scroll-controls';
  const label = document.createElement('label');
  label.htmlFor = `${frame.id}-scroll`;
  const left = document.createElement('button');
  const right = document.createElement('button');
  left.type = right.type = 'button';
  left.textContent = '←';
  right.textContent = '→';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.id = label.htmlFor;
  slider.min = '0';
  slider.step = '1';
  slider.value = '0';
  for (const control of [left, slider, right]) control.setAttribute('aria-controls', frame.id);
  controls.append(label, left, slider, right);
  frame.before(wrapper);
  wrapper.append(controls, frame);

  function sync() {
    const max = Math.max(0, frame.scrollWidth - frame.clientWidth);
    controls.hidden = frame.hidden || frame.clientWidth === 0 || max <= 1;
    slider.max = String(max);
    slider.value = String(frame.scrollLeft);
    left.disabled = frame.scrollLeft <= 1;
    right.disabled = frame.scrollLeft >= max - 1;
  }
  function move(value) {
    frame.scrollLeft = value;
    sync();
  }
  slider.addEventListener('input', () => move(Number(slider.value)));
  left.addEventListener('click', () => move(Math.max(0, frame.scrollLeft - frame.clientWidth / 2)));
  right.addEventListener('click', () => move(Math.min(Number(slider.max), frame.scrollLeft + frame.clientWidth / 2)));
  frame.addEventListener('scroll', sync, { passive: true });
  // 上部に固定したバーは、開いた詳細パネルと縦に重なる間だけ隠す (TABLE-001 AC-017)。
  // 重なっている間はパネルを読んでいるので、表の横移動は要らない。visibility で隠し、行の高さは動かさない。
  function syncDetailOverlap() {
    if (controls.hidden) {
      controls.classList.remove('over-detail');
      return;
    }
    const bar = controls.getBoundingClientRect();
    const covering = [...frame.querySelectorAll('.detail-panel')].some((panel) => overlapsVertically(bar, panel.getBoundingClientRect()));
    controls.classList.toggle('over-detail', covering);
  }
  window.addEventListener('scroll', syncDetailOverlap, { passive: true });
  window.addEventListener('resize', syncDetailOverlap, { passive: true });
  const observer = new ResizeObserver(sync);
  let observedTable;
  function update() {
    const en = document.documentElement.lang === 'en';
    const text = en ? 'Scroll table horizontally' : '表を左右に移動';
    if (label.textContent !== text) label.textContent = text;
    left.setAttribute('aria-label', en ? 'Scroll left' : '表を左に移動');
    right.setAttribute('aria-label', en ? 'Scroll right' : '表を右に移動');
    const table = frame.querySelector('table');
    if (table !== observedTable) {
      observer.disconnect();
      observer.observe(frame);
      if (table) observer.observe(table);
      observedTable = table;
    }
    sync();
    syncDetailOverlap();
  }
  update();
  return { update };
}

/** 2 つの矩形が縦方向に重なるか (高さ 0 の矩形は重ならない)。 */
export function overlapsVertically(a, b) {
  return a.bottom > a.top && b.bottom > b.top && a.top < b.bottom && b.top < a.bottom;
}
