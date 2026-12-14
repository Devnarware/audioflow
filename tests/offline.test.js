// Smoke-test the generated file, including the exact inline code and simulated
// message bus. Audio clocks/DOM are doubles. Real decoding requires a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controls, Option } from './controls.js';

class Player {
  constructor(ownerDocument) {
    Object.assign(this, { ownerDocument, readyState: 4, isConnected: true, paused: true,
      muted: false, volume: 1, currentTime: 0, ended: false });
  }
  get currentSrc() { return this.src; }
  getAttribute() { return this.src; }
  emit(type) { this.ownerDocument.listeners[type]({ target: this, isTrusted: true, type }); }
  async play() {
    assert.match(this.src, /^blob:/);
    this.paused = false;
    this.emit('playing');
    this.clock = setInterval(() => this.currentTime += 0.02, 20);
  }
  pause() {
    if (this.paused) return;
    clearInterval(this.clock);
    this.paused = true;
    this.emit('pause');
  }
}

test('offline build runs the pause, delay, resume and cleanup path using simulated media clocks', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'audioflow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'test.html');
  execFileSync(process.execPath, ['scripts/check.mjs', output]);
  const script = html => html.match(/<script>([\s\S]+?)<\/script>/)[1];
  const html = readFileSync(output, 'utf8');
  assert.doesNotMatch(html, /<(?:link|script|iframe)[^>]+(?:src|href)=/);
  const parent = { addEventListener() {} };
  const players = [];
  const elements = { run: {}, result: {} };
  for (const key of ['music','lesson','popup']) {
    elements[key] = {
      addEventListener(name, fn) { this.ready = fn; },
      set srcdoc(markup) {
        const window = { top: parent, name: key === 'music' ? '1' : '2', addEventListener() {} };
        const document = controls(markup).document;
        this.contentDocument = document;
        if (key !== 'popup') {
          const player = new Player(document);
          players.push(player);
          document.querySelector = () => player;
          document.querySelectorAll = () => [player];
          document.listeners = {};
          document.addEventListener = (type, fn) => { document.listeners[type] = fn; };
        }
        vm.runInNewContext(script(markup), { window, document, parent, Option, console, performance,
          navigator: {}, HTMLMediaElement: Player, MutationObserver: class { observe() {} } });
        this.ready();
      }
    };
  }
  t.after(() => players.forEach(p => { clearInterval(p.clock); URL.revokeObjectURL(p.src); }));
  vm.runInNewContext(script(html), { document: {getElementById: id => elements[id]}, window: parent,
    URL, Blob, performance, console, structuredClone, setTimeout, clearTimeout, ResizeObserver: class { observe() {} } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof elements.run.onclick, 'function', elements.result.textContent);
  await elements.run.onclick();
  assert.match(elements.result.textContent, /^Passed/);
  assert.equal(players.length, 2);
  assert.ok(players.every(p => p.paused));
});
