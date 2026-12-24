const { verificationRole } = require('../config/mainGuild');

// El botón de verificación solo existe en Embers Void, así que responde en la
// voz de ese servidor: en inglés. Al verificarse, la persona ve aparecer los
// canales, así que el clic no deja ningún mensaje temporal; solo se avisa si
// algo falla.
module.exports = async function verifyButton(interaction) {
  const roleId = verificationRole;
  const role = interaction.guild.roles.cache.get(roleId);

  if (!role) {
    return interaction.reply({
      content: "I couldn't find the verification role. Ask a moderator to check it.",
      flags: 64
    });
  }

  if (!interaction.member.roles.cache.has(role.id)) {
    try {
      await interaction.member.roles.add(role);
    } catch {
      return interaction.reply({
        content: "I couldn't let you in: I'm missing «Manage Roles», or the role sits above mine. Ask a moderator.",
        flags: 64
      });
    }
  }
  return interaction.deferUpdate();
};
