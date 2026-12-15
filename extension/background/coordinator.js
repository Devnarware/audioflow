// This file has no Chrome dependencies. A single writer calls it in event order.
export function newSession() {
  return { frames: [], marks: [], serial: 0, quietSince: null, problem: null };
}

export function removeTab(state, tab) {
  state.frames = state.frames.filter(frame => frame.tab !== tab);
  state.marks = state.marks.filter(id => id !== tab);
}

export function removeDocument(state, doc) {
  const frame = state.frames.find(item => item.doc === doc);
  if (frame?.frame === 0) removeTab(state, frame.tab);
  else state.frames = state.frames.filter(item => item.doc !== doc);
}

export function isActive(player) {
  return !player.muted && player.started &&
    (player.status === 'playing' || player.status === 'waiting');
}

// A full frame snapshot also tells us which elements no longer exist.
export function observe(state, source, report, receipt = null, now = Date.now()) {
  let frame = state.frames.find(item => item.doc === source.doc);
  if (frame && report.revision <= frame.revision) return false;
  if (!frame) {
    const old = state.frames.find(item => item.tab === source.tab && item.frame === source.frame);
    if (old) removeDocument(state, old.doc);
    frame = { ...source, players: [] };
    state.frames.push(frame);
  }
  const previous = new Map(frame.players.map(player => [player.id, player]));
  frame.revision = report.revision;
  frame.players = report.players.map(data => {
    const old = previous.get(data.id);
    const sameRun = old?.run === data.run;
    const active = isActive(data);
    const start = active && (!sameRun || !isActive(old));
    const justPaused = receipt?.kind === 'pause' && receipt.id === data.id &&
      receipt.run === data.run && receipt.token === data.token;
    // A cancelled music hold is still useful feedback. An exclusive pause
    // must never become a music hold when the tab is marked later.
    const musicPause = sameRun && data.status === 'auto' &&
      (justPaused ? !receipt.watchReplay : old.musicPause && old.token === data.token);
    const ticket = justPaused && receipt.allowResume ? receipt.token : old?.ticket;
    const confirmed = sameRun && data.status === 'auto' && !data.muted &&
      ticket !== null && ticket === data.token;
    // Copy only protocol fields. The sender cannot set order, retries or eligibility.
    return {
      id: data.id, run: data.run, status: data.status, token: data.token,
      started: data.started, muted: data.muted, intent: data.intent,
      order: start ? ++state.serial : old?.order ?? 0,
      musicPause: Boolean(musicPause), ticket: confirmed ? ticket : null,
      attempted: old?.attempted ?? false,
      suppressedUntil: start && data.intent &&
        (data.gesture || now >= (old?.suppressedUntil ?? 0))
        ? null : old?.suppressedUntil ?? null,
      pausedFor: old?.pausedFor ?? null,
      exclusivePauses: old?.exclusivePauses ?? 0,
      lastPauseOrder: old?.lastPauseOrder ?? null,
      failed: sameRun && old.failed
    };
  });
  return true;
}

export function players(state, settings) {
  const tops = new Map(state.frames.filter(f => f.frame === 0).map(f => [f.tab, f]));
  return state.frames.flatMap(frame => {
    const top = tops.get(frame.tab);
    const marked = state.marks.includes(frame.tab);
    let role = marked || top?.service ? 'music' : 'foreground';
    if (!top || top.silenced || (!marked && top.service && !settings[top.service])) role = 'ignored';
    return frame.players.map(player => ({ frame, player, role }));
  });
}

export function cancelResume(state) {
  for (const frame of state.frames) {
    for (const player of frame.players) player.ticket = null;
  }
  state.quietSince = null;
}

export function resetPolicy(state) {
  cancelResume(state);
  for (const frame of state.frames) {
    for (const player of frame.players) {
      player.musicPause = player.attempted = player.failed = false;
      player.suppressedUntil = player.lastPauseOrder = player.pausedFor = null;
      player.exclusivePauses = 0;
    }
  }
  state.problem = null;
}

function action(kind, entry) {
  const { frame, player } = entry;
  return { kind, tab: frame.tab, doc: frame.doc, id: player.id, run: player.run };
}

function pause(state, entry, allowResume) {
  const token = ++state.serial;
  // Only a matching reply to this command can mint a resume ticket.
  return { ...action('pause', entry), token, allowResume };
}

