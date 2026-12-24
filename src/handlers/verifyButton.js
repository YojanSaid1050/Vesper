const { verificationRole } = require('../config/mainGuild');

// Botón de verificación de Embers Void. Lo pulsa cada miembro nuevo, así que
// habla inglés con la voz del vacío.

module.exports = async function verifyButton(interaction) {
  const roleId = verificationRole;
  const role = interaction.guild.roles.cache.get(roleId);

  if (!role) {
    return interaction.reply({
      content: '❌ I could not find the verification role. Please let the staff know.',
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
