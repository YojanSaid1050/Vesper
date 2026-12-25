const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { friendlyError } = require('../../utils/userMessage');
const { doneQuietly } = require('../../utils/quietDone');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Borra mensajes del canal')
    .addIntegerOption(opt => opt.setName('cantidad').setDescription('Cantidad de mensajes a borrar').setRequired(true).setMinValue(1).setMaxValue(100))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });
    const cantidad = interaction.options.getInteger('cantidad');
    let mensajes;
    try {
      mensajes = await interaction.channel.bulkDelete(cantidad, true);
    } catch (error) {
      const motivo = /Missing Permissions|50013/.test(String(error?.message))
        ? 'Me falta el permiso «Gestionar mensajes» en este canal.'
        : `Discord no permitió borrar los mensajes. ${friendlyError(error, '', interaction)}`.trim();
      return interaction.editReply({ content: `❌ ${motivo}` });
    }

    // Si se borró todo, no queda ningún aviso: los mensajes ya no están y la
    // purga sale en el registro del equipo. Solo se avisa cuando faltan
    // mensajes, porque Discord no deja borrar en bloque los de más de 14 días.
    const restantes = cantidad - mensajes.size;
    if (restantes <= 0) return doneQuietly(interaction);
    const borrados = mensajes.size === 1 ? 'Borré 1 mensaje' : `Borré ${mensajes.size} mensajes`;
    return interaction.editReply({
      content: `⚠️ ${borrados}. ${restantes === 1 ? 'El otro tiene' : `Los otros ${restantes} tienen`} más de 14 días o no existen, y Discord no deja borrarlos en bloque.`
    });
  }
};