const statuses = new Set(['starting', 'playing', 'waiting', 'paused', 'auto', 'ended']);
const natural = value => Number.isSafeInteger(value) && value >= 0;

export function validReport(report) {
  if (!natural(report?.revision) || !Array.isArray(report.players)) return false;
  const ids = new Set();
  for (const player of report.players) {
    if (!natural(player?.id) || ids.has(player.id) || !natural(player.run) ||
        !statuses.has(player.status) || typeof player.muted !== 'boolean' ||
        typeof player.intent !== 'boolean' ||
        (player.gesture !== undefined && typeof player.gesture !== 'boolean') ||
        typeof player.started !== 'boolean') return false;
    if (player.status === 'auto' ? !natural(player.token) : player.token !== null) return false;
    ids.add(player.id);
  }
  return true;
}

// Derive the tab role from the browser-supplied top document, never the player URL.
export function serviceFor(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  if (host === 'music.youtube.com') return 'youtube';
  if (host === 'open.spotify.com') return 'spotify';
  if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com')) return 'soundcloud';
  return null;
}

export function frameFrom(sender, leaving = false) {
  // A pagehide message can arrive after the browser has archived the page.
  const lifecycle = sender.documentLifecycle;
  const departing = leaving && (lifecycle === 'cached' || lifecycle === 'pending_deletion');
  if (!natural(sender.tab?.id) || !natural(sender.frameId) ||
      typeof sender.documentId !== 'string' || !sender.documentId ||
      (lifecycle && lifecycle !== 'active' && !departing)) return null;
  return {
    tab: sender.tab.id, frame: sender.frameId, doc: sender.documentId,
    service: sender.frameId === 0 ? serviceFor(sender.url) : null,
    silenced: Boolean(sender.tab.mutedInfo?.muted)
  };
}
