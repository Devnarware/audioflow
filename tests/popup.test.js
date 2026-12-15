// Exercise the real popup event handlers and worker together. The DOM adapter
// checks IDs and control state against popup.html, not layout or native focus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { controls, Option } from './controls.js';
import { lab } from './lab.js';
import { delays } from '../extension/shared/settings.js';

const asset = name => readFileSync(new URL('../extension/popup/' + name, import.meta.url), 'utf8');
const html = asset('popup.html');
const js = asset('popup.js').replace(/^import .*$/m, '');
const flush = () => new Promise(resolve => setImmediate(resolve));

class MapStorage extends Map {
  getItem(key) { return this.get(key) ?? null; }
  setItem(key, value) { this.set(key, String(value)); }
}

async function open(l, localStorage = new MapStorage()) {
  const { document, nodes, radios } = controls(html);
  const actions = [];
  const runtime = {
    id: l.api.runtime.id,
    onMessage: { addListener(fn) { this.emit = fn; } },
    async sendMessage(message) {
      if (message.type !== 'get') actions.push(message.type);
      return l.popup(structuredClone(message));
    }
  };
  l.api.runtime.sendMessage = async message => runtime.onMessage.emit(message, { id: runtime.id });
  vm.runInNewContext(js, {
    document, chrome: { runtime }, delays, localStorage,
    Option
  });
  await flush();
  assert.equal(nodes.enabled.disabled, false);
  return { nodes, radios, actions, runtime };
}

test('music sites need no setup and automatic playback needs no popup actions', async () => {
  for (const host of ['music.youtube.com', 'open.spotify.com']) {
    const l = await lab();
    const [music] = l.page(1, 1, host);
    const [other] = l.page(2);
    const { nodes, actions } = await open(l);
    assert.equal(nodes.tabAction.hidden, true);
    music.start();
    await flush();
    assert.equal(nodes.state.textContent, 'Music playing');
    other.start();
    await flush();
    assert.equal(nodes.state.textContent, 'Music paused');
    assert.equal(nodes.cancel.hidden, false);
    other.stop();
    await flush();
    assert.equal(nodes.state.textContent, 'Music playing');
    assert.ok(!music.paused);
    assert.deepEqual(actions, []);
  }
});

test('one action marks or unmarks a generic tab and updates the accessible state', async () => {
  const l = await lab({ active: 3 });
  l.page(3);
  const { nodes, actions } = await open(l);
  assert.equal(nodes.tabAction.hidden, false);
  await nodes.mark.fire('click');
  assert.equal(nodes.mark['aria-pressed'], 'true');
  assert.equal((await l.popup()).marked, true);
  await nodes.mark.fire('click');
  assert.equal(nodes.mark['aria-pressed'], 'false');
  assert.deepEqual(actions, ['mark', 'mark']);
});

test('keep paused is a single action and does not disable future auto-resume', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  music.start();
  lesson.start();
  const { nodes, actions } = await open(l);
  await nodes.cancel.fire('click');
  lesson.stop();
  await flush();
  assert.ok(music.paused && nodes.cancel.hidden);
  assert.equal((await l.popup()).settings.autoResume, true);
  music.start();
  lesson.start();
  await flush();
  lesson.stop();
  await flush();
  assert.ok(!music.paused);
  assert.deepEqual(actions, ['cancel']);
});

test('choosing Never or a delay takes one selection and survives a worker restart', async () => {
  const l = await lab({ delay: null });
  const { nodes, actions } = await open(l);
  assert.equal(nodes.delay.value, '1000');
  assert.deepEqual(nodes.delay.options, delays.map(String));
  await nodes.delay.fire('change', { value: 'never' });
  assert.equal((await l.popup()).settings.autoResume, false);
  await nodes.delay.fire('change', { value: '500' });
  await l.boot();
  const view = await l.popup();
  assert.equal(view.settings.autoResume, true);
  assert.equal(view.settings.delay, 500);
  assert.deepEqual(actions, ['set', 'set']);
});

