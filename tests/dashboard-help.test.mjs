import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import ts from 'typescript';
import * as runtime from 'react/jsx-runtime';
import { getEgyptianHelp, egyptianHelpKeys } from '../src/utils/egyptianHelp.js';

test('every registered dashboard note is Arabic and financial contexts stay distinct', () => {
  for (const key of egyptianHelpKeys) {
    const help = getEgyptianHelp(key);
    assert.match(help.title, /[\u0600-\u06ff]/, key); assert.match(help.body, /[\u0600-\u06ff]/, key);
  }
  assert.notEqual(getEgyptianHelp('Revenue', '/product-stats').body, getEgyptianHelp('Revenue', '/dashboard').body);
  assert.notEqual(getEgyptianHelp('Cost', '/finance').body, getEgyptianHelp('Product cost', '/products').body);
  assert.notEqual(getEgyptianHelp('Status', '/users').body, getEgyptianHelp('Status', '/products').body);
  assert.notEqual(getEgyptianHelp('Money outside').body, getEgyptianHelp('New cash').body);
});

test('dashboard help annotations have reviewed copy and never put buttons inside labels or links', async () => {
  let icons = 0;
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = directory + '/' + entry.name;
      if (entry.isDirectory()) { if (entry.name !== 'api') await walk(file); continue; }
      if (!/\.(?:js|jsx)$/.test(file) || file.endsWith('/InfoTip.js')) continue;
      const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
      function visit(node) {
        if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'InfoTip') {
          icons++;
          const attribute = node.attributes.properties.find(prop => prop.name?.getText(source) === 'helpKey') || node.attributes.properties.find(prop => prop.name?.getText(source) === 'label');
          if (attribute?.initializer && ts.isStringLiteral(attribute.initializer)) assert.ok(getEgyptianHelp(attribute.initializer.text), file + ': ' + attribute.initializer.text);
          let parent = node.parent;
          while (parent) {
            if (ts.isJsxElement(parent)) assert.ok(!['button', 'a', 'Link', 'label'].includes(parent.openingElement.tagName.getText(source)), 'Nested help button in ' + file);
            parent = parent.parent;
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
  await walk('src/app'); await walk('src/components');
  assert.ok(icons >= 200, 'Expected help across dashboard pages and shared components');
});

async function helpComponent(open = false) {
  const state = { next: undefined, focused: false };
  const react = {
    useState: () => [open ? { left: 12, top: 20 } : null, value => { state.next = value; }],
    useRef: () => ({ current: { getBoundingClientRect: () => ({ left: 9999, bottom: 9999 }), focus: () => { state.focused = true; } } }),
    useEffect() {}, useId: () => 'help-test',
  };
  const source = ts.transpileModule(await readFile('src/components/InfoTip.js', 'utf8'), { fileName: 'InfoTip.jsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const module = new SourceTextModule(source);
  await module.link(async name => {
    const exports = name === 'react' ? react : name === 'react/jsx-runtime' ? runtime : name === 'react-dom' ? { createPortal: node => node } : name === 'next/navigation' ? { usePathname: () => '/business-overview' } : { getEgyptianHelp };
    return new SyntheticModule(Object.keys(exports), function() { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); });
  });
  await module.evaluate();
  return { render: module.namespace.default, state };
}
test('help popup uses Egyptian Arabic RTL, and clicking its icon does not trigger parent actions', async () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  globalThis.window = { innerWidth: 375, innerHeight: 700 }; globalThis.document = { body: {} };
  try {
    const closed = await helpComponent();
    const element = closed.render({ label: 'New cash', children: 'English fallback' });
    let prevented = false, stopped = false;
    element.props.children[0].props.onClick({ preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
    assert.equal(prevented, true); assert.equal(stopped, true); assert.ok(closed.state.next.left <= 91); assert.ok(closed.state.next.top <= 520);
    const opened = await helpComponent(true);
    const popup = opened.render({ label: 'New cash', children: 'English fallback' }).props.children[1];
    assert.equal(popup.props.dir, 'rtl'); assert.equal(popup.props.lang, 'ar-EG'); assert.equal(popup.props.children[1], getEgyptianHelp('New cash').body);
    popup.props.children[0].props.children[1].props.onClick();
    assert.equal(opened.state.next, null); assert.equal(opened.state.focused, true);
  } finally { globalThis.window = previousWindow; globalThis.document = previousDocument; }
});
