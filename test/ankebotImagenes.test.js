const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.THEMED_MAIN_GUILD_IDS = 'ankerie-guild';
process.env.WEB_BASE_URL = 'https://vesper.example.com';

const { themedWelcomePayload, themedGoodbyePayload } = require('../src/core/PersonalityService');
const { buildMessage } = require('../src/core/EmbedCatalog');

const IMG = path.join(__dirname, '..', 'src', 'web', 'public', 'img');
const BASE = 'https://vesper.example.com/panel/assets/img/';
const member = {
  user: { username: 'luna', displayAvatarURL: () => 'https://cdn.example.com/a.png' },
  guild: { id: 'ankerie-guild', name: 'Ankerie Dimension' },
  displayName: 'Luna',
  toString: () => '<@1>'
};

test('las imágenes de AnkeBot vienen dentro del bot', () => {
  for (const file of ['ankebot-avatar.png', 'ankebot-entrada.gif', 'ankebot-salida.gif', 'ankebot-boost.webp', 'ankebot-boost-retirado.webp', 'ankebot-nivel.webp']) {
    assert.ok(fs.statSync(path.join(IMG, file)).size > 0, file);
  }
});

test('la bienvenida y la despedida de AnkeBot llevan su GIF', () => {
  assert.equal(themedWelcomePayload(member, {}).embeds[0].image.url, `${BASE}ankebot-entrada.gif`);
  assert.equal(themedGoodbyePayload(member, {}).embeds[0].image.url, `${BASE}ankebot-salida.gif`);
  // Una imagen guardada en el panel sigue mandando.
  const propia = themedWelcomePayload(member, { embeds: { welcome: { image: 'https://example.com/mia.png' } } }).embeds[0];
  assert.equal(propia.image.url, 'https://example.com/mia.png');
});

test('los boosts de Ankerie Dimension llevan su imagen', () => {
  const vars = { user: 'u', username: 'u', server: 'S', boostCount: 3, boostLevel: 1, previousLevel: 0 };
  for (const [kind, file] of [['boost_started', 'ankebot-boost.webp'], ['boost_stopped', 'ankebot-boost-retirado.webp'], ['boost_level', 'ankebot-nivel.webp']]) {
    const payload = JSON.stringify(buildMessage(kind, { config: { guildId: 'ankerie-guild' }, vars }));
    assert.ok(payload.includes(`${BASE}${file}`), kind);
  }
});
