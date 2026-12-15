import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, readSettings, validSetting } from '../extension/shared/settings.js';
import { validReport, frameFrom, serviceFor } from '../extension/background/protocol.js';
import {
  newSession, observe, plan, commandFailed, cancelResume, removeTab,
  removeDocument, resetPolicy, status
} from '../extension/background/coordinator.js';

const player = (status = 'playing', options = {}) => ({
  id: 1, run: 1, status, started: ['playing', 'waiting'].includes(status),
  muted: false, intent: true, token: null, ...options
});
function fixture(options = {}) {
  const state = newSession();
  const prefs = { ...defaults, ...options };
  const frame = (tab, extra = {}) => ({
    tab, frame: 0, doc: 'd' + tab, service: tab === 1 ? 'youtube' : tab === 2 ? 'spotify' : null,
    silenced: false, ...extra
  });
  let revision = 0;
  function publish(tab, data = player(), extra = {}, receipt = null, now = 0) {
    return observe(state, frame(tab, extra), {
      revision: ++revision, players: Array.isArray(data) ? data : [data]
    }, receipt, now);
  }
  const update = (now = 0) => plan(state, prefs, now);
  const actions = now => update(now).commands;
  const confirm = cmd => publish(cmd.tab, player('auto', { run: cmd.run, token: cmd.token }), {}, cmd);
  const interrupt = () => {
    publish(1);
    publish(3);
    const [cmd] = actions();
    assert.equal(cmd.kind, 'pause');
    confirm(cmd);
    return cmd;
  };
  return { state, prefs, publish, frame, update, actions, confirm, interrupt };
}

test('manual pause before tutorial is never owned', () => {
  const f = fixture();
  f.publish(1, player('paused'));
  f.publish(3);
  assert.deepEqual(f.actions(), []);
  f.publish(3, player('ended'));
  assert.equal(f.update().due, null);
  assert.deepEqual(f.actions(90000), []);
});

test('exact acknowledgement, delay boundary and one-shot resumption', () => {
  const f = fixture();
  const pause = f.interrupt();
  assert.equal(status(f.state, f.prefs, 1).pending, 1);
  f.publish(3, player('ended'));
  assert.deepEqual(f.update(500), { commands: [], due: 1500 });
  assert.deepEqual(f.actions(1499), []);
  const [resume] = f.actions(1500);
  assert.equal(resume.kind, 'resume');
  assert.equal(resume.token, pause.token);
  f.publish(1, player('playing', { run: 2 }));
  assert.deepEqual(f.update(4000), { commands: [], due: null });
});

test('multiple tutorials block until the last stops even when buffering', () => {
  const f = fixture();
  f.interrupt();
  f.publish(4);
  f.publish(3, player('paused'));
  f.publish(4, player('waiting'));
  assert.equal(f.update(10000).due, null);
  f.publish(4, player('ended'));
  assert.equal(f.update(10010).due, 11010);
});

test('rapid pause/play resets the entire quiet interval', () => {
  const f = fixture();
  f.interrupt();
  f.publish(3, player('paused'));
  assert.equal(f.update(10).due, 1010);
  f.publish(3, player('playing', { run: 2 }));
  assert.deepEqual(f.update(980), { commands: [], due: null });
  f.publish(3, player('paused', { run: 2 }));
  assert.equal(f.update(1010).due, 2010);
  assert.equal(f.actions(2010)[0].kind, 'resume');
});

test('muted, not started and buffering before first play are ignored', () => {
  const f = fixture();
  f.publish(1);
  f.publish(3, [player('playing', { muted: true }), player('starting', { id: 2 }),
    player('waiting', { started: false, id: 3 })]);
  assert.deepEqual(f.actions(), []);
  f.publish(3);
  assert.equal(f.actions()[0].kind, 'pause');
});

