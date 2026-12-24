const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { updateGuildConfig, getGuildConfig } = require('../../database/mongoManager');
const { updateDashboard, getActivePanel } = require('../../dashboard/updater');
const { clearGuildCache: clearTikTokGuildCache } = require('../../platforms/tiktok/monitors');
const { clearGuildCache: clearTwitchGuildCache } = require('../../platforms/twitch/monitors');
const { clearGuildCache: clearYouTubeGuildCache } = require('../../platforms/youtube/monitors');
const { CAPABILITIES, requireCapability } = require('../../core/PermissionService');
const { createDefaultGuildConfig, applyBotNickname } = require('../../config/defaultGuild');
const { moduleDefaults } = require('../../config/guildPolicy');
const { friendlyError } = require('../../utils/userMessage');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('resetconfig')
    .setDescription('Borra TODA la configuración del bot en este servidor (canales, cuentas, nombre y logo)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const config = await getGuildConfig(interaction.guildId);
    
    // Verificar si hay algo que resetear
    const hasGeneral = config.general && Object.values(config.general).some(v => v);
    const hasTikTok = config.tiktok?.users?.length > 0 || config.tiktok?.liveChannel || config.tiktok?.videoChannel;
    const hasTwitch = config.twitch?.users?.length > 0 || config.twitch?.liveChannel;
    const hasYouTube = config.youtube?.users?.length > 0 || config.youtube?.liveChannel || config.youtube?.videoChannel || config.youtube?.shortChannel;
    const hasBranding = config.branding?.name || config.branding?.avatar;
    const hasCommunity = config.community?.tickets?.panelChannel || config.community?.tickets?.staffRoles?.length ||
      config.community?.suggestions?.channel || config.community?.selfRoles?.roles?.length || config.community?.starboard?.channel;
    const defaults = moduleDefaults();
    const hasModuleChanges = Object.keys(defaults).some(name => config.features?.[name] !== undefined && config.features[name] !== defaults[name]);
    
    if (!hasGeneral && !hasTikTok && !hasTwitch && !hasYouTube && !hasBranding && !hasCommunity && !hasModuleChanges) {
      return interaction.reply({ 
        content: 'No hay nada que restablecer: este servidor ya está como recién instalado.', 
        flags: 64 
      });
    }

    // Crear embed de confirmación
    const embed = new EmbedBuilder()
      .setTitle('⚠️ Restablecer toda la configuración')
      .setDescription('Voy a borrar toda la configuración de este servidor y dejarla como recién instalada.')
      .setColor(0xFF0000)
      .addFields(
        { name: '📋 General', value: hasGeneral ? '✅ Canales configurados' : '❌ Sin datos', inline: true },
        { name: '🎭 TikTok', value: hasTikTok ? `✅ ${config.tiktok?.users?.length || 0} usuarios, canales configurados` : '❌ Sin datos', inline: true },
        { name: '📺 Twitch', value: hasTwitch ? `✅ ${config.twitch?.users?.length || 0} canales, canal configurado` : '❌ Sin datos', inline: true },
        { name: '📀 YouTube', value: hasYouTube ? `✅ ${config.youtube?.users?.length || 0} canales, canales configurados` : '❌ Sin datos', inline: true },
        { name: '🎨 Nombre y logo', value: hasBranding ? '✅ Personalizados' : '❌ Sin datos', inline: true },
        { name: '🌐 Comunidad', value: hasCommunity ? '✅ Módulos configurados' : '❌ Sin datos', inline: true },
        { name: '🧩 Módulos', value: hasModuleChanges ? '✅ Estados personalizados' : '❌ Valores iniciales', inline: true }
      )
      .setFooter({ text: 'No se puede deshacer. Se borran: canales, cuentas seguidas, nombre y logo.' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('confirm_reset_config').setLabel('Restablecer todo').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('cancel_reset_config').setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      embeds: [embed],
      components: [row],
      flags: 64
    });

    const filter = i => i.user.id === interaction.user.id
      && ['confirm_reset_config', 'cancel_reset_config'].includes(i.customId);
    const response = await interaction.fetchReply();
    const collector = response.createMessageComponentCollector({ filter, time: 30000, max: 1 });

    collector.on('collect', async i => {
      if (!await requireCapability(i, CAPABILITIES.GUILD_ADMIN)) return;
      if (i.customId === 'confirm_reset_config') {
        await i.deferUpdate();
        
        try {
          // Resetear toda la configuración
          const resetConfig = createDefaultGuildConfig(interaction.guildId);
          
          await updateGuildConfig(interaction.guildId, resetConfig);
          
          // Limpiar toda la caché del guild
          await Promise.all([
            clearTikTokGuildCache(interaction.guildId),
            clearTwitchGuildCache(interaction.guildId),
            clearYouTubeGuildCache(interaction.guildId)
          ]);
          
          // Limpiar webhook cache
          const { clearWebhookCache } = require('../../utils/webhookSender');
          clearWebhookCache(interaction.guildId);

          // El apodo vuelve al de fábrica (Vesper o AnkeBot en los servidores
          // principales).
          await applyBotNickname(interaction.guild, resetConfig, 'Configuración restablecida').catch(() => null);
          
          const successEmbed = new EmbedBuilder()
            .setTitle('✓ Configuración restablecida')
            .setDescription('Este servidor quedó como recién instalado.\n\nUsa `/config-dashboard` para volver a publicar el panel.')
            .setColor(0x00FF00)
            .setTimestamp();
          
          await i.editReply({ embeds: [successEmbed], components: [] });
          
          // Refrescar dashboard si existe
          const activePanel = await getActivePanel(interaction.guildId);
          await updateDashboard(interaction.client, interaction.guildId, activePanel.type, activePanel.mode);
          
        } catch (error) {
          console.error('Error resetting config:', error);
          await i.editReply({ 
            content: `❌ No pude restablecer la configuración. ${friendlyError(error, interaction)}`,
            components: [],
            embeds: []
          });
        }
        
      } else if (i.customId === 'cancel_reset_config') {
        await i.update({ 
          content: '❌ Operación cancelada. La configuración no ha sido modificada.',
          embeds: [],
          components: [] 
        });
      }
    });

    collector.on('end', async collected => {
      if (collected.size === 0) {
        await interaction.editReply({ 
          content: '⏰ Tiempo de espera agotado. Operación cancelada.',
          components: [],
          embeds: []
        });
      }
    });
  }
};
