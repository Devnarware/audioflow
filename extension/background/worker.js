import {
  newSession, removeTab, removeDocument, observe, cancelResume, resetPolicy,
  plan, commandFailed, status
} from './coordinator.js';
import { validReport, frameFrom } from './protocol.js';
import { readSettings, validSetting } from '../shared/settings.js';

const popupURL = chrome.runtime.getURL('popup/popup.html');
let state;
let settings;
let timer;
let queue = Promise.resolve();

// Serialize events including storage and command acknowledgments. A slow frame
// cannot hold the queue indefinitely or answer on behalf of a newer document.
function enqueue(job) {
  // A rejected startup read leaves state unset. Retry inside the serialized
  // queue on the next event, without ever running on guessed preferences.
  const result = queue.then(async () => {
    if (!state) await initialize();
    return job?.();
  });
  queue = result.catch(error => {
    console.error('AudioFlow could not finish an update.', error.message);
    if (state) {
      cancelResume(state);
      state.problem = 'sync';
    }
  });
  return result;
}

async function contact(tab, doc, message) {
  let timeout;
  try {
    return await Promise.race([
      chrome.tabs.sendMessage(tab, message, { documentId: doc }),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 2500); })
    ]);
  } catch {
    // A missing receiver usually means navigation, a closed tab or revoked access.
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function reconcile({ tab, mediaOnly = false } = {}) {
  // Empty pages report newly inserted players through the observer. Check every
  // frame of a media tab, including the top page of an embedded player.
  const relevant = mediaOnly && new Set(state.frames.filter(f => f.players.length).map(f => f.tab));
  const frames = state.frames.filter(f => (tab === undefined || f.tab === tab) &&
    (!relevant || relevant.has(f.tab)));
  const replies = await Promise.all(frames.map(f => contact(f.tab, f.doc, { type: 'probe' })));
  frames.forEach((frame, i) => {
    if (!state.frames.includes(frame)) return;
    const reply = replies[i];
    if (reply?.ok && validReport(reply.data)) {
      observe(state, frame, reply.data);
    } else {
      // An unreachable foreground frame could still be playing. Fail closed.
      if (frame.players.some(p => p.started && !p.muted)) {
        cancelResume(state);
        state.problem = 'sync';
      }
      removeDocument(state, frame.doc);
    }
  });
}

async function dispatch(command) {
  const reply = await contact(command.tab, command.doc, { type: 'control', ...command });
  const frame = state.frames.find(f => f.doc === command.doc);
  if (!frame) return;
  if (validReport(reply?.data)) observe(state, frame, reply.data, reply.ok ? command : null);
  const player = frame.players.find(p => p.id === command.id);
  const acknowledged = command.kind === 'pause'
    ? player?.status === 'auto' && player.token === command.token
    : player && player.token === null;
  if (!reply?.ok || !acknowledged || !validReport(reply.data)) {
    commandFailed(state, command, command.kind);
  } else if (state.problem === command.kind) {
    state.problem = null;
  }
}

async function settle() {
  clearTimeout(timer);
  let checked = false;
  let next;
  // A command changes actual state. Re-evaluate its acknowledgement before
  // deciding what to do next, with a bound for continuously changing pages.
  for (let pass = 0; pass < 4; pass++) {
    next = plan(state, settings, Date.now());
    if (!next.commands.length) break;
    if (next.commands[0].kind === 'resume' && !checked) {
      await reconcile({ mediaOnly: true });
      checked = true;
      continue;
    }
    // A snapshot includes siblings. Within a document, consume acknowledgements
    // in order so a later revision cannot obscure an earlier pause.
    const batches = new Map();
    for (const command of next.commands) {
      if (!batches.has(command.doc)) batches.set(command.doc, []);
      batches.get(command.doc).push(command);
    }
    await Promise.all([...batches.values()].map(async batch => {
      for (const command of batch) await dispatch(command);
    }));
  }
  if (next?.due !== null) {
    // All choices are <= 10 s, below Chrome's normal 30 s worker idle window.
    // quietSince survives eviction and is checked again on the next wake.
    timer = setTimeout(() => enqueue(settle), Math.max(0, next.due - Date.now()));
  }
  await chrome.storage.session.set({ playback: state });
  // No open popup is normal. It requests a fresh snapshot when opened.
  chrome.runtime.sendMessage({ type: 'updated' }).catch(() => {});
}

async function initialize() {
  const [local, session] = await Promise.all([
    chrome.storage.local.get('settings'), chrome.storage.session.get('playback')
  ]);
  settings = readSettings(local.settings);
  state = session.playback ?? newSession();
  if (state.frames.length) {
    const tabs = await chrome.tabs.query({});
    const open = new Map(tabs.map(tab => [tab.id, tab]));
    for (const frame of state.frames) {
      if (!open.has(frame.tab)) removeTab(state, frame.tab);
      else frame.silenced = Boolean(open.get(frame.tab).mutedInfo?.muted);
    }
    await reconcile();
    await settle();
  }
}

async function popupAction(message) {
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = current?.id ?? null;
  switch (message.type) {
    case 'get':
      return status(state, settings, tab);
    case 'set': {
      const { key, value } = message;
      if (!validSetting(key, value)) throw new Error('Invalid setting');
      const updated = { ...settings, [key]: value };
      // Choosing a delay also re-enables resume, in one persisted update.
      if (key === 'delay') updated.autoResume = true;
      await chrome.storage.local.set({ settings: updated });
      settings = updated;
      if (key === 'mode' || key === 'enabled') {
        resetPolicy(state);
        if (settings.enabled) await reconcile();
      } else if (key === 'autoResume' && !value) cancelResume(state);
      else if (key === 'delay' && state.quietSince !== null) state.quietSince = Date.now();
      break;
    }
    case 'mark': {
      const top = state.frames.find(f => f.tab === tab && f.frame === 0);
      if (!top || tab !== message.tab || message.doc !== top.doc ||
          typeof message.marked !== 'boolean') return { error: 'changed' };
      state.marks = state.marks.filter(id => id !== tab);
      if (message.marked) state.marks.push(tab);
      break;
    }
    case 'cancel':
      cancelResume(state);
      break;
    case 'dismiss':
      state.problem = null;
      break;
    default:
      throw new Error('Invalid request');
  }
  await settle();
  return status(state, settings, tab);
}

async function handlePage(message, frame) {
  if (message.type === 'report') {
    if (!observe(state, frame, message.data)) return;
  } else if (message.type === 'leave') {
    removeDocument(state, frame.doc);
  } else if (message.type === 'rejected') {
    if (!state.frames.find(f => f.doc === frame.doc)?.players.some(p => p.id === message.id)) return;
    state.problem = 'resume';
  }
  await settle();
}

// Register listeners synchronously. The first queued job restores the session.
enqueue();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return;
  if (sender.url === popupURL) {
    enqueue(() => popupAction(message)).then(reply, () => reply({ error: true }));
    return true;
  }
  const frame = frameFrom(sender, message.type === 'leave');
  if (!frame) return;
  if (message.type === 'leave' || (message.type === 'report' && validReport(message.data)) ||
      (message.type === 'rejected' && Number.isSafeInteger(message.id))) {
    enqueue(() => handlePage(message, frame));
    reply({ ok: true });
  }
});

chrome.tabs.onRemoved.addListener(tab => enqueue(async () => {
  if (!state.frames.some(f => f.tab === tab)) return;
  removeTab(state, tab);
  await settle();
}));

chrome.tabs.onUpdated.addListener((tab, change) => {
  if (!change.mutedInfo && change.status !== 'complete') return;
  enqueue(async () => {
    const top = state.frames.find(f => f.tab === tab && f.frame === 0);
    if (!top) return;
    if (change.mutedInfo) top.silenced = Boolean(change.mutedInfo.muted);
    if (change.status === 'complete') await reconcile({ tab });
    await settle();
  });
});
