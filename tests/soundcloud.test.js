import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { lab } from './lab.js';

const hook = readFileSync(new URL('../extension/content/media_hook.js', import.meta.url), 'utf8');

function soundCloudSite({ asyncDelay = 0, href = '/artist/track', title = 'Track', labelPlay = 'Play current', labelPause = 'Pause current' } = {}) {
  const site = {
    path: '/artist/track',
    playing: false,
    disabled: false,
    muted: false,
    href,
    title,
    clicks: 0,
    buttons: () => [],
    play() { site.playing = true; site.notify(); },
    changeTrack(nextHref) { site.href = nextHref; site.notify(); }
  };
  const button = {
    disabled: false,
    classList: { contains: name => name === 'playing' ? site.playing : name === 'disabled' ? site.disabled : false },
    getAttribute: key => {
      if (key === 'aria-label') return site.playing ? labelPause : labelPlay;
      return null;
    },
    click() {
      site.clicks++;
      const flip = () => { site.playing = !site.playing; site.notify(); };
      if (asyncDelay) setTimeout(flip, asyncDelay);
      else flip();
    }
  };
  const link = {
    getAttribute: key => key === 'href' ? site.href : key === 'title' ? site.title : null,
    get textContent() { return site.title; }
  };
  const bar = {
    querySelector(selector) {
      if (selector.includes('playControls__play')) return button;
      if (selector.includes('playbackSoundBadge__titleLink')) return site.href !== null ? link : null;
      if (selector.includes('playbackSoundBadge__title')) return site.title ? link : null;
      if (selector.includes('volume.muted')) return site.muted ? {} : null;
      return null;
    }
  };
  site.query = selector => selector.includes('playControls') ? bar : null;
  return site;
}

test('SoundCloud bottom player pauses and resumes even when UI updates asynchronously (>120ms)', async () => {
  const l = await lab();
  const site = soundCloudSite({ asyncDelay: 180 });
  l.page(1, 0, 'soundcloud.com', site);
  const [lesson] = l.page(3);
  site.play();
  assert.equal((await l.popup()).music, 1);
  lesson.start();
  // Wait long enough for toggleControl's async reactive confirmation.
  await new Promise(resolve => setTimeout(resolve, 260));
  const during = await l.popup();
  assert.equal(during.pending, 1);
  assert.equal(during.problem, null);
  assert.equal(site.playing, false);
  lesson.stop();
  await new Promise(resolve => setTimeout(resolve, 260));
  const after = await l.popup();
  assert.equal(after.music, 1);
  assert.equal(after.problem, null);
  assert.equal(site.playing, true);
  assert.equal(site.clicks, 2);
});

test('SoundCloud ignores .disabled button, detects mute, and handles non-English aria-labels via .playing class', async () => {
  const l = await lab();
  const site = soundCloudSite({ labelPlay: 'Reproducir', labelPause: 'Pausar' });
  site.disabled = true;
  l.page(1, 0, 'www.soundcloud.com', site);
  const [lesson] = l.page(3);
  site.play();
  assert.equal((await l.popup()).music, 0);
  site.disabled = false;
  site.notify();
  assert.equal((await l.popup()).music, 1);
  site.muted = true;
  site.notify();
  assert.equal((await l.popup()).silentMusic, true);
  lesson.start();
  assert.equal(site.playing, true);
  lesson.stop();
  site.muted = false;
  site.notify();
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  assert.equal(site.playing, false);
  site.changeTrack('/artist/next');
  lesson.stop();
  assert.equal((await l.popup()).pending, 0);
  assert.equal(site.playing, false);
});

test('SoundCloud muted DOM <video> ad does not suppress bottom player control', async () => {
  const l = await lab();
  const site = soundCloudSite();
  const [adVideo] = l.page(1, 1, 'soundcloud.com', site);
  const [lesson] = l.page(3);
  adVideo.muted = true;
  adVideo.start();
  site.play();
  assert.equal((await l.popup()).music, 1);
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  assert.equal(site.playing, false);
  lesson.stop();
  assert.equal((await l.popup()).music, 1);
  assert.equal(site.playing, true);
});

