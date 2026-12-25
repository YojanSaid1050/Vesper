const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const path = require('path');
const { createTranslator } = require('../src/i18n/engine');
const {
  translateText, translatePayload, translatorFor, installLanguage, localizeCommand, normalizeLanguage
} = require('../src/core/LanguageService');

const en = require('../src/i18n/en.json');

test('el diccionario traduce frases fijas y frases con datos', () => {
  const { translate } = createTranslator(en);
  assert.equal(translate('Guardar cambios'), 'Save changes');
  assert.equal(translate('✅ Canal de bienvenida configurado: <#123>'), '✅ Welcome channel set: <#123>');
  assert.equal(translate('Tienes 3 cambios sin guardar.'), 'You have 3 unsaved changes.');
  assert.equal(translate('Hola Ana, te damos la bienvenida a **Embers**.\nYa son 40 miembros.'),
    'Hi Ana, welcome to **Embers**.\nThere are now 40 members.');
});

test('lo que no está en el diccionario se queda tal cual', () => {
  const { translate } = createTranslator(en);
  assert.equal(translate('Un texto que escribió el administrador a mano'), 'Un texto que escribió el administrador a mano');
  assert.equal(translate('https://example.com/a'), 'https://example.com/a');
  assert.equal(translate(''), '');
});

test('el diccionario conserva los marcadores de cada frase', () => {
  const marks = text => (text.match(/\{\w+\}/g) || []).sort().join(',');
  for (const [es, english] of Object.entries(en)) {
    assert.equal(marks(english), marks(es), `marcadores distintos en «${es}»`);
  }
});

test('en español el bot no cambia nada', () => {
  assert.equal(translatorFor('es'), null);
  assert.equal(translateText('Guardar cambios', 'es'), 'Guardar cambios');
  assert.equal(normalizeLanguage('fr'), 'es');
});

test('se traducen el texto, los embeds, los botones y las ventanas, nunca los identificadores', () => {
  const body = {
    type: 4,
    data: {
      content: '❌ Acción cancelada.',
      embeds: [{ title: 'Configuración restablecida', fields: [{ name: 'Motivo', value: 'Sin motivo' }], footer: { text: 'Registro interno de moderación' } }],
      components: [{ type: 1, components: [{ type: 2, custom_id: 'Cancelar', label: 'Cancelar', emoji: { name: 'Cancelar' } }] }]
    }
  };
  translatePayload(body, translatorFor('en'));
  assert.equal(body.data.content, '❌ Action cancelled.');
  assert.equal(body.data.embeds[0].title, 'Settings reset');
  assert.deepEqual(body.data.embeds[0].fields[0], { name: 'Reason', value: 'No reason' });
  assert.equal(body.data.embeds[0].footer.text, 'Internal moderation log');
  assert.equal(body.data.components[0].components[0].label, 'Cancel');
  assert.equal(body.data.components[0].components[0].custom_id, 'Cancelar');
  assert.equal(body.data.components[0].components[0].emoji.name, 'Cancelar');
});

function fakeClient(language) {
  const client = new EventEmitter();
  const sent = [];
  client.channels = { cache: new Map([['555', { guildId: '999' }]]) };
  client.rest = { request: async options => { sent.push(options); return {}; } };
  const mongo = require('../src/database/mongoManager');
  const original = mongo.getGuildConfig;
  mongo.getGuildConfig = async () => ({ general: { language } });
  installLanguage(client);
  return { client, sent, restore: () => { mongo.getGuildConfig = original; } };
}

