// Cuando algo sale bien, Vesper no deja avisos de «hecho»; la verificación de
// Embers Void abre una ventana en vez de un mensaje.
const test = require('node:test');
const assert = require('node:assert/strict');
const { doneQuietly, closeConfirmation } = require('../src/utils/quietDone');
const verifyButton = require('../src/handlers/verifyButton');

function fake(kind, extra = {}) {
  const calls = [];
  const interaction = {
    deferred: false, replied: false,
    isMessageComponent: () => kind === 'component',
    isModalSubmit: () => kind === 'modal',
    isFromMessage: () => true,
    deferReply: async options => { interaction.deferred = true; calls.push(['deferReply', options]); },
    deferUpdate: async () => { interaction.deferred = true; calls.push(['deferUpdate']); },
    deleteReply: async () => { calls.push(['deleteReply']); },
    reply: async payload => { interaction.replied = true; calls.push(['reply', payload]); },
    showModal: async modal => { calls.push(['showModal', modal.toJSON()]); },
    ...extra
  };
  return { interaction, calls };
}

test('un comando que sale bien no deja respuesta visible', async () => {
  const { interaction, calls } = fake('command');
  await doneQuietly(interaction);
  assert.deepEqual(calls.map(([name]) => name), ['deferReply', 'deleteReply']);
});

test('si el comando ya estaba pensando, solo se retira la respuesta', async () => {
  const { interaction, calls } = fake('command');
  interaction.deferred = true;
  await doneQuietly(interaction);
  assert.deepEqual(calls.map(([name]) => name), ['deleteReply']);
});

test('un botón que sale bien solo cierra el clic', async () => {
  const { interaction, calls } = fake('component');
  await doneQuietly(interaction);
  assert.deepEqual(calls.map(([name]) => name), ['deferUpdate']);
});

test('una confirmación se cierra y se retira', async () => {
  const { interaction, calls } = fake('component');
  await closeConfirmation(interaction);
  assert.deepEqual(calls.map(([name]) => name), ['deferUpdate', 'deleteReply']);
});

function verifyClick({ hasRole = false, addFails = false, roleExists = true, newcomer = false } = {}) {
  const { verificationRole, newcomerRole } = require('../src/config/mainGuild');
  const added = [];
  const removed = [];
  const owned = new Map(hasRole ? [[verificationRole, true]] : []);
  if (newcomer) owned.set(newcomerRole, true);
  const roles = new Map(roleExists ? [[verificationRole, { id: verificationRole }]] : []);
  return fake('component', {
    guild: { roles: { cache: roles } },
    member: {
      roles: {
        cache: owned,
        add: async role => { if (addFails) throw new Error('Missing Permissions'); added.push(role.id); },
        remove: async roleId => { removed.push(roleId); }
      }
    },
    added,
    removed
  });
}

test('al verificarse se quita Lost Ember, el rol de recién llegado', async () => {
  const { newcomerRole } = require('../src/config/mainGuild');
  const { interaction } = verifyClick({ newcomer: true });
  await verifyButton(interaction);
  assert.deepEqual(interaction.removed, [newcomerRole]);
});

test('si no se pudo verificar, Lost Ember se queda', async () => {
  const { interaction } = verifyClick({ newcomer: true, addFails: true });
  await verifyButton(interaction);
  assert.deepEqual(interaction.removed, []);
});

test('quien entra recibe Lost Ember; un bot no', async () => {
  const { mainMemberAdd } = require('../src/core/EventPolicy');
  const { newcomerRole } = require('../src/config/mainGuild');
  const make = bot => {
    const added = [];
    const member = {
      user: { bot, displayAvatarURL: () => '' },
      guild: { roles: { cache: new Map([[newcomerRole, { id: newcomerRole }]]) }, channels: { cache: new Map() } },
      roles: { cache: new Map(), add: async role => { added.push(role.id); } }
    };
    return { member, added };
  };
  const person = make(false);
  await mainMemberAdd(person.member, { general: {} });
  assert.deepEqual(person.added, [newcomerRole]);
  const bot = make(true);
  await mainMemberAdd(bot.member, { general: {} });
  assert.deepEqual(bot.added, []);
});

test('al verificarse sale un aviso temporal que solo ve quien pulsa', async () => {
  const { interaction, calls } = verifyClick();
  await verifyButton(interaction);
  assert.equal(interaction.added.length, 1, 'el rol se da antes de confirmar');
  const [name, payload] = calls.at(-1);
  assert.equal(name, 'reply');
  assert.equal(payload.content, verifyButton.TEXTS.joined);
  assert.equal(payload.flags, 64);
});

test('quien ya estaba verificado ve que ya lo está', async () => {
  const { interaction, calls } = verifyClick({ hasRole: true });
  await verifyButton(interaction);
  assert.equal(interaction.added.length, 0);
  assert.equal(calls.at(-1)[1].content, verifyButton.TEXTS.already);
});

test('si el rol no se puede dar, no se confirma nada: se explica el fallo', async () => {
  const { interaction, calls } = verifyClick({ addFails: true });
  await verifyButton(interaction);
  assert.match(calls.at(-1)[1].content, /couldn't let you in/);
});
