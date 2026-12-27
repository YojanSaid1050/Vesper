#!/usr/bin/env node
// scripts/build-site-i18n.js
//
// La portada y las páginas legales no necesitan el diccionario entero del
// panel (más de 200 KB): este script saca de src/i18n/en.json solo las frases
// que aparecen en esas páginas y las guarda en src/i18n/site-en.json.
//
// Cuando cambie un texto de la portada o de las páginas legales:
//   1. añade su traducción a src/i18n/en.json, como siempre;
//   2. ejecuta `node scripts/build-site-i18n.js`.
// El test test/siteI18n.test.js avisa si el archivo se quedó atrás.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'src', 'web', 'public');
const I18N = path.join(ROOT, 'src', 'i18n');
const PAGES = ['landing.html', 'landing.js', '404.html', 'privacy.html', 'terms.html', 'data-removal.html', 'i18n.js'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const decode = text => text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name) => ENTITIES[name]);
const squash = text => decode(text).replace(/\s+/g, ' ');

function buildSiteDictionary() {
  const full = JSON.parse(fs.readFileSync(path.join(I18N, 'en.json'), 'utf8'));
  const source = PAGES.map(name => squash(fs.readFileSync(path.join(PUBLIC, name), 'utf8'))).join('\n');
  // Los títulos se traducen por partes («Política de privacidad · Vesper»).
  const titles = [...source.matchAll(/<title>([^<]*)<\/title>/g)].flatMap(match => match[1].split(' · '));
  const pieces = new Set(titles.map(title => title.trim()));

  const site = {};
  for (const [es, en] of Object.entries(full)) {
    const key = squash(es).trim();
    if (!key) continue;
    const literal = key.split(/\{\w+\}/).filter(Boolean);
    const found = pieces.has(key) || (literal.length > 0 && literal.every(part => source.includes(part)));
    if (found) site[es] = en;
  }
  return site;
}

function serialize(dictionary) {
  return `${JSON.stringify(dictionary, null, 1)}\n`;
}

if (require.main === module) {
  const site = buildSiteDictionary();
  fs.writeFileSync(path.join(I18N, 'site-en.json'), serialize(site));
  console.log(`site-en.json: ${Object.keys(site).length} frases`);
}

module.exports = { buildSiteDictionary, serialize };
