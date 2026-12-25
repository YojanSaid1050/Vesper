const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { updateGuildSection } = require('../../database/mongoManager');

// Idioma en el que el bot habla en este servidor. También se cambia desde el
// panel web, en Ajustes.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('idioma')
    .setDescription('Elige el idioma en el que habla el bot en este servidor')
    .addStringOption(option => option
      .setName('idioma')
      .setDescription('Idioma del bot')
      .setRequired(true)
      .addChoices(
        { name: 'Español', value: 'es' },
        { name: 'English', value: 'en' }
      ))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    if (!interaction.guildId) {
      return interaction.reply({ content: '❌ Este comando solo puede usarse en un servidor.', flags: MessageFlags.Ephemeral });
    }
    const language = interaction.options.getString('idioma') === 'en' ? 'en' : 'es';
    await updateGuildSection(interaction.guildId, 'general', { language });
    // La respuesta se escribe en español y sale ya en el idioma recién guardado.
    const content = language === 'en'
      ? '✅ Listo: desde ahora el bot habla en inglés en este servidor.'
      : '✅ Listo: desde ahora el bot habla en español en este servidor.';
    return interaction.reply({ content, flags: MessageFlags.Ephemeral });
  }
};
