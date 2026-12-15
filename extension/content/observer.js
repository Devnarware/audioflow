// Classic script in Chromium's isolated world. No page globals or page messages.
(() => {
  const events = ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled',
    'volumechange', 'emptied', 'loadedmetadata', 'canplay', 'seeking', 'seeked'];
  const elements = new Map();
  const ids = new WeakMap();
  const detached = new WeakSet();
  const watched = new WeakSet();
  let nextId = 0;
  let nextRun = 0;
  let revision = 0;
  let last = '';
  let hidden = false;
  let disposed = false;
  // Only distinguish a new gesture from lingering activation immediately
  // after a pause in one-at-a-time mode. Never read or store key values.
  let gestureUntil = 0;
  let inheritedActivationUntil = 0;
  let guard;
  let wakeControl = () => {};

  function watchForReplay() {
    guard?.abort();
    gestureUntil = 0;
    guard = new AbortController();
    // Chromium can keep transient activation from the previous click for
    // several seconds. During that interval require a new trusted gesture.
    const now = performance.now();
    inheritedActivationUntil = navigator.userActivation?.isActive ? now + 5000 : 0;
    const until = Math.max(now + 750, inheritedActivationUntil);
    const remember = event => {
      if (event.isTrusted && !event.repeat && performance.now() < until) {
        gestureUntil = performance.now() + 750;
        inheritedActivationUntil = 0;
        guard.abort();
      }
    };
    const options = { capture: true, passive: true, signal: guard.signal };
    document.addEventListener('pointerdown', remember, options);
    document.addEventListener('click', remember, options);
    document.addEventListener('keydown', remember, options);
    const current = guard;
    setTimeout(() => current.abort(), until - now);
  }

  function hasActivation() {
    return navigator.userActivation?.isActive === true && performance.now() >= inheritedActivationUntil;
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

  function attachDetached(el) {
    if (watched.has(el)) return;
    watched.add(el);
    for (const name of events) el.addEventListener?.(name, handleMedia, true);
  }

  function detachListeners(el) {
    if (!watched.has(el)) return;
    watched.delete(el);
    for (const name of events) el.removeEventListener?.(name, handleMedia, true);
  }

  function track(el, allowDetached = false) {
    if (el.ownerDocument !== document) return;
    if (!el.isConnected && !allowDetached && !detached.has(el)) return;
    if (!el.isConnected) {
      detached.add(el);
      attachDetached(el);
    }
    if (!ids.has(el)) ids.set(el, ++nextId);
    if (!elements.has(el)) {
      elements.set(el, { id: ids.get(el), run: 0, live: false, started: false,
        waiting: false, intent: false, gesture: false, hold: null, muted: false });
    }
  }

  function scan(node) {
    if (node instanceof HTMLMediaElement) track(node);
    else node.querySelectorAll('video,audio').forEach(el => track(el));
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
    const muted = el.muted || el.volume === 0;
    const starting = !info.live || event === 'emptied';
    if (starting) {
      // Reused detached elements may have left the active map between runs.
      info.run = ++nextRun;
      info.live = true;
      info.started = false;
    }
    // Muted autoplay has no claim on focus. When the user unmutes it, sample
    // intent at the audible transition, including volume zero to nonzero.
    if (starting || (info.muted && !muted)) {
      const consumeGesture = !muted && !(readControl && !el.isConnected && readControl());
      info.gesture = consumeGesture && gestureUntil > 0 && performance.now() < gestureUntil;
      if (info.gesture) gestureUntil = 0;
      info.intent = info.gesture || hasActivation();
    }
    info.muted = muted;
    if (event === 'waiting' || event === 'stalled' || event === 'seeking') {
      info.waiting = true;
    } else if (event === 'playing' || (el.readyState >= 3 && !el.seeking)) {
      info.started = true;
      info.waiting = false;
    }
  }

  // Some sites play through detached media. Use their persistent player
  // controls in the top page when available so site UI stays in sync.
  // Track identities never leave this script.
  const host = window === window.top ? document.location?.hostname : '';
  const soundcloud = host === 'soundcloud.com' || Boolean(host?.endsWith('.soundcloud.com'));
  const readControl = soundcloud ? readSoundCloud : host === 'open.spotify.com' ? readSpotify : null;
  let controlRun = 0;
  let control = null;
  let changingControl = false;

  function readSoundCloud() {
    // Track pages also have Play buttons for recommendations. Only the
    // bottom bar follows the current track across in-site navigation.
    const bar = document.querySelector('.playControls, .playControls__inner');
    if (!bar) return null;
    const button = bar.querySelector('button.playControls__play, button.playControl, button[aria-label="Play current"], button[aria-label="Pause current"]');
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true' ||
        button.classList?.contains('disabled')) return null;
    const link = bar.querySelector('a.playbackSoundBadge__titleLink, a[aria-label^="Current track:"]');
    const titleNode = link || bar.querySelector('.playbackSoundBadge__title, .playbackSoundBadge [title], .playbackSoundBadge');
    const track = link?.getAttribute('href')?.split(/[?#]/)[0] ||
      titleNode?.getAttribute?.('title')?.trim() ||
      titleNode?.textContent?.trim();
    if (!track) return null;
    const label = button.getAttribute('aria-label')?.trim().toLowerCase();
    const playing = Boolean(button.classList?.contains('playing')) ||
      label === 'pause current' || label === 'pause';
    const muted = Boolean(bar.querySelector(
      '.volume.muted, .volume[data-level="0"], .volume__sliderWrapper[aria-valuenow="0"], [role="slider"][aria-label="Volume"][aria-valuenow="0"]'
    ));
    return { button, track, playing, muted };
  }

  function readSpotify() {
    const path = document.location.pathname;
    const preview = /^\/embed\/(?:track|album|playlist|episode|show)\/[a-z0-9]+\/?$/i.test(path);
    let buttons = preview
      ? document.querySelectorAll('button[data-testid="play-pause-button"]')
      : document.querySelectorAll('button[data-testid="control-button-playpause"]');
    if (preview && !buttons.length) {
      buttons = document.querySelectorAll('button[aria-label="Play" i],button[aria-label="Pause" i]');
    }
    // Single-track embeds can add a duplicate transport button when paused.
    // Require matching transport buttons to agree, and click only the original.
    if (!buttons.length || buttons.length > 2) return null;
    const button = buttons[0];
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') return null;
    const labels = [...buttons].map(b => b.getAttribute('aria-label')?.trim().toLowerCase());
    if (labels.some(l => l !== labels[0])) return null;
    const label = labels[0];
    let playing = label === 'pause' || Boolean(label?.startsWith('pause '));
    let paused = label === 'play' || Boolean(label?.startsWith('play '));
    if (!playing && !paused && !preview && button.getAttribute('data-testid') === 'control-button-playpause') {
      const ms = navigator.mediaSession?.playbackState;
      if (ms === 'playing') playing = true;
      else if (ms === 'paused' || ms === 'none') paused = true;
    }
    if (!playing && !paused) return null;
    const widgetLink = preview ? null : document.querySelector(
      '[data-testid="now-playing-widget"] a[href*="/track/"], [data-testid="now-playing-widget"] a[href*="/episode/"], [data-testid="now-playing-widget"] a[href*="/album/"], [data-testid="now-playing-widget"] a[data-testid="context-item-link"]'
    );
    const track = preview ? path : (
      widgetLink?.getAttribute('href') ||
      document.querySelector('[data-testid="now-playing-widget"] [data-testid="context-item-info-title"]')?.textContent?.trim() ||
      document.querySelector('[data-testid="now-playing-widget"]')?.textContent?.trim() ||
      navigator.mediaSession?.metadata?.title ||
      null
    );
    if (!track) return null;
    const muted = !preview && Boolean(document.querySelector(
      'button[data-testid="volume-bar-toggle-mute-button"][aria-label*="unmute" i], [data-testid="volume-bar"] [aria-valuenow="0"]'
    ));
    return { button, track, playing, muted };
  }

  function syncControl(live = readControl()) {
    if (!live) return control = null;
    const same = live.track === control?.track;
    const now = performance.now();
    const unmuted = same && live.playing && control.muted && !live.muted;
    if (!same || (live.playing && !control.playing) || unmuted) {
      const gesture = !live.muted && gestureUntil > 0 && now < gestureUntil;
      if (live.playing && gesture) gestureUntil = 0;
      const recentIntent = same && control.intent && !control.playing &&
        control.token === null && (now - control.at) < 10000;
      control = { run: ++controlRun, token: null, gesture, at: now,
        intent: gesture || recentIntent || hasActivation() };
    }
    Object.assign(control, live);
    if (live.playing || live.muted) control.token = null;
    const { run, playing, token, muted, gesture, intent } = control;
    return { id: 0, run, status: playing ? 'playing' : token !== null ? 'auto' : 'paused',
      started: playing, muted, intent, gesture, token };
  }

  function waitControlStep(ms) {
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (typeof clearTimeout === 'function') clearTimeout(timer);
        if (wakeControl === finish) wakeControl = () => {};
        resolve();
      };
      const timer = setTimeout(finish, ms);
      wakeControl = finish;
    });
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
      // a resume. Wake immediately on DOM or media changes to avoid background
      // timer throttling delays, and always re-check state after waking.
      const until = performance.now() + 1800;
      for (;;) {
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
        const remaining = until - performance.now();
        if (remaining <= 0) return false;
        await waitControlStep(Math.min(120, remaining));
      }
    } finally {
      wakeControl();
      changingControl = false;
    }
  }

  function snapshot() {
    const connected = [];
    const detachedList = [];
    for (const [el, info] of elements) {
      const isDetached = !el.isConnected && detached.has(el);
      if ((!el.isConnected && !isDetached) || el.ownerDocument !== document) {
        detachListeners(el);
        elements.delete(el);
        continue;
      }
      refresh(el, info);
      if (isDetached && !info.hold && (el.paused || el.ended)) {
        // Only the element itself owns its listeners. With no strong map
        // entry it can be collected, or rejoin on its next native play event.
        elements.delete(el);
        continue;
      }
      const status = el.ended ? 'ended' : el.paused ? (info.hold ? 'auto' : 'paused') :
        info.waiting ? 'waiting' : info.started ? 'playing' : 'starting';
      const entry = {
        id: info.id, run: info.run, status, started: info.started, intent: info.intent, gesture: info.gesture,
        muted: el.muted || el.volume === 0, token: info.hold?.token ?? null
      };
      if (isDetached) detachedList.push(entry);
      else connected.push(entry);
    }

    let players;
    if (readControl) {
      // Prefer a real audible/held connected player, ignoring muted background/ad video.
      const hasConnectedLive = connected.some(p => (!p.muted && p.started) || p.status === 'auto');
      const hasDetachedHold = detachedList.some(p => p.status === 'auto');
      if (hasConnectedLive) {
        control = null;
        players = connected;
      } else if (!hasDetachedHold) {
        const live = readControl();
        const fallback = syncControl(live);
        players = fallback ? [...connected, fallback] : [...connected, ...detachedList];
      } else {
        control = null;
        players = [...connected, ...detachedList];
      }
    } else {
      players = [...connected, ...detachedList];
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
    if (hidden || disposed) return;
    const el = event.target;
    if (!(el instanceof HTMLMediaElement) || !event.isTrusted) return;
    if (event.currentTarget === el && el.isConnected) return;
    track(el);
    const info = elements.get(el);
    if (!info) return;
    refresh(el, info, event.type);
    wakeControl();
    report();
  }

  function onDetachedMedia(event) {
    if (hidden || disposed) return;
    const el = event.relatedTarget;
    if (!(el instanceof HTMLMediaElement) || el.ownerDocument !== document) return;
    // The main-world hook runs before play(). Avoid retaining a pending
    // player if play() rejects and no native media event ever arrives.
    if (!el.isConnected && el.paused) {
      detached.add(el);
      attachDetached(el);
      return;
    }
    const existed = elements.has(el);
    track(el, true);
    const info = elements.get(el);
    if (!info) return;
    if (!existed) {
      refresh(el, info, 'play');
      wakeControl();
      report();
    }
  }

  function command(request) {
    const pair = [...elements].find(([, info]) => info.id === request.id);
    if (!pair) return false;
    const [el, info] = pair;
    refresh(el, info);
    if ((!el.isConnected && !detached.has(el)) || el.ownerDocument !== document || el.ended ||
        el.muted || el.volume === 0 || info.run !== request.run) return false;
    if (request.kind === 'pause') {
      if (el.paused || !info.started) return false;
      gestureUntil = 0;
      el.pause();
      if (!el.paused) return false;
      if (request.watchReplay) watchForReplay();
      // A synchronous pause listener may already have retired this entry.
      if (!el.isConnected && detached.has(el)) elements.set(el, info);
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
    if (changed) {
      wakeControl();
      report();
    }
  });

  function start() {
    hidden = false;
    scan(document);
    const attributeFilter = ['src'];
    if (readControl) attributeFilter.push('aria-label', 'disabled', 'aria-disabled', 'href');
    if (soundcloud) attributeFilter.push('class', 'aria-valuenow', 'data-level', 'title');
    changes.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter });
    if (window === window.top || elements.size) report(true);
    else last = '[]';
  }

  function hide() {
    hidden = true;
    inheritedActivationUntil = gestureUntil = 0;
    guard?.abort();
    wakeControl();
    control = null;
    changes.disconnect?.();
    for (const el of elements.keys()) detachListeners(el);
    elements.clear();
    send({ type: 'leave' });
  }

  function show(event) {
    if (event.persisted) start();
  }

  function dispose() {
    disposed = true;
    inheritedActivationUntil = gestureUntil = 0;
    guard?.abort();
    wakeControl();
    control = null;
    changes.disconnect?.();
    for (const el of elements.keys()) detachListeners(el);
    elements.clear();
    for (const name of events) document.removeEventListener(name, handleMedia, true);
    document.removeEventListener('__af_media__', onDetachedMedia, true);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  }

  for (const name of events) document.addEventListener(name, handleMedia, true);
  document.addEventListener('__af_media__', onDetachedMedia, true);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  chrome.runtime.onMessage.addListener(receive);
  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
