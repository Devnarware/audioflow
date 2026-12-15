// Main-world hook to expose detached HTMLMediaElement instances (e.g. new Audio())
// to the isolated-world observer via a native DOM Event target reference.
(() => {
  if (typeof HTMLMediaElement !== 'function' || typeof MouseEvent !== 'function') return;
  const proto = HTMLMediaElement.prototype;
  const origPlay = proto.play;
  if (typeof origPlay !== 'function') return;
  const OrigMouseEvent = MouseEvent;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const isConnected = Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected')?.get;

  proto.play = function play(...args) {
    try {
      const connected = isConnected ? isConnected.call(this) : this.isConnected;
      if (this instanceof HTMLMediaElement && !connected) {
        dispatch.call(document, new OrigMouseEvent('__af_media__', { relatedTarget: this }));
      }
    } catch { /* Never block or break site playback. */ }
    return origPlay.apply(this, args);
  };
})();
