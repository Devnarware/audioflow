import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './lab.js';

function transport(path = '/embed/track/abc') {
  const site = {
    path, playing: false, clicks: 0,
    buttons: () => site.playing ? [primary] : [primary, duplicate],
    play() { site.playing = true; site.notify(); }
  };
  const primary = {
    getAttribute: key => key === 'aria-label' ? site.playing ? 'Pause' : 'Play' : null,
    click() { site.clicks++; site.playing = !site.playing; site.notify(); }
  };
  const duplicate = { ...primary, click() { throw new Error('clicked duplicate'); } };
  return site;
}

test('Spotify track preview pauses and resumes once despite duplicate Play buttons', async () => {
  const l = await lab();
  const site = transport();
  l.page(1, 0, 'open.spotify.com', site);
  const [lesson] = l.page(3);
  site.play();
  assert.equal((await l.popup()).music, 1);
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  assert.equal(site.playing, false);
  lesson.stop();
  assert.equal((await l.popup()).music, 1);
  assert.equal(site.playing, true);
  assert.equal(site.clicks, 2);
  assert.doesNotMatch(JSON.stringify(l.api.storage.session.values), /abc|embed|track\//);
});

test('a changed Spotify track never spends the previous track’s resume', async () => {
  const l = await lab();
  const site = transport('/');
  let path = '/track/old';
  site.query = selector => selector.includes('widget') ? { getAttribute: () => path } : null;
  const buttons = site.buttons;
  site.buttons = () => [buttons()[0]];
  l.page(1, 0, 'open.spotify.com', site);
  const [lesson] = l.page(3);
  site.play();
  lesson.start();
  assert.equal((await l.popup()).pending, 1);
  path = '/track/new';
  site.notify();
  lesson.stop();
  assert.equal((await l.popup()).pending, 0);
  assert.equal(site.clicks, 1);
});

test('preview fallback never operates on other hosts or a manually paused player', async () => {
  const l = await lab();
  const site = transport();
  const other = transport();
  l.page(1, 0, 'open.spotify.com', site);
  l.page(2, 0, 'example.org', other);
  const [lesson] = l.page(3);
  other.play();
  lesson.start();
  lesson.stop();
  assert.equal((await l.popup()).pending, 0);
  assert.equal(site.clicks + other.clicks, 0);
});

test('Spotify Web Player detects /album/ and /episode/ widget links and /embed/playlist/ transports', async () => {
  for (const [path, href] of [['/', '/album/xyz'], ['/', '/episode/ep1'], ['/embed/playlist/pl1', null]]) {
    const l = await lab();
    const site = transport(path);
    if (href) {
      site.query = selector => selector.includes('widget') ? { getAttribute: () => href } : null;
    }
    const btns = site.buttons;
    site.buttons = () => [btns()[0]];
    l.page(1, 0, 'open.spotify.com', site);
    const [lesson] = l.page(3);
    site.play();
    assert.equal((await l.popup()).music, 1);
    lesson.start();
    assert.equal((await l.popup()).pending, 1);
    assert.equal(site.playing, false);
    lesson.stop();
    assert.equal((await l.popup()).music, 1);
    assert.equal(site.playing, true);
  }
});
