// Execute the shipping worker and isolated observer with tiny in-process doubles.
// These exercise the command/reply protocol, not browser or streaming compatibility.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const observer = readFileSync(new URL('../extension/content/observer.js', import.meta.url), 'utf8');
let instance = 0;

function hook() {
  return { addListener(fn) { this.emit = fn; } };
}

export function storage() {
  const values = {};
  return {
    values,
    async get(key) { return { [key]: structuredClone(values[key]) }; },
    async set(update) { Object.assign(values, structuredClone(update)); }
  };
}

class Media {
  isConnected = true;
  paused = true;
  readyState = 4;
  muted = false;
  volume = 0.5;
  ended = false;
  currentSrc = 'blob:local';
  srcObject = null;
  getAttribute() { return this.currentSrc; }
  pause() { if (!this.resist) this.paused = true; }
  play() {
    if (this.block) return Promise.reject(new Error('Playback blocked'));
    this.paused = false;
    return Promise.resolve();
  }
  emit(type) { this.ownerDocument.listeners[type]({ target: this, type, isTrusted: true }); }
  start() { this.paused = false; this.emit('playing'); }
  stop() { this.paused = true; this.emit('pause'); }
}

export async function lab({ active = 1, delay = 0 } = {}) {
  const pages = new Map();
  const calls = [];
  const id = 'audioflow';
  const url = 'chrome-extension://' + id + '/';
  const api = {
    storage: { session: storage(), local: storage() },
    runtime: { id, getURL: path => url + path, onMessage: hook(), sendMessage: async () => {} },
    tabs: {
      onRemoved: hook(), onUpdated: hook(),
      async query(filter) {
        return (filter.active ? [active] : [...pages.keys()]).map(id => ({ id }));
      },
      async sendMessage(tab, request, { documentId }) {
        const page = pages.get(tab);
        if (!page || page.documentId !== documentId || page.lost) throw new Error('No receiver');
        if (request.type === 'control') calls.push(request.kind);
        return new Promise(resolve => {
          const waiting = page.incoming.emit(structuredClone(request), { id }, data => resolve(structuredClone(data)));
          if (!waiting) resolve(undefined);
        });
      }
    }
  };

  function page(tab, count = 1, service = tab === 1 ? 'music.youtube.com' : 'example.org', adapter = null) {
    const documentId = 'page' + tab;
    const sender = { id, documentId, frameId: 0, tab: { id: tab },
      url: 'https://' + service + '/' };
    const media = Array.from({ length: count }, () => new Media());
    const document = {
      listeners: {},
      addEventListener(name, fn) { this.listeners[name] = fn; },
      querySelectorAll() { return media; }
    };
    if (adapter) {
      document.location = { hostname: service, pathname: adapter.path };
      document.querySelectorAll = selector => selector === 'video,audio' ? media : adapter.buttons();
      document.querySelector = selector => adapter.query?.(selector) ?? null;
    }
    for (const el of media) el.ownerDocument = document;
    const window = { listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } };
    window.top = window;
    const incoming = hook();
    const runtime = {
      id, onMessage: incoming,
      async sendMessage(message) {
        api.runtime.onMessage.emit(structuredClone(message), sender, () => {});
      }
    };
    const userActivation = { isActive: true };
    pages.set(tab, { incoming, media, documentId, sender, window, userActivation });
    vm.runInNewContext(observer, { window, document, HTMLMediaElement: Media,
      navigator: { userActivation }, chrome: { runtime }, console, performance, AbortController, setTimeout,
      MutationObserver: class {
        constructor(fn) { if (adapter) adapter.notify = () => fn([]); }
        observe() {} disconnect() {}
      }
    });
    return media;
  }

  async function boot() {
    globalThis.chrome = api;
    await import('../extension/background/worker.js?instance=' + ++instance);
  }
  const popup = (msg = { type: 'get' }) => new Promise(resolve =>
    api.runtime.onMessage.emit(msg, { id, url: url + 'popup/popup.html' }, resolve));
  const set = (key, value) => popup({ type: 'set', key, value });
  await boot();
  if (delay !== null) await set('delay', delay);
  return { api, calls, page, pages, boot, popup, set };
}
