const music = location.search === '?music';
const child = location.search === '?frame';
const label = music ? 'Music' : child ? 'Embedded' : 'Tutorial';
document.title = label + ' · AudioFlow lab';
document.querySelector('h1').textContent = label + ' tab';
document.querySelector('#hint').textContent = music
  ? 'Choose “Use this tab for music” in AudioFlow, then play the quiet test tone.'
  : 'Play this after starting the music. Pause it to check automatic resume.';
if (child) {
  document.body.className = 'child';
  for (const el of document.querySelectorAll('header, h1, #hint, #tools')) el.hidden = true;
  document.querySelector('header').style.display = document.querySelector('#tools').style.display = 'none';
}

// A quiet 12-second mono PCM WAV synthesized in memory. No media downloads.
function tone(frequency) {
  const rate = 8000;
  const samples = 12 * rate;
  const buffer = new ArrayBuffer(44 + 2 * samples);
  const view = new DataView(buffer);
  const write = (offset, word) => [...word].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + 2 * samples, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, 2 * samples, true);
  for (let i = 0; i < samples; i++) {
    view.setInt16(44 + i * 2, Math.round(350 * Math.sin(2 * Math.PI * frequency * i / rate)), true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

let counter = 0;
function addPlayer() {
  const n = ++counter;
  const row = document.createElement('article');
  const heading = document.createElement('h2');
  const output = document.createElement('output');
  heading.append(label + ' ' + n + ' · ', output);
  const controls = document.createElement('div');
  controls.className = 'controls';
  const sound = document.createElement('audio');
  sound.loop = true;
  sound.src = tone((music ? 220 : 330) + 25 * n);
  const update = () => {
    output.textContent = (sound.ended ? 'Ended' : sound.paused ? 'Paused' : 'Playing') +
      (sound.muted ? ' (muted)' : '');
  };
  for (const name of ['playing', 'pause', 'ended', 'volumechange', 'emptied', 'error']) {
    sound.addEventListener(name, () => {
      update();
      const item = document.createElement('li');
      item.textContent = new Date().toLocaleTimeString() + ' · ' + label + ' ' + n + ' · ' + name;
      document.querySelector('ol').prepend(item);
    });
  }
  function button(text, fn) {
    const el = document.createElement('button');
    el.textContent = text;
    el.onclick = () => fn(el);
    controls.append(el);
  }
  button('Play', () => sound.play().catch(e => { output.textContent = e.name; }));
  button('Pause', () => sound.pause());
  button('Mute', el => { sound.muted = !sound.muted; el.textContent = sound.muted ? 'Unmute' : 'Mute'; });
  button('End soon', () => { sound.loop = false; sound.currentTime = 11.5; });
  button('Change track', () => {
    URL.revokeObjectURL(sound.src);
    sound.src = tone(444);
    sound.load();
  });
  button('Remove', () => {
    sound.pause();
    URL.revokeObjectURL(sound.src);
    row.remove();
  });
  row.append(heading, sound, controls);
  document.querySelector('section').append(row);
  update();
}
document.querySelector('#add').onclick = addPlayer;
document.querySelector('#embed').onclick = () => {
  const frame = document.createElement('iframe');
  frame.title = 'Embedded tutorial';
  frame.src = '?frame';
  document.querySelector('section').append(frame);
};
addPlayer();
