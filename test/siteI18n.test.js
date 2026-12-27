'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { buildSiteDictionary, serialize } = require('../scripts/build-site-i18n');
const { buildRuntimeHealth, mountHealthRoutes, mountNotFound } = require('../src/web/health');

const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'src', 'web', 'public');

test('el diccionario pequeño de la portada está al día con en.json', () => {
  const saved = fs.readFileSync(path.join(ROOT, 'src', 'i18n', 'site-en.json'), 'utf8');
  assert.equal(saved, serialize(buildSiteDictionary()), 'ejecuta: node scripts/build-site-i18n.js');
});

test('la portada, la 404 y las páginas legales piden el diccionario pequeño', () => {
  for (const page of ['landing.html', '404.html', 'privacy.html', 'terms.html', 'data-removal.html']) {
    assert.match(fs.readFileSync(path.join(PUB, page), 'utf8'), /data-i18n-set="site"/, page);
  }
});

test('las páginas legales tienen versión en inglés con anclas propias', () => {
  for (const page of ['privacy.html', 'terms.html', 'data-removal.html']) {
    const html = fs.readFileSync(path.join(PUB, page), 'utf8');
    assert.match(html, /data-legal="es"/);
    assert.match(html, /data-legal="en"/);
    assert.match(html, /data-lang-slot/);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, `${page} repite ids`);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(PUB, 'privacy.html'), 'utf8'), /Render/);
});

test('/health es corto y lo que no existe responde 404', async () => {
  const app = express();
  const runtimeHealth = buildRuntimeHealth({
    getClient: () => ({ isReady: () => true, uptime: 1, music: { status: () => ({}) } }),
    getMongoStatus: () => ({ connected: true, readyState: 1 }),
    getMonitorStats: () => [{ name: 'TikTok Lives', disabledUntil: null }],
    isShuttingDown: () => false
  });
  mountHealthRoutes(app, { runtimeHealth, getClient: () => ({ isReady: () => true, uptime: 1 }), isShuttingDown: () => false });
  mountNotFound(app);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(`${base}/health`);
    const body = await health.json();
    assert.equal(health.status, 200);
    assert.equal(body.status, 'healthy');
    assert.equal(body.monitors, undefined, 'los monitores solo se ven en el panel');
    assert.equal((await fetch(`${base}/health`, { method: 'HEAD' })).status, 200);

    const page = await fetch(`${base}/no-existe`, { headers: { accept: 'text/html' } });
    assert.equal(page.status, 404);
    assert.match(await page.text(), /Esta página se perdió en la noche/);
    assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);

    const api = await fetch(`${base}/api/no-existe`);
    assert.equal(api.status, 404);
    assert.deepEqual(await api.json(), { error: 'No encontrado' });

    const home = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
    assert.match(home.headers.get('x-frame-options') || '', /DENY/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
