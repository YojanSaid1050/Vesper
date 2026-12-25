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
    assert.ok(raw.includes('₊˚⊹ ♡ ') && !raw.includes('♡ 🍋'), `${kind} lleva el adorno de Ankerie`);
  }
  assert.equal(AnkeriePanels.buildPanel('nada'), null);
});

test('los títulos de los paneles van en cursiva, con su adorno y sin emojis', () => {
  assert.equal(AnkeriePanels.title('Elige tus Roles'), '# ₊˚⊹ ♡ 𝐸𝑙𝑖𝑔𝑒 𝑡𝑢𝑠 𝑅𝑜𝑙𝑒𝑠 ♡ ⊹˚₊');
  assert.equal(AnkeriePanels.title('🍋 ¡Verificación!'), '# ₊˚⊹ ♡ 𝑉𝑒𝑟𝑖𝑓𝑖𝑐𝑎𝑐𝑖𝑜𝑛 ♡ ⊹˚₊');
  const { getTheme } = require('../src/core/MessageThemes');
  for (const kind of AnkeriePanels.PANELS) {
    const raw = JSON.stringify(AnkeriePanels.buildPanel(kind).components.map(json));
    assert.match(raw, /# ₊˚⊹ ♡ [^♡🍋]+ ♡ ⊹˚₊/, kind);
  }
  const limones = getTheme('limones').messages;
  assert.equal(limones.tempvoice_interface.title, '## ₊˚⊹ ♡ 𝐸𝑞𝑢𝑖𝑝𝑜𝑠 𝑇𝑒𝑚𝑝𝑜𝑟𝑎𝑙𝑒𝑠 ♡ ⊹˚₊');
  assert.equal(limones.music_controller.title, '## ₊˚⊹ ♡ 𝑅𝑜𝑐𝑘𝑜𝑙𝑖𝑡𝑎 ♡ ⊹˚₊');
  assert.ok(!limones.deal_epic_free.title.includes('🍋'));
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

test('los juegos son botones del panel y el color y el país listas con «sin opción»', () => {
  const raw = JSON.parse(JSON.stringify(AnkeriePanels.buildPanel('roles').components.map(json)));
  const all = [];
  const visit = node => { if (!node || typeof node !== 'object') return; all.push(node); (node.components || []).forEach(visit); };
  raw.forEach(visit);
  const buttons = all.filter(c => c.type === 2);
  assert.equal(buttons.length, Object.keys(ankerie.gameRoles).length);
  assert.ok(buttons.every(b => b.style === 2 && b.custom_id.startsWith('anke_role:')));
  assert.ok(all.filter(c => c.type === 1).every(row => row.components.length <= 5));
  const selects = all.filter(c => c.type === 3);
  assert.deepEqual(selects.map(s => s.custom_id), ['anke_roles_color', 'anke_roles_country']);
  assert.deepEqual(selects.map(s => s.options[0].label), ['Sin color', 'Sin país']);
  assert.ok(AnkeriePanels.isRolesComponent('anke_role:anke_game_lol'));
  assert.equal(AnkeriePanels.isRolesComponent('anke_role:anke_color_red'), false);
  assert.equal(AnkeriePanels.isRolesComponent('anke_sw:anke_game_lol'), false);
});

test('un toque pone el juego y otro lo quita; la lista cambia o vacía el color', () => {
  const { gameRoles, colorRoles } = ankerie;
  const owned = new Set([gameRoles.anke_game_lol, colorRoles.anke_color_red]);
  assert.equal(AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_role:anke_game_lol' }).has(gameRoles.anke_game_lol), false);
  assert.equal(AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_role:anke_game_repo' }).has(gameRoles.anke_game_repo), true);
  const blue = AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_roles_color', values: ['anke_color_blue'] });
  assert.equal(blue.has(colorRoles.anke_color_red), false);
  assert.equal(blue.has(colorRoles.anke_color_blue), true);
  const none = AnkeriePanels.wantedAfterClick(owned, { customId: 'anke_roles_color', values: ['none'] });
  assert.equal(none.has(colorRoles.anke_color_red), false);
  assert.equal(none.has(gameRoles.anke_game_lol), true);
});

test('el clic aplica el rol y deja un aviso privado que dice qué cambió', async () => {
  const { gameRoles, colorRoles } = ankerie;
  const roles = new Set([colorRoles.anke_color_red]);
  const calls = [];
  const memberMock = {
    roles: {
      cache: { keys: () => roles.values() },
      add: async ids => { calls.push(['add', ids]); ids.forEach(id => roles.add(id)); },
      remove: async ids => { calls.push(['remove', ids]); ids.forEach(id => roles.delete(id)); }
    }
  };
  const interaction = {
    customId: 'anke_role:anke_game_minecraft', user: { id: '1' },
    guild: { members: { fetch: async () => memberMock } },
    message: { components: [] },
    reply: async payload => calls.push(['reply', payload]),
    deleteReply: async () => null,
    update: async payload => calls.push(['update', payload]),
    followUp: async payload => calls.push(['followUp', payload])
  };
  await AnkeriePanels.handleRolesClick(interaction);
  assert.deepEqual(calls.map(c => c[0]), ['add', 'reply']);
  assert.match(calls[1][1].content, /Te puse ⛏️ \*\*Minecraft\*\*/);
  assert.equal(calls[1][1].flags, 64);
  assert.ok(roles.has(gameRoles.anke_game_minecraft));
  calls.length = 0;
  interaction.customId = 'anke_roles_color';
  interaction.values = ['none'];
  await AnkeriePanels.handleRolesClick(interaction);
  assert.deepEqual(calls.map(c => c[0]), ['remove', 'update', 'followUp'], 'la lista se vacía para poder elegir lo mismo otra vez');
  assert.match(calls[2][1].content, /Te quité tu color/);
  assert.match(AnkeriePanels.describeChanges({ add: [], remove: [] }, 'anke_roles_color', ['anke_color_red']), /Tu color ya era 🔴 \*\*Rojo\*\*/);
  assert.match(AnkeriePanels.describeChanges({ add: [], remove: [] }, 'anke_roles_color', ['none']), /Ya estabas sin color/);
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
