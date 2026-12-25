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

function verifyClick({ hasRole = false, addFails = false, roleExists = true } = {}) {
  const { verificationRole } = require('../src/config/mainGuild');
  const added = [];
  const roles = new Map(roleExists ? [[verificationRole, { id: verificationRole }]] : []);
  return fake('component', {
    guild: { roles: { cache: roles } },
    member: {
      roles: {
        cache: new Map(hasRole ? [[verificationRole, true]] : []),
        add: async role => { if (addFails) throw new Error('Missing Permissions'); added.push(role.id); }
      }
    },
    added
  });
}

const modalText = modal => modal.components.map(component => component.content || '').join('\n');

test('al verificarse se abre una ventana que confirma la entrada', async () => {
  const { interaction, calls } = verifyClick();
  await verifyButton(interaction);
  assert.equal(interaction.added.length, 1, 'el rol se da antes de confirmar');
  const [name, modal] = calls.at(-1);
  assert.equal(name, 'showModal');
  assert.equal(modal.custom_id, verifyButton.DONE_MODAL_ID);
  assert.match(modalText(modal), /𝑇ℎ𝑒 𝑣𝑜𝑖𝑑 ℎ𝑎𝑠 ℎ𝑒𝑎𝑟𝑑 𝑦𝑜𝑢𝑟 𝑜𝑎𝑡ℎ/);
});

test('quien ya estaba verificado ve que ya está dentro', async () => {
  const { interaction, calls } = verifyClick({ hasRole: true });
  await verifyButton(interaction);
  assert.equal(interaction.added.length, 0);
  assert.match(modalText(calls.at(-1)[1]), /𝑎𝑙𝑟𝑒𝑎𝑑𝑦 𝑘𝑛𝑜𝑤𝑠 𝑦𝑜𝑢𝑟 𝑛𝑎𝑚𝑒/);
});

test('si el rol no se puede dar, no se confirma nada: se explica el fallo', async () => {
  const { interaction, calls } = verifyClick({ addFails: true });
  await verifyButton(interaction);
  assert.ok(!calls.some(([name]) => name === 'showModal'));
  assert.match(calls.at(-1)[1].content, /couldn't let you in/);
});

test('cerrar la ventana no deja nada en el canal', async () => {
  const { interaction, calls } = fake('modal');
  await verifyButton.closeDoneModal(interaction);
  assert.deepEqual(calls.map(([name]) => name), ['deferUpdate']);
});
