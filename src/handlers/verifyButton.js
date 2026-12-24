const { verificationRole } = require('../config/mainGuild');

// El botón de verificación solo existe en Embers Void, así que responde en la
// voz de ese servidor: en inglés.
module.exports = async function verifyButton(interaction) {
  const roleId = verificationRole;
  const role = interaction.guild.roles.cache.get(roleId);

  if (!role) {
    return interaction.reply({
      content: "I couldn't find the verification role. Ask a moderator to check it.",
      flags: 64
    });
  }

  if (interaction.member.roles.cache.has(role.id)) {
    return interaction.reply({
      content: '🌑 You have already embraced the void.',
      flags: 64
    });
  }

  await interaction.member.roles.add(role);
  return interaction.reply({
    content: '🌑 You have embraced the void.',
    flags: 64
  });
};