test('el bot contesta en inglés en un servidor que eligió inglés', async () => {
  const { client, sent, restore } = fakeClient('en');
  try {
    client.emit('interactionCreate', { id: '1', token: 'tok', guildId: '999' });
    await client.rest.request({ method: 'POST', fullRoute: '/interactions/1/tok/callback', body: { type: 4, data: { content: 'La cola está vacía.' } } });
    await client.rest.request({ method: 'POST', fullRoute: '/channels/555/messages', body: { content: '⏭️ Canción saltada.' } });
    await client.rest.request({ method: 'GET', fullRoute: '/channels/555/messages' });
    assert.equal(sent[0].body.data.content, 'The queue is empty.');
    assert.equal(sent[1].body.content, '⏭️ Song skipped.');
  } finally {
    restore();
  }
});

test('el bot sigue en español en los servidores en español', async () => {
  const { client, sent, restore } = fakeClient('es');
  try {
    await client.rest.request({ method: 'POST', fullRoute: '/channels/555/messages', body: { content: 'La cola está vacía.' } });
    assert.equal(sent[0].body.content, 'La cola está vacía.');
  } finally {
    restore();
  }
});

test('los comandos llevan su descripción y su nombre en inglés', () => {
  const json = localizeCommand(require('../src/commands/music/music').data.toJSON());
  assert.equal(json.name, 'musica');
  assert.equal(json.name_localizations['en-US'], 'music');
  assert.equal(json.description_localizations['en-US'], "Vesper's free music player.");
  const names = new Set();
  for (const option of json.options) {
    const localized = option.name_localizations?.['en-US'] || option.name;
    assert.ok(!names.has(localized), `nombre repetido: ${localized}`);
    names.add(localized);
  }
});

test('la portada y el panel cargan el selector de idioma', () => {
  for (const page of ['landing.html', 'index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'public', page), 'utf8');
    assert.match(html, /\/panel\/assets\/i18n\.js/);
    assert.match(html, /\/panel\/assets\/i18n\.css/);
  }
});

test('los canales del equipo siguen en español aunque el servidor hable inglés', async () => {
  const client = new EventEmitter();
  const sent = [];
  client.channels = { cache: new Map([['555', { guildId: '999' }], ['666', { guildId: '999' }], ['777', { guildId: '999' }]]) };
  client.rest = {
    request: async options => {
      sent.push(options);
      return options.fullRoute === '/channels/666/webhooks' ? [{ id: '42', channel_id: '666', guild_id: '999' }] : {};
    }
  };
  const mongo = require('../src/database/mongoManager');
  const original = mongo.getGuildConfig;
  mongo.getGuildConfig = async () => ({
    general: { language: 'en', logChannel: '666', botLogChannel: null },
    alerts: { log_voice_join: { channelId: '777' } }
  });
  installLanguage(client);
  try {
    // Miembros: inglés.
    await client.rest.request({ method: 'POST', fullRoute: '/channels/555/messages', body: { content: 'La cola está vacía.' } });
    // Registros por la cuenta del bot, por su webhook y por un canal propio de un aviso de registro: español.
    await client.rest.request({ method: 'POST', fullRoute: '/channels/666/messages', body: { content: 'La cola está vacía.' } });
    await client.rest.request({ method: 'GET', fullRoute: '/channels/666/webhooks' });
    await client.rest.request({ method: 'POST', fullRoute: '/webhooks/42/tok', body: { content: 'La cola está vacía.' } });
    await client.rest.request({ method: 'POST', fullRoute: '/channels/777/messages', body: { content: 'La cola está vacía.' } });
    assert.equal(sent[0].body.content, 'The queue is empty.');
    assert.equal(sent[1].body.content, 'La cola está vacía.');
    assert.equal(sent[3].body.content, 'La cola está vacía.');
    assert.equal(sent[4].body.content, 'La cola está vacía.');
  } finally {
    mongo.getGuildConfig = original;
  }
});

test('el panel enlaza sus archivos con una huella de su contenido', () => {
  const { panelHtml } = require('../src/web/routes');
  const html = panelHtml();
  assert.match(html, /\/panel\/assets\/app\.js\?v=[0-9a-f]{10}"/);
  assert.match(html, /\/panel\/assets\/styles\.css\?v=[0-9a-f]{10}"/);
});
