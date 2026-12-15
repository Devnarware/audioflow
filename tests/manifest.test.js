import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serviceFor } from '../extension/background/protocol.js';

const load = name => readFileSync(new URL('../extension/' + name, import.meta.url));
const manifest = JSON.parse(load('manifest.json'));
test('manifest names existing entry points and needs only storage plus declared pages', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.ok(load(manifest.background.service_worker).length);
  assert.ok(load(manifest.action.default_popup).length);
  const [content, mainHook] = manifest.content_scripts;
  assert.deepEqual(content.matches, ['http://*/*', 'https://*/*']);
  assert.equal(content.all_frames, true);
  for (const path of content.js) assert.ok(load(path).length);
  assert.equal(mainHook.world, 'MAIN');
  assert.equal(mainHook.run_at, 'document_start');
  assert.equal(mainHook.all_frames, true);
  assert.deepEqual(mainHook.matches, ['http://*/*', 'https://*/*']);
  for (const path of mainHook.js) assert.ok(load(path).length);
  for (const [size, path] of Object.entries(manifest.icons)) {
    const png = load(path);
    assert.equal(png.subarray(1,4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), Number(size));
    assert.equal(png.readUInt32BE(20), Number(size));
  }
});
test('built-in service labels are limited to exact music hosts', () => {
  for (const [host, name] of [['music.youtube.com','youtube'],['open.spotify.com','spotify']]) {
    assert.equal(serviceFor('https://' + host + '/any-path'), name);
    assert.equal(serviceFor('https://' + host + '.example/'), null);
    assert.equal(serviceFor('https://example.org/?site=' + host), null);
  }
  assert.equal(serviceFor('https://www.youtube.com/watch?v=lesson'), null);
});

test('SoundCloud is recognized only on its own music site', () => {
  assert.equal(serviceFor('https://soundcloud.com/artist/track'), 'soundcloud');
  assert.equal(serviceFor('https://m.soundcloud.com/artist/track'), 'soundcloud');
  assert.equal(serviceFor('https://soundcloud.com.example.org/'), null);
});
