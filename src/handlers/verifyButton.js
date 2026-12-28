const { MessageFlags } = require('discord.js');
const { verificationRole, newcomerRole } = require('../config/mainGuild');

// El botón de verificación solo existe en Embers Void, así que responde en la
// voz de ese servidor: en inglés. Es la única confirmación de «hecho» que deja
// el bot: un mensaje que solo ve quien pulsa y que se borra a los pocos
// segundos. Solo dice que entró cuando el rol ya está puesto; si Discord no
// deja darlo, se explica el fallo.
const NOTICE_MS = 6_000;

const TEXTS = {
  joined: '✦ 𝑌𝑜𝑢 𝑎𝑟𝑒 𝑛𝑜𝑤 𝑣𝑒𝑟𝑖𝑓𝑖𝑒𝑑. 𝑊𝑒𝑙𝑐𝑜𝑚𝑒 𝑡𝑜 𝑡ℎ𝑒 𝑣𝑜𝑖𝑑. ✦',
  already: '✦ 𝑌𝑜𝑢 𝑎𝑟𝑒 𝑎𝑙𝑟𝑒𝑎𝑑𝑦 𝑣𝑒𝑟𝑖𝑓𝑖𝑒𝑑. ✦'
};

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

  // Al verificarse deja de ser recién llegado: se quita Lost Ember. Si
  // Discord no deja quitarlo, la verificación ya está hecha y no se avisa.
  if (newcomerRole && interaction.member.roles.cache.has(newcomerRole)) {
    await interaction.member.roles.remove(newcomerRole).catch(() => null);
  }

  await interaction.reply({ content: TEXTS[already ? 'already' : 'joined'], flags: MessageFlags.Ephemeral });
  const timer = setTimeout(() => interaction.deleteReply().catch(() => null), NOTICE_MS);
  timer.unref?.();
  return null;
}

module.exports = verifyButton;
module.exports.TEXTS = TEXTS;
module.exports.NOTICE_MS = NOTICE_MS;
