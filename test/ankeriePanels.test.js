const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AnkeriePanels = require('../src/core/AnkeriePanels');
const ankerie = require('../src/config/ankerieGuild');

const member = owned => ({ roles: { cache: new Set(owned) } });
const json = component => (typeof component.toJSON === 'function' ? component.toJSON() : component);

test('los cuatro paneles salen en Components V2 con sus imágenes adjuntas', () => {
  for (const kind of AnkeriePanels.PANELS) {
    const payload = AnkeriePanels.buildPanel(kind);
    assert.ok(payload.components.length >= 1, kind);
    const raw = JSON.stringify(payload.components.map(json));
    for (const file of payload.files) {
      assert.ok(fs.existsSync(file.attachment), file.attachment);
      assert.ok(raw.includes(`attachment://${path.basename(file.attachment)}`), `${kind}: ${file.attachment}`);
    }
    assert.ok(raw.includes('꒰ა 🍋'), `${kind} lleva el adorno de Ankerie`);
  }
  assert.equal(AnkeriePanels.buildPanel('nada'), null);
});

test('el título usa la letra de doble trazo', () => {
  assert.equal(AnkeriePanels.doubleStruck('Reglas'), 'ℝ𝕖𝕘𝕝𝕒𝕤');
  assert.equal(AnkeriePanels.title('Mis Redes'), '# ₊˚⊹꒰ა 🍋 𝕄𝕚𝕤 ℝ𝕖𝕕𝕖𝕤 🍋 ໒꒱⊹˚₊');
});

test('redes lleva TikTok y Twitch de ankerieuwu y no YouTube', () => {
  const raw = JSON.stringify(AnkeriePanels.buildPanel('socials').components.map(json));
  assert.ok(raw.includes('https://www.tiktok.com/@ankerieuwu'));
  assert.ok(raw.includes('https://www.twitch.tv/ankerieuwu'));
  assert.ok(!/youtube/i.test(raw));
});

test('los paneles solo responden en Ankerie Dimension', async () => {
  assert.equal(AnkeriePanels.isAnkerieGuild(ankerie.guildId), true);
  assert.equal(await AnkeriePanels.handleInteraction({ guildId: '1506580021232406540', customId: 'anke_verify', isButton: () => true }), false);
});

test('la ventana muestra lo elegido con el clic ya aplicado', () => {
  const interaction = {
    customId: 'anke_roles_games',
    values: ['anke_game_lol'],
    member: member([ankerie.gameRoles.anke_game_valorant, ankerie.colorRoles.anke_color_pink])
  };
  const modal = AnkeriePanels.buildRolesModal(interaction).toJSON();
  const defaults = index => modal.components[index].component.options.filter(option => option.default).map(option => option.value);
  assert.deepEqual(defaults(1), ['anke_game_valorant', 'anke_game_lol']);
  assert.deepEqual(defaults(2), ['anke_color_pink']);
  assert.deepEqual(defaults(3), []);
});

test('en juegos un segundo clic quita el juego; en color se cambia', () => {
  const base = { games: ['anke_game_lol'], color: ['anke_color_red'], country: [] };
  assert.deepEqual(AnkeriePanels.withClick(base, { customId: 'anke_roles_games', values: ['anke_game_lol'] }).games, []);
  assert.deepEqual(AnkeriePanels.withClick(base, { customId: 'anke_roles_color', values: ['anke_color_blue'] }).color, ['anke_color_blue']);
});

test('guardar quita lo desmarcado y añade lo nuevo', () => {
  const current = member([ankerie.countryRoles.anke_country_peru, ankerie.gameRoles.anke_game_repo]);
  const changes = AnkeriePanels.roleChanges(current, { games: ['anke_game_repo'], color: ['anke_color_cyan'], country: [] });
  assert.deepEqual(changes.add, [ankerie.colorRoles.anke_color_cyan]);
  assert.deepEqual(changes.remove, [ankerie.countryRoles.anke_country_peru]);
});

test('verificar da el rol y deja un aviso que se borra solo', async () => {
  const added = [];
  const replies = [];
  const interaction = {
    guild: { roles: { cache: new Map([[ankerie.verificationRole, { id: ankerie.verificationRole }]]) } },
    member: { roles: { cache: new Set(), add: async role => added.push(role.id) } },
    reply: async payload => replies.push(payload),
    deleteReply: async () => null
  };
  await AnkeriePanels.verify(interaction);
  assert.deepEqual(added, [ankerie.verificationRole]);
  assert.equal(replies[0].content, AnkeriePanels.VERIFY_TEXTS.joined);
  assert.equal(replies[0].flags, 64);
});
