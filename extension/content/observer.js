// Classic script in Chromium's isolated world. No page globals or page messages.
(() => {
  const events = ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled',
    'volumechange', 'emptied', 'loadedmetadata', 'canplay', 'seeking', 'seeked'];
  const elements = new Map();
  const ids = new WeakMap();
  let nextId = 0;
  let revision = 0;
  let last = '';
  let hidden = false;
  let disposed = false;
  // Only distinguish a new gesture from lingering activation immediately
  // after a pause in one-at-a-time mode. Never read or store key values.
  let gestureUntil = 0;
  let guard;

  function watchForReplay() {
    guard?.abort();
    gestureUntil = 0;
    guard = new AbortController();
    const until = performance.now() + 750;
    const remember = event => {
      if (event.isTrusted && !event.repeat && performance.now() < until) {
        gestureUntil = until;
        guard.abort();
      }
    };
    const options = { capture: true, passive: true, signal: guard.signal };
    document.addEventListener('click', remember, options);
    document.addEventListener('keydown', remember, options);
    const current = guard;
    setTimeout(() => current.abort(), 750);
  }

  function send(message) {
    if (disposed) return;
    try {
      chrome.runtime.sendMessage(message).catch(error => {
        if (!chrome.runtime?.id) dispose();
        else console.warn('AudioFlow could not report playback.', error.message);
      });
    } catch (error) {
      // An updated or unloaded extension invalidates existing content scripts.
      if (!chrome.runtime?.id) dispose();
      else console.warn('AudioFlow connection failed.', error.message);
    }
  }

  function track(el) {
    if (!el.isConnected || el.ownerDocument !== document) return;
    if (!ids.has(el)) ids.set(el, ++nextId);
    if (!elements.has(el)) {
      elements.set(el, { id: ids.get(el), run: 0, live: false, started: false,
        waiting: false, intent: false, gesture: false, hold: null });
    }
  }

  function scan(node) {
    if (node instanceof HTMLMediaElement) track(node);
    else node.querySelectorAll('video,audio').forEach(track);
  }

  function refresh(el, info, event) {
    const hold = info.hold;
    if (hold && (!el.paused || el.ended || event === 'play' || event === 'emptied' ||
        hold.src !== el.currentSrc || hold.object !== el.srcObject || hold.attr !== el.getAttribute('src'))) {
      info.hold = null;
    }
    if (el.paused || el.ended) {
      info.live = info.started = info.waiting = false;
      return;
    }
    if (!info.live || event === 'emptied') {
      info.run++;
      info.live = true;
      info.gesture = gestureUntil > 0 && performance.now() < gestureUntil;
      gestureUntil = 0;
      info.intent = info.gesture || navigator.userActivation?.isActive === true;
      info.started = false;
    }
    if (event === 'waiting' || event === 'stalled' || event === 'seeking') {
      info.waiting = true;
    } else if (event === 'playing' || (el.readyState >= 3 && !el.seeking)) {
      info.started = true;
      info.waiting = false;
    }
  }

  // Some sites play through detached media. Use their persistent player
  // controls only in the top page. Track identities never leave this script.
  const host = window === window.top ? document.location?.hostname : '';
  const soundcloud = ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'].includes(host);
  const readControl = soundcloud ? readSoundCloud : host === 'open.spotify.com' ? readSpotify : null;
  let controlRun = 0;
  let control = null;
  let changingControl = false;

  function readSoundCloud() {
    // The track page also has Play buttons for recommendations. Only the
    // bottom bar follows the current track across in-site navigation.
    const bar = document.querySelector('.playControls, .playControls__inner');
    if (!bar) return null;
    const button = bar.querySelector('button.playControls__play, button.playControl, button[aria-label="Play current"], button[aria-label="Pause current"]');
    const link = bar.querySelector('a.playbackSoundBadge__titleLink, a[aria-label^="Current track:"]');
    const track = link?.getAttribute('href')?.split(/[?#]/)[0];
    if (!button || !track || button.disabled || button.getAttribute('aria-disabled') === 'true') return null;
    const label = button.getAttribute('aria-label')?.trim().toLowerCase();
    const playing = label === 'pause current' || (label !== 'play current' && button.classList.contains('playing'));
    const muted = Boolean(bar.querySelector('.volume.muted, .volume__sliderWrapper[aria-valuenow="0"], [role="slider"][aria-label="Volume"][aria-valuenow="0"]'));
    return { button, track, playing, muted };
  }

  function readSpotify() {
    const path = document.location.pathname;
    const preview = /^\/embed\/track\/[a-z0-9]+\/?$/i.test(path);
    const selector = preview
      ? 'button[aria-label="Play" i],button[aria-label="Pause" i]'
      : 'button[data-testid="control-button-playpause"]';
    const buttons = document.querySelectorAll(selector);
    // The single-track embed adds a duplicate transport to a promotion
    // when paused. Require both to agree, and click only the original.
    if (buttons.length !== 1 && !(preview && buttons.length === 2 &&
        buttons[0].getAttribute('aria-label') === buttons[1].getAttribute('aria-label'))) return null;
    const button = buttons[0];
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') return null;
    const label = button.getAttribute('aria-label')?.toLowerCase();
    if (label !== 'play' && label !== 'pause') return null;
    const track = preview ? path : document.querySelector(
      '[data-testid="now-playing-widget"] a[href*="/track/"]'
    )?.getAttribute('href');
    if (!track) return null;
    const muted = !preview && Boolean(document.querySelector(
      'button[data-testid="volume-bar-toggle-mute-button"][aria-label="Unmute" i]'));
    return { button, track, playing: label === 'pause', muted };
  }

  function syncControl() {
    const live = readControl();
    if (!live) return control = null;
    const same = live.track === control?.track;
    if (!same || (live.playing && !control.playing)) {
      const gesture = gestureUntil > 0 && performance.now() < gestureUntil;
      if (live.playing) gestureUntil = 0;
      control = { run: ++controlRun, token: null, gesture, intent: gesture ||
        navigator.userActivation?.isActive === true };
    }
    Object.assign(control, live);
    if (live.playing || live.muted) control.token = null;
    const { run, playing, token, muted, gesture, intent } = control;
    return { id: 0, run, status: playing ? 'playing' : token !== null ? 'auto' : 'paused',
      started: playing, muted, intent, gesture, token };
  }

  async function toggleControl(request) {
    const player = snapshot().players.find(p => p.id === 0);
    const pausing = request.kind === 'pause';
    if (!player || player.muted || player.run !== request.run ||
        (pausing ? !player.started : player.token !== request.token)) return false;
    const { button, track } = control;
    control.token = null;
    changingControl = true;
    try {
      button.click();
      // Wait for the site's own UI to confirm the transition before granting
      // a resume. No repeated clicks, even if the player ignores the action.
      const until = performance.now() + 950;
      do {
        if (hidden || disposed) return false;
        const live = readControl();
        if (live && (live.track !== track || live.muted)) return false;
        if (live && live.playing !== pausing) {
          if (pausing) {
            control.token = request.token;
            if (request.watchReplay) watchForReplay();
          }
          return true;
        }
        await new Promise(resolve => setTimeout(resolve, 35));
      } while (performance.now() < until);
      return false;
    } finally {
      changingControl = false;
    }
  }

  function snapshot() {
    const players = [];
    for (const [el, info] of elements) {
      if (!el.isConnected || el.ownerDocument !== document) {
        elements.delete(el);
        continue;
      }
      refresh(el, info);
      const status = el.ended ? 'ended' : el.paused ? (info.hold ? 'auto' : 'paused') :
        info.waiting ? 'waiting' : info.started ? 'playing' : 'starting';
      players.push({
        id: info.id, run: info.run, status, started: info.started, intent: info.intent, gesture: info.gesture,
        muted: el.muted || el.volume === 0, token: info.hold?.token ?? null
      });
    }
    if (readControl) {
      // Prefer a real player, including muted media and existing holds.
      if (players.some(p => p.started || p.status === 'auto')) control = null;
      else {
        const fallback = syncControl();
        if (fallback) players.push(fallback);
      }
    }
    last = JSON.stringify(players);
    return { players, revision: ++revision };
  }

  function report(force = false) {
    if (disposed || hidden || changingControl) return;
    const previous = last;
    const data = snapshot();
    if (force || previous !== last) send({ type: 'report', data });
  }

  function handleMedia(event) {
    const el = event.target;
    if (!(el instanceof HTMLMediaElement) || !event.isTrusted) return;
    track(el);
    const info = elements.get(el);
    if (!info) return;
    refresh(el, info, event.type);
    report();
  }

  function command(request) {
    const pair = [...elements].find(([, info]) => info.id === request.id);
    if (!pair) return false;
    const [el, info] = pair;
    refresh(el, info);
    if (!el.isConnected || el.ownerDocument !== document || el.ended ||
        el.muted || el.volume === 0 || info.run !== request.run) return false;
    if (request.kind === 'pause') {
      if (el.paused || !info.started) return false;
      gestureUntil = 0;
      el.pause();
      if (!el.paused) return false;
      if (request.watchReplay) watchForReplay();
      info.hold = {
        token: request.token, src: el.currentSrc, object: el.srcObject, attr: el.getAttribute('src')
      };
      return true;
    }
    if (!el.paused || info.hold?.token !== request.token) return false;
    // Spend ownership before play(). A rejected promise never schedules a retry.
    info.hold = null;
    const promise = el.play();
    promise?.catch(() => {
      if (!hidden && !disposed && el.paused) {
        send({ type: 'rejected', id: info.id });
        report(true);
      }
    });
    return true;
  }

  function receive(message, sender, reply) {
    if (sender.id !== chrome.runtime.id || sender.tab || hidden || disposed) return;
    if (message?.type === 'probe') {
      reply({ ok: true, data: snapshot() });
    } else if (message?.type === 'control' && ['pause', 'resume'].includes(message.kind) &&
        [message.id, message.run, message.token].every(Number.isSafeInteger)) {
      if (readControl && message.id === 0) {
        toggleControl(message).catch(() => false).then(ok => reply({ ok, data: snapshot() }));
        return true;
      }
      let ok = false;
      try { ok = command(message); }
      catch { /* Report the failed command without exposing media URLs or site errors. */ }
      reply({ ok, data: snapshot() });
    }
  }

  const changes = new MutationObserver(records => {
    let changed = Boolean(readControl);
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.attributeName !== 'src') continue;
        const info = elements.get(record.target);
        if (info) {
          info.hold = null;
          changed = true;
        }
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const before = elements.size;
        scan(node);
        if (before !== elements.size) changed = true;
      }
      if (elements.size && record.removedNodes.length) changed = true;
    }
    if (changed) report();
  });

  function start() {
    hidden = false;
    scan(document);
    const attributeFilter = ['src'];
    if (readControl) attributeFilter.push('aria-label', 'disabled', 'aria-disabled', 'href');
    if (soundcloud) attributeFilter.push('class', 'aria-valuenow');
    changes.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter });
    if (window === window.top || elements.size) report(true);
    else last = '[]';
  }

  function hide() {
    hidden = true;
    gestureUntil = 0;
    guard?.abort();
    control = null;
    changes.disconnect();
    elements.clear();
    send({ type: 'leave' });
  }

  function show(event) {
    if (event.persisted) start();
  }

  function dispose() {
    disposed = true;
    gestureUntil = 0;
    guard?.abort();
    control = null;
    changes.disconnect();
    elements.clear();
    for (const name of events) document.removeEventListener(name, handleMedia, true);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  }

  for (const name of events) document.addEventListener(name, handleMedia, true);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  chrome.runtime.onMessage.addListener(receive);
  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
