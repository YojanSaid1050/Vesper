const test = require('node:test');
const assert = require('node:assert/strict');
const PathPanel = require('../src/core/PathPanel');
const { colorRoles, countryRoles, gameRoles } = require('../src/config/mainGuild');

test('cualquier componente del panel abre la ventana', () => {
  for (const id of ['select_color', 'select_country', 'color_red', 'color_remove', 'country_peru', 'game_er', 'platform_pc']) {
    assert.equal(PathPanel.isPathComponent(id), true, id);
  }
  assert.equal(PathPanel.isPathComponent('verify_void'), false);
  assert.equal(PathPanel.isPathComponent('constructor'), false);
});

test('la vista privada enciende lo que la persona tiene, con el clic ya aplicado', () => {
  const owned = new Set([gameRoles.game_hk, colorRoles.color_red]);
  const wanted = PathPanel.wantedAfterClick(owned, { customId: 'game_er' });
  assert.equal(wanted.has(gameRoles.game_er), true);
  const interaction = {
    guild: { roles: { cache: new Map() } },
    message: { components: [{ type: 1, components: [{ type: 2, custom_id: 'game_hk', emoji: { id: '42', name: 'hk' } }] }] }
  };
  const view = PathPanel.buildPathView(interaction, wanted);
  const json = JSON.stringify(view.components.map(component => component.toJSON()));
  const buttons = [...json.matchAll(/"custom_id":"path_sw:(\w+)"[^}]*?"style":(\d)|"style":(\d)[^}]*?"custom_id":"path_sw:(\w+)"/g)]
    .map(match => [match[1] || match[4], Number(match[2] || match[3])]);
  const style = Object.fromEntries(buttons);
  assert.equal(style.game_er, 3, 'encendido');
  assert.equal(style.game_hk, 3);
  assert.equal(style.game_ds1, 2, 'apagado');
  assert.match(json, /"id":"42"/);
  assert.equal(view.flags & 64, 64, 'solo la ve quien pulsa');
});

test('pulsar otra vez un juego encendido lo quita', () => {
  const owned = new Set([gameRoles.game_er]);
  assert.equal(PathPanel.wantedAfterClick(owned, { customId: 'path_sw:game_er' }).has(gameRoles.game_er), false);
});

test('las listas de color y país llevan «sin opción» y la vacían', () => {
  const owned = new Set([countryRoles.country_colombia]);
  const none = PathPanel.wantedAfterClick(owned, { customId: 'path_pick:country', values: ['none'] });
  assert.equal(none.has(countryRoles.country_colombia), false);
  const chile = PathPanel.wantedAfterClick(owned, { customId: 'path_pick:country', values: ['country_chile'] });
  assert.equal(chile.has(countryRoles.country_chile), true);
  assert.equal(chile.has(countryRoles.country_colombia), false);
  assert.equal(PathPanel.wantedAfterClick(new Set([colorRoles.color_red]), { customId: 'color_remove' }).has(colorRoles.color_red), false);
  const view = PathPanel.buildPathView({ guild: { roles: { cache: new Map() } } }, owned);
  const json = JSON.stringify(view.components.map(component => component.toJSON()));
  assert.match(json, /"label":"No realm","value":"none","default":false/);
  assert.match(json, /"label":"No color","value":"none","default":true/);
});

test('cada pulsación pone o quita el rol y actualiza la misma vista', async () => {
  const roles = new Set([gameRoles.game_er]);
  const calls = [];
  const memberMock = {
    roles: {
      cache: { keys: () => roles.values(), has: id => roles.has(id) },
      add: async ids => { calls.push(['add', ids]); ids.forEach(id => roles.add(id)); },
      remove: async ids => { calls.push(['remove', ids]); ids.forEach(id => roles.delete(id)); }
    }
  };
  const interaction = {
    customId: 'path_sw:game_er', user: { id: '1' },
    guild: { roles: { cache: new Map() }, members: { fetch: async () => memberMock } },
    update: async payload => calls.push(['update', payload]),
    reply: async payload => calls.push(['reply', payload])
  };
  await PathPanel.handlePathClick(interaction);
  assert.deepEqual(calls.map(call => call[0]), ['remove', 'update']);
  assert.equal(roles.has(gameRoles.game_er), false);
  interaction.customId = 'game_er';
  calls.length = 0;
  await PathPanel.handlePathClick(interaction);
  assert.deepEqual(calls.map(call => call[0]), ['add', 'reply'], 'desde el panel público se abre la vista');
});