test('master toggle and mode hide controls that have no effect', async () => {
  const l = await lab();
  const { nodes, radios, actions } = await open(l);
  assert.equal(nodes.mark.disabled, true);
  await radios[1].fire('change');
  assert.ok(nodes.resumeSettings.hidden && nodes.tabAction.hidden);
  assert.equal((await l.popup()).settings.mode, 'exclusive');
  await nodes.enabled.fire('change', { checked: false });
  assert.ok(nodes.settings.hidden);
  await nodes.enabled.fire('change', { checked: true });
  assert.ok(!nodes.settings.hidden && radios[1].checked);
  assert.deepEqual(actions, ['set', 'set', 'set']);
});

test('turning off a site updates the summary and removes its player from playback rules', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  const { nodes } = await open(l);
  await nodes.youtube.fire('change', { checked: false });
  assert.equal(nodes.sourceCount.textContent, '2 of 3 on');
  music.start();
  lesson.start();
  await flush();
  assert.ok(!music.paused);
  assert.equal((await l.popup()).music, 0);
});

test('a stale mark cannot affect a replacement document', async () => {
  const l = await lab({ active: 3 });
  l.page(3);
  const { nodes } = await open(l);
  l.api.runtime.sendMessage = async () => {};
  l.api.tabs.onRemoved.emit(3);
  await nodes.mark.fire('click');
  assert.ok(nodes.mark.disabled);
  assert.match(nodes.error.textContent, /tab changed/);
  assert.equal((await l.popup()).marked, false);
});

test('a failed settings write restores the previous toggle and shows a dismissible warning', async () => {
  const l = await lab();
  const { nodes, runtime } = await open(l);
  runtime.sendMessage = async () => { throw new Error('offline'); };
  await nodes.enabled.fire('change', { checked: false });
  assert.ok(nodes.enabled.checked && !nodes.warning.hidden);
  await nodes.dismiss.fire('click');
  assert.ok(nodes.warning.hidden);
});

test('SoundCloud is enabled by default and can be switched off from Music sites', async () => {
  const l = await lab();
  const [music] = l.page(1, 1, 'soundcloud.com');
  const [lesson] = l.page(3);
  const { nodes } = await open(l);
  assert.equal(nodes.soundcloud.checked, true);
  assert.equal(nodes.sourceCount.textContent, '3 of 3 on');
  music.start();
  lesson.start();
  await flush();
  assert.ok(music.paused);
  await nodes.soundcloud.fire('change', {checked: false});
  assert.equal(nodes.sourceCount.textContent, '2 of 3 on');
});

test('dark is the default and theme choices survive reopening without playback changes', async () => {
  const l = await lab();
  const storage = new MapStorage();
  const first = await open(l, storage);
  assert.equal(first.nodes.popup.dataset.theme, 'dark');
  assert.equal(first.nodes.theme['aria-label'], 'Switch to light mode');
  await first.nodes.theme.fire('click');
  assert.equal(first.nodes.popup.dataset.theme, 'light');
  assert.equal(first.nodes.theme.title, 'Switch to dark mode');
  assert.deepEqual(first.actions, []);

  await l.boot();
  const next = await open(l, storage);
  assert.equal(next.nodes.popup.dataset.theme, 'light');
  await next.nodes.enabled.fire('change', { checked: false });
  assert.equal(next.nodes.popup.dataset.theme, 'light');
  await next.nodes.theme.fire('click');
  assert.equal(next.nodes.theme['aria-label'], 'Switch to light mode');
  assert.deepEqual(next.actions, ['set']);
  const last = await open(l, storage);
  assert.equal(last.nodes.popup.dataset.theme, 'dark');
  assert.equal(last.nodes.enabled.checked, false);
});

test('unavailable theme storage still permits temporary switching', async () => {
  const blocked = () => { throw new Error('Storage unavailable'); };
  const { nodes } = await open(await lab(), { getItem: blocked, setItem: blocked });
  assert.equal(nodes.popup.dataset.theme, 'dark');
  await nodes.theme.fire('click');
  assert.equal(nodes.popup.dataset.theme, 'light');
  assert.equal(nodes.warning.hidden, false);
  assert.match(nodes.error.textContent, /couldn’t save/);
});
