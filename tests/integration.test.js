import test from 'node:test';
import assert from 'node:assert/strict';
import { lab, storage } from './lab.js';

test('transport sends ordered real observer commands to two players and resumes after close', async () => {
  const l = await lab();
  const [a, b] = l.page(1, 2);
  const [tutorial] = l.page(3);
  a.start();
  b.start();
  tutorial.start();
  assert.equal((await l.popup()).pending, 2);
  assert.ok(a.paused && b.paused);
  a.emit('pause');
  b.emit('pause');
  l.pages.delete(3);
  l.api.tabs.onRemoved.emit(3);
  assert.equal((await l.popup()).music, 2);
  assert.ok(!a.paused && !b.paused);
  assert.deepEqual(l.calls, ['pause', 'pause', 'resume', 'resume']);
});

test('a quiet-time probe sees a changed track even without an event', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [tutorial] = l.page(3);
  music.start();
  tutorial.start();
  assert.equal((await l.popup()).pending, 1);
  music.currentSrc = 'blob:different';
  tutorial.stop();
  assert.equal((await l.popup()).pending, 0);
  assert.equal(music.paused, true);
  assert.deepEqual(l.calls, ['pause']);
});

test('worker restart during playback restores actual holds and saved settings', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [tutorial] = l.page(3);
  music.start();
  tutorial.start();
  assert.equal((await l.popup()).pending, 1);
  await l.boot();
  const view = await l.popup();
  assert.equal(view.settings.delay, 0);
  assert.equal(view.pending, 1);
  tutorial.stop();
  await l.popup();
  assert.equal(music.paused, false);
  assert.deepEqual(l.calls, ['pause', 'resume']);
});

test('a fresh session cannot restore a paused element from previous browser state', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [tutorial] = l.page(3);
  music.start();
  tutorial.start();
  await l.popup();
  l.api.storage.session = storage();
  await l.boot();
  music.emit('pause');
  tutorial.stop();
  assert.equal((await l.popup()).pending, 0);
  assert.ok(music.paused);
  assert.deepEqual(l.calls, ['pause']);
});

test('autoplay rejection is visible and spent once', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [tutorial] = l.page(3);
  music.start();
  tutorial.start();
  await l.popup();
  music.block = true;
  tutorial.stop();
  await l.popup();
  const view = await l.popup();
  assert.equal(view.problem, 'resume');
  assert.equal(view.pending, 0);
  assert.equal(music.paused, true);
  assert.deepEqual(l.calls, ['pause', 'resume']);
});

test('a lost foreground document on restart cancels ambiguous ownership', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [tutorial] = l.page(3);
  music.start();
  tutorial.start();
  await l.popup();
  l.pages.get(3).lost = true;
  await l.boot();
  const view = await l.popup();
  assert.equal(view.problem, 'sync');
  assert.equal(view.pending, 0);
  assert.equal(music.paused, true);
});

test('storage persists preferences but never serializes page or track URLs', async () => {
  const l = await lab();
  const [music] = l.page(1);
  l.page(3);
  music.start();
  await l.set('enabled', false);
  assert.equal(l.api.storage.local.values.settings.enabled, false);
  assert.doesNotMatch(JSON.stringify(l.api.storage.session.values), /blob:|https?:|youtube\.com|example\.org/);
  assert.deepEqual(Object.keys(l.api.storage.local.values), ['settings']);
});

test('rapid deliberate replay wins over the old player, unlike an untrusted event', async () => {
  for (const isTrusted of [true, false]) {
    const l = await lab();
    await l.set('mode', 'exclusive');
    const [first] = l.page(1);
    const [second] = l.page(3);
    first.start();
    second.start();
    await l.popup();
    first.ownerDocument.listeners.click({ isTrusted });
    first.start();
    await l.popup();
    assert.equal(second.paused, isTrusted);
    assert.equal(first.paused, !isTrusted);
  }
});

test('a failed pause can recover on the next lesson without reloading', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  music.resist = true;
  music.start();
  lesson.start();
  assert.equal((await l.popup()).problem, 'pause');
  music.resist = false;
  lesson.stop();
  lesson.start();
  const view = await l.popup();
  assert.equal(view.problem, null);
  assert.equal(view.pending, 1);
  assert.deepEqual(l.calls, ['pause', 'pause']);
});

test('a lesson entering back-forward cache releases its music hold', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  music.start();
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  const page = l.pages.get(3);
  page.sender.documentLifecycle = 'cached';
  page.window.listeners.pagehide({ persisted: true });
  assert.equal((await l.popup()).foreground, 0);
  assert.equal(music.paused, false);
});

test('switching from a paused YouTube Music player to Spotify cancels the old hold', async () => {
  const l = await lab();
  const [youtube] = l.page(1);
  const [spotify] = l.page(2, 1, 'open.spotify.com');
  const [lesson] = l.page(3);
  youtube.start();
  lesson.start();
  await l.popup();
  spotify.start();
  assert.equal((await l.popup()).pending, 1);
  lesson.stop();
  assert.equal((await l.popup()).music, 1);
  assert.ok(youtube.paused && !spotify.paused);
});

