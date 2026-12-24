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
