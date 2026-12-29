// Runs the drawings in this folder: fills {{ names }} from renderVals(), sc-if, sc-for and onClick, and draws again after
// setState. For looking at a design only. Nothing in the apps uses it.
window.DCLogic = class { constructor(p) { this.props = p || {}; } setState(x) { this.state = Object.assign({}, this.state, x); window.__draw(); } };
addEventListener('DOMContentLoaded', () => {
  const x = document.querySelector('x-dc'), tpl = document.createElement('div');
  const hel = x.querySelector('helmet'); if (hel) { document.head.append(...hel.childNodes); hel.remove(); }
  tpl.append(...x.childNodes);
  const C = new Function(document.querySelector('[data-dc-script]').textContent + ';return Component')();
  const c = window.__c = new C({});
  const get = (s, p) => p.trim().split('.').reduce((o, k) => { if (o == null || !(k in Object(o))) { console.error('MISSING ' + p); return undefined; } return o[k]; }, s);
  const H = /\{\{\s*([\w.]+)\s*\}\}/g, W = /^\{\{\s*([\w.]+)\s*\}\}$/;
  const kids = (n, s, out) => { for (const k of n.childNodes) one(k, s, out); };
  const one = (n, s, out) => {
    if (n.nodeType === 3) return out.append(n.textContent.replace(H, (_, p) => get(s, p)));
    if (n.nodeType !== 1) return;
    const t = n.tagName.toLowerCase();
    if (t === 'sc-if') { if (get(s, n.getAttribute('value').match(W)[1])) kids(n, s, out); return; }
    if (t === 'sc-for') { for (const it of get(s, n.getAttribute('list').match(W)[1])) kids(n, { ...s, [n.getAttribute('as')]: it }, out); return; }
    const e = n.cloneNode(false);
    for (const a of [...n.attributes]) {
      const m = a.value.match(W);
      if (/^on/.test(a.name)) { e.removeAttribute(a.name); e.addEventListener(a.name.slice(2), get(s, m[1])); } else e.setAttribute(a.name, a.value.replace(H, (_, p) => get(s, p)));
    }
    out.append(e); kids(n, s, e);
  };
  (window.__draw = () => { const f = document.createDocumentFragment(); kids(tpl, c.renderVals(), f); x.replaceChildren(f); })();
});
