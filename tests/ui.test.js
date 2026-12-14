import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../extension/popup/popup.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/popup/popup.html', import.meta.url), 'utf8');
const themes = [...css.matchAll(/:root\s*\{([^}]+)\}/g)].map(([,block]) =>
  Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]+)/gi)].map(([,k,v]) => [k,v])));

function luminance(color) {
  let hex = color.slice(1);
  if (hex.length === 3) hex = [...hex].map(ch => ch + ch).join('');
  return hex.match(/../g).reduce((sum, channel, i) => {
    const c = parseInt(channel, 16) / 255;
    const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return sum + [0.2126, 0.7152, 0.0722][i] * linear;
  }, 0);
}

for (const [i, name] of ['light', 'dark'].entries()) {
  test(name + ' theme contrast for text, controls and status indicators', () => {
    const palette = { ...themes[0], ...themes[i], white: '#ffffff' };
    function contrast(a, b, threshold) {
      const [low, high] = [luminance(palette[a]), luminance(palette[b])].sort((x,y) => x-y);
      const ratio = (high + 0.05) / (low + 0.05);
      assert.ok(ratio >= threshold, a + ' on ' + b + ' = ' + ratio.toFixed(2));
    }
    for (const background of ['bg', 'soft', 'tint']) {
      for (const text of ['muted', 'ink', 'accent']) contrast(text, background, 4.5);
    }
    contrast('accent', 'selected', 4.5);
    contrast('warn', 'warm', 4.5);
    contrast('good', 'soft', 3);
    for (const color of ['track','on']) {
      contrast(color, 'bg', 3);
      contrast('white', color, 3);
    }
  });
}
test('native controls have labels, a keyboard focus treatment and motion preferences', () => {
  const labels = [...html.matchAll(/<label\b[^>]*>([\s\S]+?)<\/label>/g)].map(m => m[1]);
  assert.equal(labels.length, html.match(/<(input|select)\b/g).length);
  for (const label of labels) {
    assert.match(label, /<(input|select)\b/);
    assert.ok(label.replace(/<[^>]*>/g,'').trim() || label.includes('aria-label='));
  }
  assert.match(html, /role="status"/);
  assert.match(html, /role="alert"/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /forced-colors: active/);
  assert.match(css, /prefers-reduced-motion: no-preference/);
});
