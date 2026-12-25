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
    assert.ok(raw.includes('₊˚⊹꒰ა ') && !raw.includes('꒰ა 🍋'), `${kind} lleva el adorno de Ankerie`);
  }
  assert.equal(AnkeriePanels.buildPanel('nada'), null);
});

test('el título usa la letra de doble trazo', () => {
  assert.equal(AnkeriePanels.doubleStruck('Reglas'), 'ℝ𝕖𝕘𝕝𝕒𝕤');
  assert.equal(AnkeriePanels.title('Mis Redes'), '# ₊˚⊹꒰ა 𝕄𝕚𝕤 ℝ𝕖𝕕𝕖𝕤 ໒꒱⊹˚₊');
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

test('en el panel un juego se enciende o se apaga y el color se cambia', () => {
  const { gameRoles, colorRoles } = ankerie;
  const owned = new Set([gameRoles.anke_game_lol, colorRoles.anke_color_red]);
  const games = AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_roles_games', values: ['anke_game_lol', 'anke_game_repo'] });
  assert.equal(games.has(gameRoles.anke_game_lol), false);
  assert.equal(games.has(gameRoles.anke_game_repo), true);
  const color = AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_roles_color', values: ['anke_color_blue'] });
  assert.equal(color.has(colorRoles.anke_color_red), false);
  assert.equal(color.has(colorRoles.anke_color_blue), true);
});

test('en la vista privada «Sin color» quita el color y un juego encendido se apaga', () => {
  const { gameRoles, colorRoles } = ankerie;
  const owned = new Set([gameRoles.anke_game_valorant, colorRoles.anke_color_pink]);
  assert.equal(AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_pick:color', values: ['none', 'anke_color_pink'] }).has(colorRoles.anke_color_pink), false);
  assert.equal(AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_sw:anke_game_valorant' }).has(gameRoles.anke_game_valorant), false);
});

test('la vista privada enseña encendido lo que la persona tiene, sin formularios', () => {
  const { gameRoles, colorRoles } = ankerie;
  const view = AnkeriePanels.buildRolesView(new Set([gameRoles.anke_game_minecraft, colorRoles.anke_color_cyan]));
  const raw = JSON.stringify(view.components.map(json));
  assert.ok(view.flags & 64);
  const buttons = JSON.parse(raw)[0].components.flatMap(c => c.components || []).filter(c => c.type === 2);
  assert.equal(buttons.find(b => b.custom_id === 'anke_sw:anke_game_minecraft').style, 3);
  assert.equal(buttons.find(b => b.custom_id === 'anke_sw:anke_game_lol').style, 2);
  assert.ok(AnkeriePanels.isRolesComponent('anke_pick:country'));
  assert.ok(AnkeriePanels.isRolesComponent('anke_roles_games'));
  assert.equal(AnkeriePanels.isRolesComponent('anke_pick:games'), false);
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