test('actual timer waits through a brief stop and restarts after sustained silence', async () => {
  const l = await lab({ delay: 500 });
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  music.start();
  lesson.start();
  await l.popup();
  lesson.stop();
  await l.popup();
  lesson.start();
  await l.popup();
  await new Promise(resolve => setTimeout(resolve, 550));
  assert.ok(music.paused);
  lesson.stop();
  await l.popup();
  assert.ok(music.paused);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(music.paused, false);
  assert.deepEqual(l.calls, ['pause', 'resume']);
});

test('manually restarting music does not trigger a second pause in the same lesson', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(3);
  music.start();
  lesson.start();
  await l.popup();
  music.start();
  assert.equal((await l.popup()).pending, 0);
  lesson.stop();
  await l.popup();
  assert.deepEqual(l.calls, ['pause']);
});

test('resume rechecks player tabs but skips unrelated empty pages', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(2);
  for (let i = 3; i <= 22; i++) l.page(i, 0);
  music.start();
  lesson.start();
  await l.popup();
  const probes = [];
  const send = l.api.tabs.sendMessage;
  l.api.tabs.sendMessage = (tab, message, options) => {
    if (message.type === 'probe') probes.push(tab);
    return send(tab, message, options);
  };
  lesson.stop();
  await l.popup();
  assert.equal(music.paused, false);
  assert.deepEqual(probes.sort(), [1, 2]);
});

test('rapid cycles never create extra resumes or restart manually paused music', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(2);
  const [other] = l.page(3);
  let interruptions = 0;
  for (let i = 0; i < 100; i++) {
    const manuallyPaused = i % 4 === 0;
    if (manuallyPaused) music.stop();
    else { music.start(); interruptions++; }
    lesson.start();
    other.start();
    assert.equal((await l.popup()).pending, manuallyPaused ? 0 : 1);
    lesson.stop();
    await l.popup();
    assert.equal(music.paused, true);
    other.stop();
    assert.equal((await l.popup()).pending, 0);
    assert.equal(music.paused, manuallyPaused);
  }
  assert.equal(l.calls.length, 2 * interruptions);
  assert.ok(l.calls.every((command, i) => command === (i % 2 ? 'resume' : 'pause')));
});

test('ordinary music playback does not install keyboard or click observers', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [lesson] = l.page(2);
  music.start();
  lesson.start();
  await l.popup();
  for (const element of [music, lesson]) {
    assert.equal(element.ownerDocument.listeners.click, undefined);
    assert.equal(element.ownerDocument.listeners.keydown, undefined);
  }
});

test('marking a video after leaving one-at-a-time mode does not show an old music pause', async () => {
  const l = await lab({ active: 3 });
  const [music] = l.page(1);
  const [video] = l.page(3);
  await l.set('mode', 'exclusive');
  video.start();
  music.start();
  await l.popup();
  assert.equal(video.paused, true);
  await l.set('mode', 'smart');
  music.stop();
  const view = await l.popup({type: 'mark', tab: 3, doc: 'page3', marked: true});
  assert.equal(view.marked, true);
  assert.equal(view.paused, 0);
  assert.equal(view.pending, 0);
  assert.ok(video.paused);
});

test('a cancelled music hold still shows the paused song until playback changes', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [video] = l.page(3);
  music.start();
  video.start();
  const cancelled = await l.popup({type: 'cancel'});
  assert.equal(cancelled.paused, 1);
  assert.equal(cancelled.pending, 0);
  video.stop();
  music.start();
  assert.equal((await l.popup()).paused, 0);
});

test('SoundCloud media pauses during a lesson and resumes after it stops', async () => {
  const l = await lab();
  const [music] = l.page(1, 1, 'soundcloud.com');
  const [lesson] = l.page(3);
  music.start();
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  assert.equal(music.paused, true);
  lesson.stop();
  await l.popup();
  assert.equal(music.paused, false);
  assert.deepEqual(l.calls, ['pause', 'resume']);
});

test('exclusive re-pauses automatic restarts, caps a retry storm and honors a fresh click', async () => {
  const l = await lab();
  await l.set('mode', 'exclusive');
  const [music] = l.page(1);
  const [video] = l.page(2);
  music.start();
  video.start();
  await l.popup();
  assert.ok(music.paused && !video.paused);
  for (let n = 0; n < 2; n++) {
    music.start();
    await l.popup();
    assert.ok(music.paused && !video.paused);
  }
  music.start();
  assert.equal((await l.popup()).problem, 'pause');
  for (let i = 0; i < 10; i++) {
    music.stop();
    music.start();
    await l.popup();
  }
  assert.deepEqual(l.calls, ['pause', 'pause', 'pause']);
  music.stop();
  music.ownerDocument.listeners.click({ isTrusted: true });
  music.start();
  const view = await l.popup();
  assert.ok(!music.paused && video.paused);
  assert.equal(view.problem, null);
  assert.equal(view.pending, 0);
});

