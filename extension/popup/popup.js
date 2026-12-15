import { delays } from '../shared/settings.js';

const byId = id => document.getElementById(id);
const services = { youtube: 'YouTube Music', spotify: 'Spotify', soundcloud: 'SoundCloud' };
const toggles = ['enabled', ...Object.keys(services)];
const radios = document.querySelectorAll('[name="mode"]');
const issues = {
  pause: 'Couldn’t pause a player. Pause it in its tab.',
  resume: 'Couldn’t resume music. Press Play in the music tab.',
  sync: 'Lost contact with a player. Check its tab.'
};
let current;
let request = 0;

// Read this popup-only preference synchronously, before requesting playback state.
const themeButton = byId('theme');
const popup = byId('popup');
const themeKey = 'audioflow.theme';

function applyTheme(theme) {
  popup.dataset.theme = theme;
  const action = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  themeButton.title = action;
  themeButton.setAttribute('aria-label', action);
}

try {
  applyTheme(localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark');
} catch {
  applyTheme('dark');
}

themeButton.addEventListener('click', () => {
  const next = popup.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem(themeKey, next);
  } catch {
    notice('Theme changed for now. Your browser couldn’t save it.');
  }
});

function describe(view) {
  const { settings, paused, pending, music, foreground, service } = view;
  const total = music + foreground;
  if (!settings.enabled) return ['AudioFlow is off', 'Tabs can play audio together.', 'off'];
  if (settings.mode === 'exclusive') {
    const title = total === 1 ? 'One player active' : total + ' players active';
    return [total ? title : 'Ready', 'New audio pauses all other players.', total ? 'playing' : 'ready'];
  }
  if (music && foreground) return ['Both playing', 'Music and other audio are playing together.', 'playing'];
  if (music) return ['Music playing', 'Music pauses when another tab plays audio.', 'playing'];
  if (pending) return ['Music paused', foreground
    ? 'Music resumes when other audio stops.' : 'Music will resume shortly.', 'paused'];
  if (paused) return ['Music paused', 'Press play in your music tab to resume.', 'paused'];
  if (view.silentMusic) return ['Music muted', 'Check the volume in your music player.', 'muted'];
  if (foreground) return ['Audio playing', 'Music pauses while this audio plays.', 'playing'];
  if (view.marked) return ['Music tab ready', 'This tab pauses when other audio starts.', 'ready'];
  if (service && settings[service]) {
    return ['Ready', services[service] + ' will pause when other audio starts.', 'ready'];
  }
  if (!Object.keys(services).some(key => settings[key])) {
    return ['No sites enabled', 'Choose a music tab or turn on a music site.', 'muted'];
  }
  return ['Ready', 'Music pauses when another tab plays audio.', 'ready'];
}

// Player snapshots can arrive repeatedly without any visible status change.
function updateText(id, text) {
  const node = byId(id);
  if (node.textContent !== text) node.textContent = text;
}

function notice(text) {
  if (!text && document.activeElement === byId('dismiss')) byId('enabled').focus();
  updateText('error', text);
  document.querySelector('.warning').hidden = !text;
}

function render(view) {
  current = view;
  const { settings, marked, service } = view;
  const exclusive = settings.mode === 'exclusive';
  const [title, detail, state] = describe(view);
  updateText('state', title);
  updateText('detail', detail);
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
  byId('sourceHeading').textContent = exclusive ? 'Included sites' : 'Music sites';
  const sourceCount = Object.keys(services).filter(key => settings[key]).length;
  byId('sourceCount').textContent = sourceCount + ' of 3 on';
  byId('tabAction').hidden = exclusive || Boolean(service && settings[service] && !marked);
  byId('mark').disabled = !view.doc;
  byId('mark').setAttribute('aria-pressed', String(Boolean(marked)));
  byId('tabHint').textContent = !view.doc ? 'Open or reload a webpage to use this.' :
    marked ? 'Active until you reload or leave this page.' : '';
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
  const label = ms === 0 ? 'Right away' : 'After ' + ms / 1000 + 's';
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
