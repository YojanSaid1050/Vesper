const test = require('node:test');
const assert = require('node:assert/strict');
const RoleSwitchView = require('../src/core/RoleSwitchView');
const { roleSectionsFromMessage, buildRoleSwitchView } = require('../src/core/CustomComponentService');

const A = '111111111111111111';
const B = '222222222222222222';
const C = '333333333333333333';

test('«sin opción» vacía la lista, salvo cuando ya estaba vacía', () => {
  const map = new Map([[A, A], [B, B]]);
  assert.deepEqual([...RoleSwitchView.wantedFromSelect(map, ['none'], new Set([A]))], []);
  assert.deepEqual([...RoleSwitchView.wantedFromSelect(map, ['none', B], new Set())], [B]);
  assert.deepEqual([...RoleSwitchView.wantedFromSelect(map, [A, B], new Set([A]))], [A, B]);
});

test('solo se tocan los roles del panel', () => {
  const { add, remove } = RoleSwitchView.diffRoles([A, B], new Set([B, C]), new Set([A, C]));
  assert.deepEqual(add, [B]);
  assert.deepEqual(remove, [A]);
});

test('la vista de un panel de Vesper enciende los botones y marca la lista', () => {
  const message = {
    components: [
      { type: 1, components: [
        { type: 2, custom_id: `vesper_role:toggle:${A}:0`, label: 'Noticias', emoji: { name: '📰' } },
        { type: 2, custom_id: `vesper_role:toggle:${B}:1`, label: 'Eventos' }
      ] },
      { type: 1, components: [{ type: 3, custom_id: 'vesper_roles:exclusive', options: [{ label: 'Rojo', value: B }, { label: 'Azul', value: C }] }] }
    ]
  };
  const sections = roleSectionsFromMessage(message);
  assert.deepEqual(sections.map(section => section.kind), ['buttons', 'select']);
  assert.equal(sections[1].single, true);
  const json = JSON.stringify(buildRoleSwitchView(message, new Set([A])).components.map(c => c.toJSON()));
  assert.match(json, new RegExp(`"custom_id":"vesper_rsw:${A}","label":"Noticias","style":3`));
  assert.match(json, new RegExp(`"custom_id":"vesper_rsw:${B}","label":"Eventos","style":2`));
  assert.match(json, /"label":"Sin opción","value":"none","default":true/);
  // La vista se puede volver a leer a sí misma para actualizarse.
  const again = roleSectionsFromMessage({ components: buildRoleSwitchView(message, new Set([A])).components.map(c => c.toJSON()) });
  assert.deepEqual(again.map(section => section.kind), ['buttons', 'select']);
  assert.equal(again[0].items.length, 2);
  assert.equal(again[1].items.length, 2);
});

test('el panel de autorroles también abre la vista privada', () => {
  const sections = roleSectionsFromMessage({ components: [{ type: 1, components: [{ type: 3, custom_id: 'community_selfroles', options: [{ label: 'X', value: A }] }] }] });
  assert.equal(sections[0].single, false);
  assert.equal(sections[0].customId, 'vesper_rpick:multi:0');
});