test('media_hook exposes detached HTMLMediaElement via __af_media__ without disturbing connected media', async () => {
  const events = [];
  class FakeMedia {
    constructor(isConnected) { this.isConnected = isConnected; }
    play() { return Promise.resolve('played'); }
  }
  class FakeMouseEvent {
    constructor(type, init) { this.type = type; this.relatedTarget = init.relatedTarget; }
  }
  const fakeDoc = { dispatchEvent(ev) { events.push(ev); } };
  vm.runInNewContext(hook, {
    HTMLMediaElement: FakeMedia,
    MouseEvent: FakeMouseEvent,
    Node: { prototype: {} },
    EventTarget: { prototype: { dispatchEvent: fakeDoc.dispatchEvent } },
    document: fakeDoc
  });
  const connected = new FakeMedia(true);
  const detached = new FakeMedia(false);
  assert.equal(await connected.play(), 'played');
  assert.equal(events.length, 0);
  assert.equal(await detached.play(), 'played');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, '__af_media__');
  assert.equal(events[0].relatedTarget, detached);
});

test('detached audio works on m.soundcloud.com and does not steal exclusive replay gesture from SoundCloud bar', async () => {
  // 1. Mobile SoundCloud without .playControls controls detached <audio> directly.
  const l = await lab();
  const [mHook] = l.page(1, 1, 'm.soundcloud.com');
  const [lesson] = l.page(3);
  const mDoc = mHook.ownerDocument;
  const mobileAudio = Object.assign(Object.create(Object.getPrototypeOf(mHook)), {
    isConnected: false, ownerDocument: mDoc, paused: true, readyState: 4,
    muted: false, volume: 0.8, ended: false, currentSrc: 'blob:msc', srcObject: null,
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    getAttribute() { return this.currentSrc; },
    pause() { this.paused = true; this.listeners.pause?.({ target: this, type: 'pause', isTrusted: true, currentTarget: this }); },
    play() { this.paused = false; this.listeners.playing?.({ target: this, type: 'playing', isTrusted: true, currentTarget: this }); return Promise.resolve(); }
  });
  mDoc.listeners.__af_media__({ relatedTarget: mobileAudio });
  mobileAudio.play();
  assert.equal((await l.popup()).music, 1);
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  assert.equal(mobileAudio.paused, true);
  lesson.stop();
  assert.equal((await l.popup()).music, 1);
  assert.equal(mobileAudio.paused, false);

  // 2. Desktop SoundCloud detached audio does not consume exclusive replay gesture from .playControls.
  const l2 = await lab();
  await l2.set('mode', 'exclusive');
  const site = soundCloudSite();
  const [connected] = l2.page(1, 1, 'soundcloud.com', site);
  const [lesson2] = l2.page(3);
  const scDoc = connected.ownerDocument;
  const detached = Object.assign(Object.create(Object.getPrototypeOf(connected)), {
    isConnected: false, ownerDocument: scDoc, paused: true, readyState: 4,
    muted: false, volume: 0.8, ended: false, currentSrc: 'blob:sc', srcObject: null,
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    getAttribute() { return this.currentSrc; },
    pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); }
  });
  scDoc.listeners.__af_media__({ relatedTarget: detached });
  detached.paused = false;
  detached.listeners.playing({ target: detached, type: 'playing', isTrusted: true, currentTarget: detached });
  site.play();
  assert.equal((await l2.popup()).music, 1);
  lesson2.start();
  await l2.popup();
  assert.equal(site.playing, false);
  scDoc.listeners.pointerdown({ isTrusted: true, repeat: false });
  detached.listeners.play({ target: detached, type: 'play', isTrusted: true, currentTarget: detached });
  site.play();
  await l2.popup();
  assert.equal(lesson2.paused, true);
});
