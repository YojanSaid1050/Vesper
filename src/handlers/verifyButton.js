const { ModalBuilder, TextDisplayBuilder, MessageFlags } = require('discord.js');
const { verificationRole } = require('../config/mainGuild');

// El botón de verificación solo existe en Embers Void, así que responde en la
// voz de ese servidor: en inglés. Al verificarse se abre una ventana emergente
// que confirma la entrada (o recuerda que ya estaba dentro); no queda ningún
// mensaje en el canal. La ventana solo se abre cuando el rol ya está puesto:
// si Discord no deja darlo, se avisa del fallo en un mensaje privado.
const DONE_MODAL_ID = 'verify_done';

const TEXTS = {
  joined: '### ✦ 𝑇ℎ𝑒 𝑣𝑜𝑖𝑑 ℎ𝑎𝑠 ℎ𝑒𝑎𝑟𝑑 𝑦𝑜𝑢𝑟 𝑜𝑎𝑡ℎ ✦\n'
    + 'You are now part of **Embers Void**. Every path of the realm is open to you.\n\n'
    + '*Close this window and choose your path in Roles.*',
  already: '### ✦ 𝑇ℎ𝑒 𝑣𝑜𝑖𝑑 𝑎𝑙𝑟𝑒𝑎𝑑𝑦 𝑘𝑛𝑜𝑤𝑠 𝑦𝑜𝑢𝑟 𝑛𝑎𝑚𝑒 ✦\n'
    + 'You embraced it before, so the realm is already open to you.\n\n'
    + '*May your embers keep burning.*'
};

function buildDoneModal(state) {
  return new ModalBuilder()
    .setCustomId(DONE_MODAL_ID)
    .setTitle('Embrace the Void')
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(TEXTS[state]));
}

async function verifyButton(interaction) {
  const role = interaction.guild.roles.cache.get(verificationRole);

  if (!role) {
    return interaction.reply({
      content: "I couldn't find the verification role. Ask a moderator to check it.",
      flags: MessageFlags.Ephemeral
    });
  }

  const already = interaction.member.roles.cache.has(role.id);
  if (!already) {
    try {
      await interaction.member.roles.add(role);
    } catch {
      return interaction.reply({
        content: "I couldn't let you in: I'm missing «Manage Roles», or the role sits above mine. Ask a moderator.",
        flags: MessageFlags.Ephemeral
      });
    }
  }

  try {
    return await interaction.showModal(buildDoneModal(already ? 'already' : 'joined'));
  } catch (error) {
    // Sin ventana (Discord la rechazó o se pasó el tiempo) el rol ya está
    // dado: se cierra el clic en silencio, porque la persona ve los canales.
    console.error('❌ No se pudo abrir la ventana de verificación:', error?.message || error);
    if (!interaction.deferred && !interaction.replied) return interaction.deferUpdate().catch(() => null);
    return null;
  }
}

// «Submit» de la ventana: solo la cierra.
async function closeDoneModal(interaction) {
  return interaction.deferUpdate().catch(() => null);
}

module.exports = verifyButton;
module.exports.DONE_MODAL_ID = DONE_MODAL_ID;
module.exports.buildDoneModal = buildDoneModal;
module.exports.closeDoneModal = closeDoneModal;
