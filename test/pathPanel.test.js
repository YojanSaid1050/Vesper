const test = require('node:test');
const assert = require('node:assert/strict');
const PathPanel = require('../src/core/PathPanel');
const { colorRoles, countryRoles, gameRoles } = require('../src/config/mainGuild');

const member = owned => ({ roles: { cache: new Set(owned) } });

test('cualquier componente del panel abre la ventana', () => {
  for (const id of ['select_color', 'select_country', 'color_red', 'color_remove', 'country_peru', 'game_er', 'platform_pc']) {
    assert.equal(PathPanel.isPathComponent(id), true, id);
  }
  assert.equal(PathPanel.isPathComponent('verify_void'), false);
  assert.equal(PathPanel.isPathComponent('constructor'), false);
});

test('la ventana muestra lo elegido con el clic ya aplicado', () => {
  const interaction = {
    customId: 'game_er',
    member: member([gameRoles.game_er, gameRoles.game_hk, colorRoles.color_red]),
    guild: { roles: { cache: new Map() } },
    message: { components: [{ type: 1, components: [{ type: 2, custom_id: 'game_hk', emoji: { id: '42', name: 'hk' } }] }] }
  };
  const modal = PathPanel.buildPathModal(interaction).toJSON();
  const defaults = index => modal.components[index].component.options.filter(option => option.default).map(option => option.value);
  assert.equal(modal.title, 'Choose Your Path');
  assert.deepEqual(defaults(1), ['color_red']);
  assert.deepEqual(defaults(3), ['game_hk']);
  assert.equal(modal.components[3].component.options.find(option => option.value === 'game_hk').emoji.id, '42');
  assert.equal(modal.components[1].component.required, false);
});

test('el menú de país propone la opción elegida y vaciarlo la quita', () => {
  const base = { country: [], color: [], games: [], platforms: [] };
  assert.deepEqual(PathPanel.withClick(base, { customId: 'select_country', values: ['country_chile'] }).country, ['country_chile']);
  assert.deepEqual(PathPanel.withClick({ ...base, color: ['color_red'] }, { customId: 'select_color', values: [] }).color, []);
});

test('guardar quita lo desmarcado y añade lo nuevo', () => {
  const current = member([countryRoles.country_colombia, gameRoles.game_er]);
  const changes = PathPanel.roleChanges(current, { color: ['color_pink'], country: [], games: ['game_er'], platforms: [] });
  assert.deepEqual(changes.add, [colorRoles.color_pink]);
  assert.deepEqual(changes.remove, [countryRoles.country_colombia]);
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