test('el panel ya publicado pasa al inglés sin perder adornos, estilo ni emojis', () => {
  const italic = text => [...text].map(char => {
    if (char === 'h') return '\u210E';
    if (char >= 'a' && char <= 'z') return String.fromCodePoint(0x1D44E + char.charCodeAt(0) - 97);
    if (char >= 'A' && char <= 'Z') return String.fromCodePoint(0x1D434 + char.charCodeAt(0) - 65);
    return char;
  }).join('');
  const components = [{
    type: 17,
    components: [
      { type: 10, content: '# ꧁ Choose Your Path ꧂' },
      { type: 10, content: `*${italic('El vacío observa, pero las brasas recuerdan.')}*\n\n${italic('Antes de continuar tu travesía, revela aquello que te define.')}` },
      { type: 10, content: '### ¿Qué llama guía tu camino?' },
      { type: 1, components: [{ type: 3, custom_id: 'select_color', placeholder: 'Escoge un color', options: [{ label: 'Rojo', value: 'color_red', emoji: { id: '7', name: 'r' } }] }] },
      { type: 1, components: [{ type: 2, custom_id: 'game_er', emoji: { id: '9', name: 'er' } }] }
    ]
  }];
  assert.equal(PathPanel.isPathPanelMessage({ components }), true);
  assert.equal(PathPanel.isPathPanelMessage({ components: [{ type: 1, components: [{ type: 2, custom_id: 'verify_void' }] }] }), false);
  const { components: out, changed } = PathPanel.translatePanelComponents(components);
  const parts = out[0].components;
  assert.equal(changed, 3);
  assert.equal(parts[0].content, '# ꧁ Choose Your Path ꧂');
  assert.equal(parts[1].content, `*${italic('The void watches, but the embers remember.')}*\n\n${italic('Before you continue your journey, reveal what defines you.')}`);
  assert.equal(parts[2].content, '### What flame guides your path?');
  assert.equal(parts[3].components[0].placeholder, 'Choose a color');
  assert.equal(parts[3].components[0].options[0].emoji.id, '7');
  assert.equal(parts[4].components[0].custom_id, 'game_er');
  // El original no se toca.
  assert.equal(components[0].components[2].content, '### ¿Qué llama guía tu camino?');
});

test('el panel de reglas pasa el título al inglés y estrena el emoji del botón', () => {
  const components = [{
    type: 17,
    components: [
      { type: 10, content: '# ꧁𓊈𒆜𓆩༺ 𝑹𝒆𝒈𝒍𝒂𝒔 𝑫𝒆𝒍 𝑹𝒆𝒊𝒏𝒐 ༻𓆪𒆜𓊉꧂' },
      { type: 10, content: '**I. Respeta a todos**\nTrata a todos los miembros con respeto.' },
      { type: 10, content: '*Verifícate para acceder al reino* <:viejo:111> <:vive:222>' },
      { type: 1, components: [{ type: 2, style: 2, label: 'Embrace the Void', custom_id: 'verify_void', emoji: { id: '111', name: 'viejo' } }] }
    ]
  }];
  const message = { components };
  assert.equal(PathPanel.mainPanelKind(message), 'rules');
  assert.equal(PathPanel.isPathPanelMessage(message), false);
  const { components: translated } = PathPanel.translatePanelComponents(components);
  const emoji = { id: '999', name: 'EmbraceTheVoid', animated: false };
  const out = PathPanel.refreshVerifyEmoji(translated, emoji, new Set(['222']))[0].components;
  assert.equal(out[0].content, '# ꧁𓊈𒆜𓆩༺ 𝑹𝒖𝒍𝒆𝒔 𝑶𝒇 𝑻𝒉𝒆 𝑹𝒆𝒂𝒍𝒎 ༻𓆪𒆜𓊉꧂');
  assert.equal(out[1].content, components[0].components[1].content);
  assert.equal(out[2].content, '*Verifícate para acceder al reino* <:EmbraceTheVoid:999> <:vive:222>');
  assert.deepEqual(out[3].components[0].emoji, emoji);
  assert.equal(out[3].components[0].custom_id, 'verify_void');
  // Sin emoji subido no cambia nada.
  assert.equal(PathPanel.refreshVerifyEmoji(translated, null), translated);
});
