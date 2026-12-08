import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as reactDom from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';

async function renderOverview({ failed = false, loading = false, page = 'business-overview' } = {}) {
  const fixtures = {
    orders: [{ id: 'new-order', orderNumber: 'NEW-ORDER', status: 'delivered', payment: { fullyPaid: true }, createdAt: { seconds: Date.parse('2026-10-17T09:00:00Z') / 1000 }, delivery: { phone: '01012345678', firstName: 'Recent' }, items: [{ productId: 'removed', title: 'Old shirt', qty: 3, price: 400, cost: 250 }], totals: { total: 1220, shipping: 20 } },
      { id: 'old-order', orderNumber: 'OLD-ORDER', status: 'pending', createdAt: { seconds: Date.parse('2026-10-01T09:00:00Z') / 1000 }, delivery: { phone: '01012345679', firstName: 'Older' }, items: [], totals: { total: 0 } }],
    products: [], expenses: [{ id: 'expense', title: 'Boxes', date: '2026-10-17', cost: 1000, category: 'Packaging' }],
  };
  const modules = new Map();
  const stub = (key, exports) => {
    if (!modules.has(key)) modules.set(key, new SyntheticModule(Object.keys(exports), function() { for (const [name, value] of Object.entries(exports)) this.setExport(name, value); }));
    return modules.get(key);
  };
  const linker = async (specifier, parent) => {
      if (specifier === 'react') return stub('react', React);
      if (specifier === 'react/jsx-runtime') return stub('jsx', jsxRuntime);
      if (specifier === 'react-dom') return stub('react-dom', reactDom);
      if (specifier.endsWith('.css')) return stub('css', {});
      if (specifier === 'next/navigation') return stub('navigation', { usePathname: () => '/' + page });
      if (specifier === 'next/link') return stub('link', { default: ({ children, ...props }) => React.createElement('a', props, children) });
      if (specifier.endsWith('useCompleteCollection')) return stub('complete', { default: () => [{ docs: fixtures.orders.map(row => ({ id: row.id, data: () => row })) }, loading, failed ? new Error('page failed') : null, { count: fixtures.orders.length, loadedAt: new Date('2026-10-18T10:00:00Z') }] });
      if (specifier.endsWith('useDashboardData')) return stub('dashboard-data', { default: url => {
        if (url.endsWith('/balances')) return [{ exists: () => true, data: () => ({ cash: 10, vodafoneCash: 20, bankAccount: 30, shippingCompany: 40 }) }, false, null];
        const expenses = fixtures.expenses;
        return [{ docs: expenses.map(row => ({ id: row.id, data: () => row })) }, loading, failed ? new Error('page failed') : null, { count: expenses.length, loadedAt: new Date('2026-10-18T10:00:00Z') }];
      } });
      if (specifier === 'chart.js') return stub('chart', { Chart: { register() {} }, ArcElement: {}, Tooltip: {}, Legend: {}, CategoryScale: {}, LinearScale: {}, BarElement: {}, PointElement: {}, LineElement: {}, Filler: {}, Title: {} });
      if (specifier === 'react-chartjs-2') return stub('charts', { Pie: () => null, Bar: () => null, Line: () => null });
      if (specifier.endsWith('RoleGuard')) return stub('guard', { default: ({ children }) => children });
      if (specifier.endsWith('AuthContext')) return stub('auth', { useAuth: () => ({ user: null }) });
      if (specifier.endsWith('firebaseConfig')) return stub('db', { db: {} });
      if (specifier === 'firebase/firestore') return stub('firestore', { collection: (_, name) => ({ name }), query: ref => ref, orderBy: () => null, doc: () => ({}) });
      if (specifier === 'react-firebase-hooks/firestore') return stub('hooks', {
        useCollection: ref => [{ docs: fixtures[ref.name].map(row => ({ id: row.id, data: () => row })) }, loading, failed ? new Error('blocked') : null],
      });
      return load(path.resolve(path.dirname(parent.identifier), specifier + (path.extname(specifier) ? '' : '.js')));
  };
  async function load(file) {
    if (modules.has(file)) return modules.get(file);
    const source = await readFile(file, 'utf8');
    const code = ts.transpileModule(source, { fileName: file + 'x', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, allowJs: true } }).outputText;
    const module = new SourceTextModule(code, { identifier: file }); modules.set(file, module);

    return module;
  }
  const module = await load(path.resolve('src/app', page, 'page.js'));
  if (module.status === "unlinked") await module.link(linker); await module.evaluate();
  return renderToStaticMarkup(React.createElement(module.namespace.default));
}
test('overview renders real historical rows, dates, profit breakdown and six cash choices', async () => {
  const html = await renderOverview();
  assert.match(html, /Net item profit/); assert.match(html, /450/); assert.match(html, /3.*?×.*?150.*?450/s);
  assert.match(html, /aria-label="Excel export format"/);
  assert.match(html, /Business Overview \(existing\)/); assert.match(html, /Brand CEO Tracker \(new .xlsx\)/);
  assert.match(html, /CEO Tracker — planning/);
  assert.match(html, /Removed product/); assert.match(html, /17 Oct 2026/);
  assert.match(html, /Customers date order/); assert.match(html, /Orders date order/);
  assert.match(html, /Money outside/); assert.match(html, /New cash/); assert.match(html, /Shipping company/); assert.match(html, /Bank account/);
  assert.doesNotMatch(html, /InstaPay|Total Liquid Cash|Current Cash Flow/);
  assert.ok((html.match(/aria-label="Help:/g) || []).length > 40);
  const rows = html.slice(html.indexOf('Orders Register'));
  assert.ok(rows.indexOf('NEW-ORDER') < rows.indexOf('OLD-ORDER'));
});
test('overview hides report numbers while loading or after data access fails', async () => {
  const loading = await renderOverview({ loading: true });
  assert.match(loading, /Loading business overview/); assert.doesNotMatch(loading, /Gross sales/);
  const failed = await renderOverview({ failed: true });
  assert.match(failed, /could not be loaded/); assert.doesNotMatch(failed, /Gross sales/);
});

test('finance renders complete scope, shared totals, historical review and fails closed on a missing page', async () => {
  const html = await renderOverview({ page: 'finance' });
  assert.match(html, /Complete history loaded: 2 orders, 1 expenses/);
  assert.match(html, /Reporting scope/); assert.match(html, /Review historical differences/);
  assert.match(html, /-550/);
  const failed = await renderOverview({ page: 'finance', failed: true });
  assert.match(failed, /Partial totals are hidden/); assert.doesNotMatch(failed, /KPI CARDS/);
});