test('multiple music services are paused independently', () => {
  const f = fixture({ delay: 0 });
  f.publish(1);
  f.publish(2);
  f.publish(3);
  const pauses = f.actions();
  assert.deepEqual(pauses.map(c => c.tab), [1, 2]);
  pauses.forEach(f.confirm);
  f.publish(2, player('paused'));
  removeTab(f.state, 3);
  assert.deepEqual(f.actions().map(c => c.tab), [1]);
});

test('a second element in the same document preserves the first receipt', () => {
  const f = fixture({ delay: 0 });
  const second = player('playing', { id: 2 });
  f.publish(1, [player(), second]);
  f.publish(3);
  const [one, two] = f.actions();
  const a = player('auto', { token: one.token });
  const b = player('auto', { id: 2, token: two.token });
  f.publish(1, [a, second], {}, one);
  f.publish(1, [a, b], {}, two);
  removeTab(f.state, 3);
  assert.deepEqual(f.actions().map(c => c.id), [1, 2]);
});

test('out-of-order reports and duplicate snapshots cannot pause twice', () => {
  const f = fixture();
  f.publish(1);
  f.publish(3);
  assert.equal(f.actions().length, 1);
  assert.equal(observe(f.state, f.frame(3), { revision: 1, players: [] }), false);
  f.publish(1);
  f.publish(3);
  assert.deepEqual(f.actions(), []);
});

test('failed pauses and failed resumes never retry in a loop', () => {
  const f = fixture({ delay: 0 });
  f.publish(1);
  f.publish(3);
  const [cmd] = f.actions();
  commandFailed(f.state, cmd, 'pause');
  assert.deepEqual(f.actions(), []);
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
  const g = fixture({ delay: 0 });
  g.interrupt();
  removeTab(g.state, 3);
  commandFailed(g.state, g.actions()[0], 'resume');
  assert.equal(g.update().due, null);
  assert.deepEqual(g.actions(), []);
});

test('a manual restart while interrupted wins and drops the ticket', () => {
  const f = fixture({ delay: 0 });
  f.interrupt();
  f.publish(1, player('playing', { run: 2 }));
  assert.deepEqual(f.actions(), []);
  f.publish(1, player('paused', { run: 2 }));
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
});

test('stale, unconfirmed or mismatched pause tokens do not grant ownership', () => {
  for (const variant of ['wrong', 'unsolicited', 'new run']) {
    const f = fixture({ delay: 0 });
    f.publish(1);
    f.publish(3);
    const [cmd] = f.actions();
    f.publish(1, player('auto', {
      token: variant === 'wrong' ? 87 : cmd.token, run: variant === 'new run' ? 2 : 1
    }), {}, variant === 'unsolicited' ? null : cmd);
    removeTab(f.state, 3);
    assert.deepEqual(f.actions(), []);
  }
});

test('disable, cancel, switching mode, opt-out and muting invalidate resume', () => {
  for (const change of ['enabled', 'mode', 'autoResume', 'youtube', 'cancel', 'mute']) {
    const f = fixture({ delay: 0 });
    const cmd = f.interrupt();
    if (change === 'cancel') cancelResume(f.state);
    else if (change === 'mute') f.publish(1, player('auto', { muted: true, token: cmd.token }));
    else f.prefs[change] = change === 'mode' ? 'exclusive' : false;
    f.update();
    Object.assign(f.prefs, defaults, { delay: 0 });
    removeTab(f.state, 3);
    assert.deepEqual(f.actions(), [], change);
  }
});

test('when auto-resume is initially off, turning it on does not start old music', () => {
  const f = fixture({ autoResume: false, delay: 0 });
  f.interrupt();
  f.prefs.autoResume = true;
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
});

test('closing music or replacing its top document discards marks and tickets', () => {
  const f = fixture({ delay: 0 });
  f.interrupt();
  f.state.marks.push(1);
  f.publish(1, player('paused'), { doc: 'replacement' });
  assert.deepEqual(f.state.marks, []);
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
  removeTab(f.state, 1);
  assert.deepEqual(f.state.frames, []);
});

