import { afterEach, expect, it, vi } from 'vitest';
import { mountTableScroll } from '../src/scripts/table-scroll.js';
import { setLang } from '../src/scripts/i18n.js';

afterEach(() => { vi.unstubAllGlobals(); setLang('ja', { persist: false }); });

it('buttons, slider and native scrolling stay synchronized; fitting and hidden tables omit controls', () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  setLang('ja', { persist: false });
  document.body.innerHTML = '<div id="models-table"><table></table></div>';
  const frame = document.querySelector('#models-table');
  Object.defineProperties(frame, {
    clientWidth: { value: 800, configurable: true },
    scrollWidth: { value: 1600, configurable: true },
  });
  const view = mountTableScroll(frame);
  const controls = document.querySelector('.table-scroll-controls');
  const [left, right] = controls.querySelectorAll('button');
  const slider = controls.querySelector('input');
  expect(controls.hidden).toBe(false);
  expect(left.disabled).toBe(true);
  right.click();
  expect(frame.scrollLeft).toBe(400);
  expect(slider.value).toBe('400');
  slider.value = '800';
  slider.dispatchEvent(new Event('input'));
  expect(frame.scrollLeft).toBe(800);
  expect(right.disabled).toBe(true);
  left.click();
  expect(frame.scrollLeft).toBe(400);
  frame.scrollLeft = 0;
  frame.dispatchEvent(new Event('scroll'));
  expect(slider.value).toBe('0');
  expect(left.disabled).toBe(true);
  frame.hidden = true;
  view.update();
  expect(controls.hidden).toBe(true);
  frame.hidden = false;
  setLang('en', { persist: false });
  view.update();
  expect(left.getAttribute('aria-label')).toBe('Scroll left');
  Object.defineProperty(frame, 'scrollWidth', { value: 800 });
  view.update();
  expect(controls.hidden).toBe(true);
});

// TABLE-001 AC-017: 上部に固定したバーは、開いた詳細パネルと縦に重なる間だけ隠す。
it('hides the sticky controls while they overlap an open detail panel, and shows them again once scrolled away', () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  setLang('ja', { persist: false });
  document.body.innerHTML =
    '<div id="models-table"><table><tbody><tr class="detail-row"><td><div class="detail-panel"></div></td></tr></tbody></table></div>';
  const frame = document.querySelector('#models-table');
  Object.defineProperties(frame, {
    clientWidth: { value: 800, configurable: true },
    scrollWidth: { value: 1600, configurable: true },
  });
  const panel = frame.querySelector('.detail-panel');
  let panelTop = 20;
  panel.getBoundingClientRect = () => ({ top: panelTop, bottom: panelTop + 600 });
  mountTableScroll(frame);
  const controls = document.querySelector('.table-scroll-controls');
  controls.getBoundingClientRect = () => ({ top: 0, bottom: 58 });
  window.dispatchEvent(new Event('scroll'));
  expect(controls.classList.contains('over-detail')).toBe(true);
  // パネルの上端がバーより下に来たら (行を読んでいる間は) バーを出す。
  panelTop = 300;
  window.dispatchEvent(new Event('scroll'));
  expect(controls.classList.contains('over-detail')).toBe(false);
  // パネルが上に抜けきったときも出す。
  panelTop = -700;
  window.dispatchEvent(new Event('scroll'));
  expect(controls.classList.contains('over-detail')).toBe(false);
});