function exclusive(state, active, now) {
  cancelResume(state);
  if (active.length <= 1) {
    // Keep the loser's guard while the winner plays. It prevents a site's
    // immediate programmatic replay from stealing focus back.
    if (active[0]) active[0].player.suppressedUntil = null;
    return [];
  }
  // Activation can remain true for a few seconds after a gesture. Never
  // turn an immediate replay by a site into a new command exchange.
  const guarded = player => player.suppressedUntil !== null;
  const rank = ({ player }) => (guarded(player) ? 0 : player.intent ? 2 : 1);
  const [winner, ...others] = active.sort((a, b) =>
    rank(b) - rank(a) || b.player.order - a.player.order);
  winner.player.suppressedUntil = null;
  // Suppression prevents a replay from winning, not from being paused.
  // Issue one command per audible start. Stop fighting a site that continually
  // restarts itself after the original pause and two corrective pauses.
  const commands = [];
  for (const entry of others) {
    const { player } = entry;
    if (player.failed || player.lastPauseOrder === player.order) continue;
    // Scope the retry budget to the competing playback, so a later
    // interruption gets its own attempts even when the same player returns.
    if (!guarded(player) || player.pausedFor !== winner.player.order) player.exclusivePauses = 0;
    if (player.exclusivePauses >= 3) {
      player.failed = true;
      state.problem = 'pause';
      continue;
    }
    player.pausedFor = winner.player.order;
    player.lastPauseOrder = player.order;
    player.exclusivePauses++;
    player.suppressedUntil = now + 750;
    commands.push({ ...pause(state, entry, false), watchReplay: true });
  }
  return commands;
}

// Returns commands for the transport and the next time to check quiet playback.
// A resume always gets a second evaluation against fresh document reports.
export function plan(state, settings, now) {
  const entries = players(state, settings);
  const active = entries.filter(entry => entry.role !== 'ignored' && isActive(entry.player));
  const commands = [];
  if (!settings.enabled) {
    resetPolicy(state);
    return { commands, due: null };
  }
  if (settings.mode === 'exclusive') return { commands: exclusive(state, active, now), due: null };

  const busy = active.some(entry => entry.role === 'foreground');
  // A new music start supersedes earlier holds. Multiple players that were
  // already playing together before a single interruption still resume together.
  const latestMusic = active.reduce((order, { player, role }) =>
    role === 'music' ? Math.max(order, player.order) : order, 0);
  for (const entry of entries) {
    const { player, role } = entry;
    if (role !== 'music') player.musicPause = false;
    if (role !== 'music' || !settings.autoResume ||
        (player.ticket !== null && player.ticket < latestMusic)) player.ticket = null;
    if (!busy || role !== 'music') {
      player.attempted = false;
      player.failed = false;
    }
    if (busy && role === 'music' && isActive(player) && !player.attempted && !player.failed) {
      // One attempt per element per interruption. Respect manual restarts.
      player.attempted = true;
      commands.push(pause(state, entry, settings.autoResume));
    }
  }
  const waiting = entries.filter(({ player }) =>
    player.status === 'auto' && player.ticket !== null && player.token === player.ticket);
  if (busy || !waiting.length) {
    state.quietSince = null;
    return { commands, due: null };
  }
  state.quietSince ??= now;
  const due = state.quietSince + settings.delay;
  if (now >= due) {
    for (const entry of waiting) {
      commands.push({ ...action('resume', entry), token: entry.player.ticket });
    }
  }
  return { commands, due };
}

export function commandFailed(state, command, reason) {
  const frame = state.frames.find(f => f.doc === command.doc);
  const player = frame?.players.find(p => p.id === command.id && p.run === command.run);
  if (player) {
    player.ticket = null;
    player.failed = true;
  }
  state.problem = reason;
}

export function status(state, settings, tab) {
  const entries = players(state, settings).filter(e => e.role !== 'ignored');
  const playing = entries.filter(e => isActive(e.player));
  const count = role => playing.filter(e => e.role === role).length;
  const top = state.frames.find(f => f.tab === tab && f.frame === 0);
  return {
    settings, tab, doc: top?.doc ?? null, marked: state.marks.includes(tab),
    service: top?.service ?? null, music: count('music'), foreground: count('foreground'),
    paused: entries.filter(e => e.role === 'music' && e.player.musicPause).length,
    silentMusic: entries.some(e => e.role === 'music' && e.player.started && e.player.muted),
    pending: entries.filter(e => e.player.status === 'auto' && e.player.ticket !== null).length,
    problem: state.problem
  };
}