test('an embedded player inherits the top tab role and frame departure clears it', () => {
  const f = fixture({ delay: 0 });
  f.publish(1);
  f.publish(3, []);
  f.publish(3, player(), { frame: 2, doc: 'child' });
  const [pause] = f.actions();
  f.confirm(pause);
  removeDocument(f.state, 'child');
  assert.equal(f.actions()[0].kind, 'resume');
});

test('custom tab marking distinguishes two generic tabs; unmark cancels pending resume', () => {
  const f = fixture({ delay: 0 });
  f.publish(3);
  f.publish(4);
  assert.deepEqual(f.actions(), []);
  f.state.marks.push(3);
  const [pause] = f.actions();
  assert.equal(pause.tab, 3);
  f.confirm(pause);
  f.state.marks = [];
  removeTab(f.state, 4);
  assert.deepEqual(f.actions(), []);
});

test('disabled services are excluded rather than treated as tutorials', () => {
  const f = fixture({ spotify: false });
  f.publish(1);
  f.publish(2);
  assert.deepEqual(f.actions(), []);
  f.publish(3);
  assert.deepEqual(f.actions().map(c => c.tab), [1]);
});

test('exclusive ranks user starts above autoplay, then most recent start', () => {
  const f = fixture({ mode: 'exclusive' });
  f.publish(1);
  f.publish(3);
  f.publish(4, player('playing', { intent: false }));
  const actions = f.actions();
  assert.deepEqual(actions.map(c => c.tab).sort(), [1, 4]);
  actions.forEach(f.confirm);
  assert.equal(status(f.state, f.prefs, 3).pending, 0);
  assert.deepEqual(f.actions(), []);
  for (const run of [2, 3]) {
    // The site restarts without a click, possibly with lingering activation.
    f.publish(1, player('playing', { intent: run === 3, run }), {}, null, 200);
    const retry = f.actions(200);
    assert.deepEqual(retry.map(c => [c.tab, c.run]), [[1, run]]);
    assert.deepEqual(f.actions(201), [], 'no duplicate pause on the same report');
    f.confirm(retry[0]);
    assert.deepEqual(f.actions(970), []);
  }
  f.publish(1, player('playing', { intent: true, run: 4 }), {}, null, 1000);
  assert.equal(f.actions(1000)[0].tab, 3);
});

test('switching back to Smart Music does not undo an exclusive pause', () => {
  const f = fixture({ mode: 'exclusive', delay: 0 });
  f.publish(1);
  f.publish(3);
  f.confirm(f.actions()[0]);
  resetPolicy(f.state);
  f.prefs.mode = 'smart';
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
});

test('worker rehydration reconciles fresh snapshots, browser restart has no leases', () => {
  const f = fixture({ delay: 0 });
  const pause = f.interrupt();
  for (const match of [true, false]) {
    const restored = JSON.parse(JSON.stringify(f.state));
    observe(restored, f.frame(1), { revision: 8, players: [
      match ? player('auto', { token: pause.token }) : player('paused')
    ] });
    removeTab(restored, 3);
    assert.equal(plan(restored, f.prefs, 100).commands.length, match ? 1 : 0);
  }
  const fresh = newSession();
  observe(fresh, f.frame(1), { revision: 9, players: [player('auto', { token: pause.token })] });
  assert.deepEqual(plan(fresh, f.prefs, 100).commands, []);
});

test('invalid settings, forged sender data and malformed player arrays are rejected', () => {
  assert.deepEqual(readSettings({ enabled: 1, delay: -1, mode: 'duck', spotify: 'no' }), defaults);
  assert.equal(validSetting('__proto__', true), false);
  assert.equal(frameFrom({ id: 'x' }), null);
  assert.equal(serviceFor('https://music.youtube.com.example.org/'), null);
  assert.equal(serviceFor('https://open.spotify.com/path'), 'spotify');
  assert.equal(serviceFor('https://youtube.com/'), null);
  assert.equal(validReport({ revision: 1, players: [player(), player()] }), false);
  assert.equal(validReport({ revision: 1, players: [player('auto')] }), false);
  assert.equal(validReport({ revision: 1, players: [player('auto', { token: 5 })] }), true);
});

