const { Events, MessageFlags } = require('discord.js');
const { isMainGuild, commandAvailable } = require('../config/guildPolicy');
const { CAPABILITIES, requireCapability } = require('../core/PermissionService');
const PathPanel = require('../core/PathPanel');
const AnkeriePanels = require('../core/AnkeriePanels');
const { friendlyError } = require('../utils/userMessage');

const COLLECTOR_ONLY_COMPONENT_IDS = new Set([
  'tiktok_clear_confirm', 'tiktok_clear_cancel',
  'twitch_clear_confirm', 'twitch_clear_cancel',
  'youtube_clear_confirm', 'youtube_clear_cancel',
  'confirm_reset_config', 'cancel_reset_config',
  'resetalldb_confirm', 'resetalldb_cancel',
  'personal_data_confirm', 'personal_data_cancel'
]);

function inferredCapability(commandName) {
  if (commandName === 'resetalldb') return CAPABILITIES.GLOBAL_OWNER;
  if (/^(tiktok|twitch|youtube)-/.test(commandName)) return CAPABILITIES.SOCIAL_MANAGE;
  if (['clear', 'advertir', 'aislar', 'sanciones'].includes(commandName)) return CAPABILITIES.MODERATE;
  if (['branding', 'cache', 'config-dashboard', 'forcecheck', 'resetbranding', 'resetconfig', 'serverconfig',
    'setbotavatar', 'setbotlog', 'setbotname', 'setbotrole', 'setgoodbye', 'setlog', 'setwelcome', 'testbranding', 'idioma'].includes(commandName)) {
    return CAPABILITIES.GUILD_ADMIN;
  }
  return null;
}

// ==================================================
// PANEL «CHOOSE YOUR PATH» DE EMBERS VOID
// ==================================================
// Cualquier clic en el panel (menús de color y país, botones de juegos y
// plataformas, o los botones de paneles antiguos) abre una ventana emergente
// con lo que la persona tiene marcado. Ahí puede quitar o poner lo que quiera
// y, al guardar, la ventana se cierra sin dejar mensajes temporales.
async function handleColorRoles(interaction) {
  if (!isMainGuild(interaction.guildId || interaction.guild?.id)) return false;
  const customId = String(interaction.customId ?? '');
  if (interaction.isModalSubmit?.() && customId === PathPanel.MODAL_ID) return PathPanel.savePath(interaction);
  if (!(interaction.isButton?.() || interaction.isStringSelectMenu?.())) return false;
  if (!PathPanel.isPathComponent(customId)) return false;
  return PathPanel.openPathModal(interaction);
}

// ==================================================
// EVENTO PRINCIPAL
// ==================================================
module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction, client) {
    try {
      // ==================================================
      // COLOR ROLES (primero, porque son interacciones específicas)
      // ==================================================
      const handled = await handleColorRoles(interaction);
      if (handled) return;

      // Paneles de Ankerie Dimension (verificación y autoroles).
      if (await AnkeriePanels.handleInteraction(interaction)) return;

      // ==================================================
      // SLASH COMMANDS
      // ==================================================
      if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;

        if (!commandAvailable(command, interaction.guildId)) {
          return interaction.reply({ content: 'Este comando no está disponible en este servidor.', flags: 64 }).catch(() => null);
        }
        const capability = command.capability || inferredCapability(command.data.name);
        if (capability && !await requireCapability(interaction, capability)) return;

        try {
          await command.execute(interaction, client);
        } catch (error) {
          console.error(`Error en comando ${interaction.commandName}:`, error);
          // Si el comando ya respondió, reply() lanzaría InteractionAlreadyReplied
          // y el error real quedaba oculto tras un fallo secundario.
          const content = `❌ ${friendlyError(error, 'No pude terminar ese comando. Inténtalo de nuevo en un momento.', interaction)}`;
          try {
            if (interaction.deferred && !interaction.replied) {
              await interaction.editReply({ content });
            } else if (interaction.replied || interaction.deferred) {
              await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
            } else {
              await interaction.reply({ content, flags: MessageFlags.Ephemeral });
            }
          } catch (replyError) {
            console.error('No se pudo notificar el error al usuario:', replyError.message);
          }
        }
        return;
      }

      // ==================================================
      // BOTONES
      // ==================================================
      if (interaction.isButton()) {
        // Estos botones pertenecen a collectors efímeros creados por comandos.
        // El listener del collector hará la validación de usuario y expiración.
        if (COLLECTOR_ONLY_COMPONENT_IDS.has(interaction.customId)) return;
        const { handleButton } = require('../handlers/buttons');
        return await handleButton(interaction, client);
      }

      // ==================================================
      // SELECT MENUS
      // ==================================================
      if (interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isUserSelectMenu()) {
        const { handleSelect } = require('../handlers/selects');
        return await handleSelect(interaction, client);
      }

      // ==================================================
      // MODALS
      // ==================================================
      if (interaction.isModalSubmit()) {
        const { handleModal } = require('../handlers/modals');
        return await handleModal(interaction, client);
      }

    } catch (error) {
      console.error('❌ Error en interactionCreate:', error);
      // Si ya se había respondido con «pensando…», hay que cerrar esa respuesta:
      // antes la persona se quedaba esperando para siempre sin saber qué pasó.
      const content = `❌ ${friendlyError(error, 'Algo falló al hacer eso. Inténtalo de nuevo en un momento.', interaction)}`;
      try {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        } else if (interaction.deferred && !interaction.replied) {
          await interaction.editReply({ content, embeds: [], components: [] });
        } else {
          await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
        }
      } catch {}
    }
  }
};

module.exports.COLLECTOR_ONLY_COMPONENT_IDS = COLLECTOR_ONLY_COMPONENT_IDS;
module.exports.inferredCapability = inferredCapability;
