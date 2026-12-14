import { delays } from '../shared/settings.js';

const byId = id => document.getElementById(id);
const toggles = ['enabled', 'youtube', 'spotify', 'soundcloud'];
const radios = document.querySelectorAll('[name="mode"]');
const issues = {
  pause: 'Couldn’t pause a player. Pause it in its tab.',
  resume: 'Couldn’t resume music. Press Play in the music tab.',
  sync: 'Lost contact with a player. Check its tab before restarting music.'
};
let current;
let request = 0;

function describe(view) {
  const { settings, paused, pending, music, foreground } = view;
  const total = music + foreground;
  if (!settings.enabled) return ['AudioFlow is off', 'You control playback in each tab.', 'off'];
  if (settings.mode === 'exclusive') {
    return [total ? (total === 1 ? 'One player active' : total + ' players active') : 'Ready',
      'Starting a player pauses the others. Press Play to switch back.', 'on'];
  }
  if (music && foreground) return ['Music and media playing', 'Both players are currently active.', 'on'];
  if (music) return ['Music playing', 'Music pauses when other audio starts.', 'on'];
  if (pending) return ['Music paused', foreground
    ? 'Music resumes when other audio stops.' : 'Music will resume shortly.', 'paused'];
  if (paused) return ['Music paused', 'Press Play in the music tab to restart.', 'paused'];
  if (view.silentMusic) return ['Music muted', 'Check the volume in the music player.', 'off'];
  if (foreground) return ['Other audio playing', view.marked || (view.service && settings[view.service])
    ? 'Music here will pause until the other audio stops.'
    : 'Music will pause while this audio plays.', 'on'];
  if (view.marked) return ['Music tab ready', 'Music here pauses when other audio starts.', 'on'];
  const sites = [settings.youtube && 'YouTube Music', settings.spotify && 'Spotify',
    settings.soundcloud && 'SoundCloud'].filter(Boolean);
  return ['Ready', sites.length ? 'Play ' + new Intl.ListFormat('en', { type: 'disjunction' }).format(sites) + '.'
    : 'Choose a music tab or turn on a music site.', 'on'];
}

function notice(text) {
  byId('error').textContent = text;
  document.querySelector('.warning').hidden = !text;
}

function render(view) {
  current = view;
  const { settings, marked, service } = view;
  const exclusive = settings.mode === 'exclusive';
  const [title, detail, state] = describe(view);
  byId('state').textContent = title;
  byId('detail').textContent = detail;
  document.querySelector('.status').dataset.state = state;
  if (!view.pending && document.activeElement === byId('cancel')) byId('enabled').focus();
  byId('cancel').hidden = !view.pending;
  notice(issues[view.problem] ?? '');
  byId('enabled').disabled = false;
  byId('power').textContent = settings.enabled ? 'On' : 'Off';
  byId('settings').hidden = !settings.enabled;
  for (const key of toggles) byId(key).checked = settings[key];
  for (const radio of radios) radio.checked = radio.value === settings.mode;
  byId('delay').value = settings.autoResume ? String(settings.delay) : 'never';
  byId('resumeSettings').hidden = exclusive;
  byId('sourceHeading').textContent = exclusive ? 'Included music sites' : 'Music sites';
  const sourceCount = ['youtube', 'spotify', 'soundcloud'].filter(key => settings[key]).length;
  byId('sourceCount').textContent = sourceCount + ' of 3 on';
  byId('tabAction').hidden = exclusive || Boolean(service && settings[service] && !marked);
  byId('mark').disabled = !view.doc;
  byId('mark').setAttribute('aria-pressed', String(marked));
  byId('markLabel').textContent = marked ? 'Stop using this tab for music' : 'Use this tab for music';
  byId('tabHint').textContent = !view.doc ? 'Open or reload a web page to use this option.' :
    marked ? 'Applies until you reload or leave this page.' : '';
}

async function refresh(message = { type: 'get' }) {
  const token = ++request;
  try {
    const view = await chrome.runtime.sendMessage(message);
    if (token !== request) return;
    if (view?.error === 'changed') {
      await refresh();
      notice('The tab changed. Check the current page and try again.');
      return;
    }
    if (!view || view.error) throw new Error('No state');
    render(view);
  } catch {
    if (token !== request) return;
    if (current) render(current);
    else byId('state').textContent = 'AudioFlow is unavailable';
    notice('Couldn’t save or load settings. Reopen AudioFlow and try again.');
  }
}

function set(key, value) { return refresh({ type: 'set', key, value }); }

for (const ms of delays) {
  const label = ms === 0 ? 'Immediately' : 'After ' + ms / 1000 + ' s';
  byId('delay').add(new Option(label, String(ms)));
}
for (const key of toggles) byId(key).addEventListener('change', event => set(key, event.target.checked));
for (const radio of radios) radio.addEventListener('change', () => set('mode', radio.value));
byId('delay').addEventListener('change', ({ target }) =>
  target.value === 'never' ? set('autoResume', false) : set('delay', Number(target.value)));
byId('mark').addEventListener('click', () =>
  refresh({ type: 'mark', tab: current.tab, doc: current.doc, marked: !current.marked }));
byId('cancel').addEventListener('click', () => refresh({ type: 'cancel' }));
byId('dismiss').addEventListener('click', () => {
  notice('');
  if (current?.problem) return refresh({ type: 'dismiss' });
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && message?.type === 'updated') refresh();
});
refresh();