test('exclusive gives a deliberate unmute priority over music, but ignores autoplay', async () => {
  for (const mutedBy of ['muted', 'volume']) {
    for (const intent of [true, false]) {
      const l = await lab();
      await l.set('mode', 'exclusive');
      const [music] = l.page(1);
      const [video] = l.page(2, 1, 'x.com');
      const { userActivation } = l.pages.get(2);
      userActivation.isActive = false;
      music.start();
      video[mutedBy] = mutedBy === 'muted' ? true : 0;
      video.start();
      await l.popup();
      assert.deepEqual(l.calls, []);
      userActivation.isActive = intent;
      video[mutedBy] = mutedBy === 'muted' ? false : 0.6;
      video.emit('volumechange');
      await l.popup();
      assert.equal(music.paused, intent);
      assert.equal(video.paused, !intent);
      assert.deepEqual(l.calls, ['pause']);
    }
  }
});

test('detached players release idle entries, rejoin on replay and keep valid resume holds', async () => {
  const l = await lab();
  const [example] = l.page(1);
  const [video] = l.page(2);
  const doc = example.ownerDocument;
  function newAudio() {
    const el = new example.constructor();
    const listeners = {};
    el.isConnected = false;
    el.ownerDocument = doc;
    el.addEventListener = (name, fn) => { listeners[name] = fn; };
    el.removeEventListener = name => { delete listeners[name]; };
    el.emit = type => listeners[type]?.({ type, target: el, currentTarget: el, isTrusted: true });
    // The MAIN hook fires before the original play(), while paused is still true.
    doc.listeners.__af_media__({ relatedTarget: el });
    return el;
  }
  const tracked = () => l.api.storage.session.values.playback.frames.find(f => f.tab === 1).players;
  const first = newAudio();
  first.start();
  assert.equal((await l.popup()).music, 1);
  const original = tracked().find(p => p.started);
  first.stop();
  for (let i = 0; i < 100; ++i) {
    const el = newAudio();
    el.start();
    if (i % 2) el.ended = true;
    el.stop();
  }
  await l.popup();
  assert.equal(tracked().length, 1, 'only the connected example remains');
  first.start();
  await l.popup();
  assert.ok(tracked().find(p => p.id === original.id).run > original.run);
  video.start();
  assert.equal((await l.popup()).pending, 1);
  assert.ok(first.paused);
  video.stop();
  assert.equal((await l.popup()).music, 1);
  assert.equal(first.paused, false);
});

test('startup retries a failed storage read without overwriting user preferences', async () => {
  const l = await lab();
  await l.set('enabled', false);
  const store = l.api.storage.local;
  const read = store.get;
  let offline = true;
  store.get = key => offline ? Promise.reject(new Error('test storage outage')) : read(key);
  await l.boot();
  assert.equal((await l.popup()).error, true);
  offline = false;
  const result = await l.popup();
  assert.equal(result.settings.enabled, false);
  assert.equal(result.settings.delay, 0);
  assert.deepEqual(l.calls, []);
});

test('a single failed session read recovers queued media reports and saved holds', async () => {
  const l = await lab();
  const [music] = l.page(1);
  const [video] = l.page(2);
  music.start();
  video.start();
  assert.equal((await l.popup()).pending, 1);
  const store = l.api.storage.session;
  const read = store.get;
  store.get = async () => {
    store.get = read;
    throw new Error('test interrupted session read');
  };
  await l.boot();
  video.stop();
  const view = await l.popup();
  assert.equal(view.pending, 0);
  assert.equal(view.music, 1);
  assert.deepEqual(l.calls, ['pause', 'resume']);
});

test('exclusive handles a muted Spotify control and a delayed site replay', async () => {
  const l = await lab();
  await l.set('mode', 'exclusive');
  const [music] = l.page(1);
  let muted = true;
  let playing = true;
  const button = {
    getAttribute: name => name === 'aria-label' ? (playing ? 'Pause' : 'Play') : null,
    click() { playing = !playing; site.notify(); }
  };
  const site = {
    path: '/', buttons: () => [button],
    query(selector) {
      if (selector.includes('widget')) return { getAttribute: () => '/track/current' };
      return selector.includes('volume-bar') && muted ? {} : null;
    }
  };
  l.page(2, 0, 'open.spotify.com', site);
  music.start();
  assert.equal((await l.popup()).music, 1);
  muted = false;
  site.notify();
  await l.popup();
  assert.ok(music.paused && playing);
  music.ownerDocument.listeners.click({ isTrusted: true });
  music.start();
  await l.popup();
  assert.ok(!music.paused && !playing);
  // The browser can still indicate activation from an earlier click.
  await new Promise(resolve => setTimeout(resolve, 850));
  playing = true;
  site.notify();
  await l.popup();
  assert.ok(!music.paused && !playing);
  assert.deepEqual(l.calls, ['pause', 'pause', 'pause']);
});
