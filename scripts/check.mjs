// Build a standalone local check. Each player runs the shipped observer in its
// own document. Only Chrome's messaging, tab metadata and storage are simulated.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const asset = file => read('extension/' + file);
const inline = file => asset(file).replace(/^import [^;]+;\s*/gm, '').replace(/^export /gm, '');
const logic = ['shared/settings.js', 'background/coordinator.js', 'background/protocol.js',
  'background/worker.js'].map(inline).join('\n');
const icon = readFileSync(new URL('../extension/icons/48.png', import.meta.url)).toString('base64');
const popup = asset('popup/popup.html')
  .replace('<link rel="stylesheet" href="popup.css">', '<style>' + asset('popup/popup.css') + '</style>')
  .replace('../icons/48.png', 'data:image/png;base64,' + icon)
  .replace('<script type="module" src="popup.js"></script>', '');
const tone = read('tests/fixture/fixture.js').match(/function tone\(frequency\)[\s\S]+?\n}/)[0];
const player = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  :root {color-scheme: light dark} body{margin:0} audio{width:100%;height:42px;display:block}
  </style><audio loop controls preload="auto"></audio></html>`;
const wrap = (code, api) => '(function(chrome){\n' + code + '\n})(' + api + ');';
const uiCode = wrap(inline('shared/settings.js') + '\n' + inline('popup/popup.js'), 'parent.popupAPI');
const observerCode = wrap(asset('content/observer.js'), 'parent.playerAPI(Number(window.name))');
const workerCode = wrap(logic, 'workerAPI');
const doc = (markup, code) => markup.replace('</html>', '<script>' + code + '</script></html>');
const assets = {popup: doc(popup, uiCode), player: doc(player, observerCode)};
const runner = read('tests/fixture/check.js')
  .replace('/*DOCUMENTS*/{}', () => JSON.stringify(assets).replaceAll('<', '\\u003c'))
  .replace('/*WORKER*/', () => workerCode).replace('/*TONE*/', () => tone);
for (const code of [uiCode, observerCode, runner]) new vm.Script(code);
if (/<\/script/i.test(runner)) throw new Error('Unexpected end of inline script');
const html = read('tests/fixture/check.html').replace('/*RUNNER*/', () => runner);
writeFileSync(process.argv[2] || 'AudioFlow-Check.html', html);