test('an exclusive pause of a tutorial is never labeled as paused music', () => {
  const f = fixture({ mode: 'exclusive' });
  f.publish(3);
  f.publish(1);
  f.confirm(f.actions()[0]);
  resetPolicy(f.state);
  f.prefs.mode = 'smart';
  assert.equal(status(f.state, f.prefs, 1).paused, 0);
  f.publish(1, player('playing', { muted: true }));
  assert.equal(status(f.state, f.prefs, 1).silentMusic, true);
});

test('choosing a different music player during the delay cancels the old resume', () => {
  const f = fixture();
  f.interrupt();
  removeTab(f.state, 3);
  assert.equal(f.update(100).due, 1100);
  f.publish(2);
  assert.equal(f.update(200).due, null);
  removeTab(f.state, 2);
  assert.deepEqual(f.actions(1200), []);
});

test('switching music sources mid-lesson only resumes the latest selection', () => {
  const f = fixture({ delay: 0 });
  f.interrupt();
  f.publish(2);
  const [next] = f.actions();
  f.confirm(next);
  removeTab(f.state, 3);
  assert.deepEqual(f.actions().map(c => c.tab), [2]);
});

test('a failed pause is retried only on a separate interruption', () => {
  const f = fixture();
  f.publish(1);
  f.publish(3);
  const [pause] = f.actions();
  commandFailed(f.state, pause, 'pause');
  assert.deepEqual(f.actions(2500), []);
  removeTab(f.state, 3);
  f.update(2600);
  f.publish(4);
  assert.deepEqual(f.actions(2700).map(c => c.kind), ['pause']);
});

test('a fresh click switches back immediately in one-at-a-time mode', () => {
  const f = fixture({ mode: 'exclusive' });
  f.publish(1);
  f.publish(3);
  f.confirm(f.actions(0)[0]);
  f.publish(1, player('playing', {run: 2, gesture: true}), {}, null, 350);
  assert.deepEqual(f.actions(350).map(c => c.tab), [3]);
});

test('a tab muted by the browser is never resumed after unmuting', () => {
  const f = fixture({ delay: 0 });
  f.interrupt();
  const music = f.state.frames.find(frame => frame.tab === 1);
  music.silenced = true;
  f.update();
  music.silenced = false;
  removeTab(f.state, 3);
  assert.deepEqual(f.actions(), []);
});

test('only departure messages may come from cached or unloading documents', () => {
  for (const documentLifecycle of ['cached', 'pending_deletion']) {
    const sender = { tab: { id: 1 }, frameId: 0, documentId: 'old', documentLifecycle };
    assert.equal(frameFrom(sender), null);
    assert.equal(frameFrom(sender, true).doc, 'old');
  }
  const f = fixture();
  f.publish(3);
  f.publish(3, player(), {doc: 'replacement'});
  removeDocument(f.state, 'd3');
  assert.equal(status(f.state, f.prefs, 3).foreground, 1);
});

test('a new exclusive winner gets a fresh pause budget after repeated restarts', () => {
  const f = fixture({ mode: 'exclusive' });
  f.publish(3);
  for (let run = 1; run <= 3; run++) {
    f.publish(1, player('playing', { run, intent: false }));
    const [pause] = f.actions();
    assert.equal(pause.tab, 1);
    f.confirm(pause);
  }
  f.publish(3, player('paused'));
  f.publish(4);
  f.publish(1, player('playing', { run: 4, intent: false }));
  assert.deepEqual(f.actions().map(c => c.tab), [1]);
});
