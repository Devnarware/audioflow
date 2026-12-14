import assert from 'node:assert/strict';

export class Option {
  constructor(label, value) { Object.assign(this, { label, value }); }
}

export function controls(html) {
  function control(tag) {
    const listeners = {};
    return {
      hidden: /\shidden\b/.test(tag), disabled: /\sdisabled\b/.test(tag), dataset: {},
      value: tag.match(/value="([^"]+)"/)?.[1], options: [],
      addEventListener(name, fn) { listeners[name] = fn; },
      setAttribute(key, value) { this[key] = value; },
      add(option) { this.options.push(option.value); },
      focus() { document.activeElement = this; },
      async fire(event, update = {}) {
        assert.ok(!this.disabled && !this.hidden, 'control must be available');
        Object.assign(this, update);
        await listeners[event]({ target: this });
        await new Promise(resolve => setImmediate(resolve));
      }
    };
  }
  const nodes = {};
  const radios = [];
  for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) {
    const id = tag.match(/\sid="([^"]+)"/)?.[1];
    const node = control(tag);
    if (id) {
      assert.ok(!nodes[id], 'duplicate id ' + id);
      nodes[id] = node;
    }
    if (tag.includes('name="mode"')) radios.push(node);
    if (tag.includes('class="status"')) nodes.status = node;
    if (tag.includes('class="warning"')) nodes.warning = node;
  }
  const document = {
    getElementById: id => nodes[id],
    querySelector: name => nodes[name.slice(1)],
    querySelectorAll: name => name === '[name="mode"]' ? radios : []
  };
  return { document, nodes, radios };
}
