// This file is assembled by scripts/check.mjs. No network or installed extension required.
const pages = /*DOCUMENTS*/{};
const id = 'offline-check';
const getURL = path => 'chrome-extension://offline-check/' + path;
const $ = key => document.getElementById(key);
const result = $('result');
const run = $('run');
const receivers = new Map();
function hook() { return { addListener(fn) { this.emit = fn; } }; }
function store() {
  const memory = {};
  return {
    async get(key) { return { [key]: structuredClone(memory[key]) }; },
    async set(values) { Object.assign(memory, structuredClone(values)); }
  };
}
window.popupAPI = { runtime: {
  id, onMessage: hook(),
  sendMessage: message => new Promise(resolve => workerAPI.runtime.onMessage.emit(
    structuredClone(message), { id, url: getURL('popup/popup.html') }, resolve))
} };
window.playerAPI = tab => {
  const inbox = hook();
  receivers.set(tab, inbox);
  const sender = { id, tab: { id: tab }, frameId: 0, documentId: 'doc' + tab,
    url: tab === 1 ? 'https://music.youtube.com/' : 'https://lesson.example/' };
  return { runtime: { id, onMessage: inbox,
    async sendMessage(message) { workerAPI.runtime.onMessage.emit(structuredClone(message), sender, () => {}); }
  } };
};
const workerAPI = {
  runtime: { id, getURL, onMessage: hook(), async sendMessage(msg) {
    window.popupAPI.runtime.onMessage.emit?.(msg, { id });
  } },
  storage: { local: store(), session: store() },
  tabs: {
    onRemoved: hook(), onUpdated: hook(),
    async query(filter) { return filter.active ? [{id: 2}] : [{id: 1}, {id: 2}]; },
    async sendMessage(tab, message) {
      let reply;
      receivers.get(tab).emit(message, {id}, data => { reply = structuredClone(data); });
      return reply;
    }
  }
};
/*WORKER*/
/*TONE*/
function load(key, markup) {
  return new Promise(resolve => {
    const frame = $(key);
    frame.addEventListener('load', () => resolve(frame.contentDocument), {once: true});
    frame.srcdoc = markup;
  });
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, timeout, explanation) {
  const start = performance.now();
  while (!condition()) {
    if (performance.now() - start > timeout) throw new Error(explanation);
    await wait(25);
  }
}
async function prepare() {
  const [a,b,ui] = await Promise.all([load('music',pages.player), load('lesson',pages.player), load('popup',pages.popup)]);
  new ResizeObserver(() => {
    $('popup').style.height = Math.ceil(ui.body.getBoundingClientRect().height) + 'px';
  }).observe(ui.body);
  const music = a.querySelector('audio');
  const lesson = b.querySelector('audio');
  music.src = tone(245);
  lesson.src = tone(355);
  if (!receivers.get(1)?.emit || !receivers.get(2)?.emit || !window.popupAPI.runtime.onMessage.emit)
    throw new Error('Open the downloaded HTML in Chrome or Brave with JavaScript enabled.');
  const send = window.popupAPI.runtime.sendMessage;
  const stop = () => { music.pause(); lesson.pause(); };
  window.addEventListener('pagehide', stop);
  result.textContent = 'Ready. No audio plays until you start.';
  run.disabled = false;
  run.onclick = async () => {
    run.disabled = true;
    let expired = false;
    const limit = setTimeout(() => {
      expired = true;
      stop();
      result.textContent = 'Check timed out. Reload to try again.';
    }, 9000);
    try {
      stop();
      for (const [key,value] of Object.entries({enabled:true,mode:'smart',youtube:true,delay:1000})) {
        await send({type:'set',key,value});
      }
      await send({type:'mark',tab:2,doc:'doc2',marked:false});
      if (expired) return;
      result.textContent = 'Playing music…';
      await music.play();
      await wait(450);
      if (expired) return;
      if (music.paused || music.currentTime === 0) throw new Error('Music did not start.');
      result.textContent = 'Starting the lesson…';
      await lesson.play();
      await until(() => music.paused, 1200, 'Music did not pause.');
      if (!(await send({type:'get'})).pending) throw new Error('Auto-resume was not scheduled.');
      await wait(550);
      if (lesson.paused || !music.paused) throw new Error('Playback changed during the lesson.');
      result.textContent = 'Music paused. Checking the one-second delay…';
      const start = performance.now();
      lesson.pause();
      await until(() => !music.paused, 2600, 'Music did not resume.');
      const elapsed = performance.now() - start;
      const position = music.currentTime;
      await wait(300);
      if (elapsed < 950 || music.currentTime <= position) throw new Error('Resume timing or playback failed.');
      result.textContent = 'Passed. Music paused and resumed after ' + (elapsed / 1000).toFixed(2) + ' s.';
    } catch (error) {
      if (!expired) result.textContent = 'Check incomplete. ' + error.message;
    } finally {
      clearTimeout(limit);
      stop();
      run.disabled = false;
    }
  };
}
prepare().catch(error => { result.textContent = error.message; });
