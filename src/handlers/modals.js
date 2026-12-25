// src/handlers/modals.js
const { updateGuildSection, getGuildConfig, addGuildListItem, removeGuildListItem } = require('../database/mongoManager');
const { brandingPanel, tiktokPanel, twitchPanel, youtubePanel } = require('../dashboard/panels');
const { updateDashboard, getActivePanel } = require('../dashboard/updater');
const { checkUser } = require('../platforms/tiktok/checks');
const { verifyStreamer } = require('../platforms/twitch/utils');
const { verifyChannel } = require('../platforms/youtube/utils');
const { clearWebhookCache } = require('../utils/webhookSender');
const { EmbedBuilder } = require('discord.js');
const { requireAdministrator, requireMainGuild } = require('../utils/interactionGuards');
const { isValidImageUrl } = require('../utils/imageUrlValidator');
const { clearUserState: clearTikTokUserState } = require('../platforms/tiktok/monitors');
const { clearUserState: clearTwitchUserState } = require('../platforms/twitch/monitors');
const { cleanYouTubeChannelCache } = require('../platforms/youtube/monitors');
const { friendlyError } = require('../utils/userMessage');

// ==================================================
// FUNCIÓN PARA ACTUALIZAR EL DASHBOARD DIRECTAMENTE (como safeUpdate pero para modales)
// ==================================================
async function updateDashboardDirectly(client, guildId) {
  try {
    const config = await getGuildConfig(guildId);
    if (!config.dashboard?.channel || !config.dashboard?.message) return false;
    
    const channel = await client.channels.fetch(config.dashboard.channel);
    if (!channel) return false;
    
    const message = await channel.messages.fetch(config.dashboard.message);
    if (!message) return false;
    
    // Obtener el panel activo actual
    const activePanel = await getActivePanel(guildId);
    const { getPanelForGuild } = require('../dashboard/updater');
    const panel = await getPanelForGuild(guildId, activePanel.type, activePanel.mode);
    
    await message.edit(panel);
    console.log(`[Dashboard] Actualizado directamente para guild ${guildId}, panel: ${activePanel.type}`);
    return true;
  } catch (error) {
    console.error(`[Dashboard] Error actualizando directamente:`, error);
    return false;
  }
}

// Función para actualizar el dashboard después de un modal
async function refreshAfterModal(client, guildId) {
  // Esperar un momento para que la BD se actualice
  setTimeout(async () => {
    await updateDashboardDirectly(client, guildId);
  }, 500);
}

// Función para responder al modal y procesar en segundo plano
async function processModalAsync(interaction, client, callback) {
  await interaction.reply({ 
    content: '⏳ **Procesando solicitud...**\n\nLa verificación puede tomar unos segundos. Te notificaré cuando termine.', 
    flags: 64 
  });
  
  setTimeout(async () => {
    try {
      const result = await callback();
      
      const followUp = {
        content: result.message,
        flags: 64
      };
      
      if (result.embed) {
        followUp.embeds = [result.embed];
      }
      
      await interaction.followUp(followUp);
      
      // Actualizar dashboard después de la operación
      await updateDashboardDirectly(client, interaction.guild.id);
      
    } catch (error) {
      console.error('Error en procesamiento asíncrono:', error);
      await interaction.followUp({ 
        content: `❌ ${friendlyError(error, interaction)}`, 
        flags: 64 
      });
    }
  }, 100);
}

// Función para normalizar arrays según la plataforma
function normalizeUserArray(users, platform = 'general') {
  if (platform === 'youtube') {
    return [...new Set(users)];
  }
  return [...new Set(users.map(u => u.toLowerCase()))];
}

async function handleModal(interaction, client) {
  if (!interaction.isModalSubmit()) return;
  if (!interaction.guild) {
    try {
      await interaction.reply({ content: '❌ Este comando solo puede usarse en un servidor.', flags: 64 });
    } catch (e) {}
    return;
  }

  if (String(interaction.customId || '').startsWith('tempvoice:')) {
    const { handleTempVoiceModal } = require('../core/TempVoiceService');
    if (await handleTempVoiceModal(interaction)) return;
  }

  if (interaction.customId.startsWith('community_')) {
    const { handleCommunityModal } = require('../core/CommunityService');
    if (await handleCommunityModal(interaction, client)) return;
  }

  if (!await requireMainGuild(interaction)) return;
  if (!await requireAdministrator(interaction)) return;

  const guildId = interaction.guild.id;
  
  // ==================================================
  // BRANDING NAME
  // ==================================================
  if (interaction.customId === 'branding_name_modal') {
    const name = interaction.fields.getTextInputValue('server_name')?.trim();
    if (name) {
      await updateGuildSection(guildId, 'branding', { name });
      clearWebhookCache(guildId);
    }
    await interaction.reply({ 
      content: `✅ Desde ahora el bot firma sus mensajes como **${name}** en este servidor.`, 
      flags: 64 
    });
    
    // Actualizar dashboard directamente después del cambio
    await updateDashboardDirectly(client, guildId);
    return;
  }

  // ==================================================
  // BRANDING AVATAR
  // ==================================================
  if (interaction.customId === 'branding_avatar_modal') {
    const avatar = interaction.fields.getTextInputValue('avatar_url')?.trim();
    
    if (!avatar) {
      await interaction.reply({ content: '❌ Pega el enlace de una imagen.', flags: 64 });
      return;
    }
    
    await interaction.reply({ content: '🔍 Verificando imagen...', flags: 64 });
    
    const isValid = await isValidImageUrl(avatar);
    
    if (!isValid) {
      return interaction.editReply({ 
        content: '❌ Ese enlace no lleva a una imagen. Copia el enlace de una imagen (JPG, PNG, GIF o WEBP) que se pueda abrir sin iniciar sesión.' 
      });
    }
    
    await updateGuildSection(guildId, 'branding', { avatar });
    clearWebhookCache(guildId);
    
    await interaction.editReply({ 
      content: '✅ Desde ahora el bot firma sus mensajes con esta imagen en este servidor.', 
      flags: 64 
    });
    
    // Actualizar dashboard directamente después del cambio
    await updateDashboardDirectly(client, guildId);
    return;
  }

  // ==================================================
  // TIKTOK ADD
  // ==================================================
  if (interaction.customId === 'tiktok_add_modal') {
    const username = interaction.fields.getTextInputValue('username').replace('@', '').trim().toLowerCase();
    
    if (!username) {
      await interaction.reply({ content: '❌ Nombre de usuario inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      const user = await checkUser(username);
      
      if (!user?.exists) {
        return { message: `❌ No se encontró el usuario **@${username}** en TikTok.\n\nVerifica que el nombre sea correcto.` };
      }
      
      const realUser = user.username.toLowerCase();
      let config = await getGuildConfig(guildId);
      if (!config.tiktok) config.tiktok = { users: [] };
      config.tiktok.users = normalizeUserArray(config.tiktok.users, 'tiktok');
      
      if (config.tiktok.users.includes(realUser)) {
        return { message: `⚠️ El usuario **@${realUser}** ya está entre las cuentas que sigue el bot.` };
      }
      
      config = await addGuildListItem(guildId, 'tiktok', 'users', realUser);
      
      const embed = new EmbedBuilder()
        .setTitle('✅ Usuario añadido')
        .setDescription(`**@${realUser}** ha sido añadido a las cuentas que sigue el bot.`)
        .addFields(
          { name: '📊 Total usuarios', value: `${config.tiktok.users.length}`, inline: true },
          { name: '🎭 Nickname', value: user.nickname || realUser, inline: true }
        )
        .setColor(0x00FF00)
        .setTimestamp();
      
      return { message: `✅ **@${realUser}** añadido correctamente.`, embed };
    });
    return;
  }

  // ==================================================
  // TIKTOK REMOVE
  // ==================================================
  if (interaction.customId === 'tiktok_remove_modal') {
    const username = interaction.fields.getTextInputValue('username').replace('@', '').trim().toLowerCase();
    
    if (!username) {
      await interaction.reply({ content: '❌ Nombre de usuario inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      let config = await getGuildConfig(guildId);
      if (!config.tiktok) config.tiktok = { users: [] };
      config.tiktok.users = normalizeUserArray(config.tiktok.users, 'tiktok');
      
      const existingUser = config.tiktok.users.find(u => u === username);
      
      if (!existingUser) {
        return { message: `❌ El usuario **@${username}** no está entre las cuentas que sigue el bot.\n\nLas cuentas que sigue están en «Avisos de redes» del panel (/panel).` };
      }
      
      config = await removeGuildListItem(guildId, 'tiktok', 'users', existingUser);
      await clearTikTokUserState(guildId, existingUser);
      
      return { message: `✅ **@${existingUser}** eliminado de las cuentas que sigue el bot.\n\n📋 Cuentas restantes: ${config.tiktok.users.length}` };
    });
    return;
  }

  // ==================================================
  // TWITCH ADD
  // ==================================================
  if (interaction.customId === 'twitch_add_modal') {
    const username = interaction.fields.getTextInputValue('username').replace('@', '').trim().toLowerCase();
    
    if (!username) {
      await interaction.reply({ content: '❌ Nombre de usuario inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      const data = await verifyStreamer(username);
      
      if (!data?.exists) {
        return { message: `❌ No se encontró el canal **${username}** en Twitch.\n\nVerifica que el nombre sea correcto.` };
      }
      
      let config = await getGuildConfig(guildId);
      if (!config.twitch) config.twitch = { users: [] };
      config.twitch.users = normalizeUserArray(config.twitch.users, 'twitch');
      
      if (config.twitch.users.includes(username)) {
        return { message: `⚠️ El canal **${data.name}** ya está entre las cuentas que sigue el bot.` };
      }
      
      config = await addGuildListItem(guildId, 'twitch', 'users', username);
      
      const embed = new EmbedBuilder()
        .setTitle('✅ Streamer añadido')
        .setDescription(`**${data.name}** ha sido añadido a las cuentas que sigue el bot.`)
        .addFields(
          { name: '📊 Total canales', value: `${config.twitch.users.length}`, inline: true },
          { name: '🎭 Login', value: data.login, inline: true }
        )
        .setThumbnail(data.avatar)
        .setColor(0x9146FF)
        .setTimestamp();
      
      return { message: `✅ **${data.name}** añadido correctamente.`, embed };
    });
    return;
  }

  // ==================================================
  // TWITCH REMOVE
  // ==================================================
  if (interaction.customId === 'twitch_remove_modal') {
    const username = interaction.fields.getTextInputValue('username').replace('@', '').trim().toLowerCase();
    
    if (!username) {
      await interaction.reply({ content: '❌ Nombre de usuario inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      let config = await getGuildConfig(guildId);
      if (!config.twitch) config.twitch = { users: [] };
      config.twitch.users = normalizeUserArray(config.twitch.users, 'twitch');
      
      const existingUser = config.twitch.users.find(u => u === username);
      
      if (!existingUser) {
        return { message: `❌ El canal **${username}** no está entre las cuentas que sigue el bot.\n\nLos canales que sigue están en «Avisos de redes» del panel (/panel).` };
      }
      
      config = await removeGuildListItem(guildId, 'twitch', 'users', existingUser);
      await clearTwitchUserState(guildId, existingUser);
      
      return { message: `✅ **${existingUser}** eliminado de las cuentas que sigue el bot.\n\n📋 Canales restantes: ${config.twitch.users.length}` };
    });
    return;
  }

  // ==================================================
  // YOUTUBE ADD
  // ==================================================
  if (interaction.customId === 'youtube_add_modal') {
    const input = interaction.fields.getTextInputValue('channel_input').trim();
    
    if (!input) {
      await interaction.reply({ content: '❌ Nombre de canal inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      const channel = await verifyChannel(input);
      
      if (!channel.exists) {
        return { message: `❌ No se encontró el canal **${input}** en YouTube.\n\nVerifica que el nombre, handle o URL sea correcto.` };
      }
      
      let config = await getGuildConfig(guildId);
      if (!config.youtube) config.youtube = { users: [] };
      config.youtube.users = normalizeUserArray(config.youtube.users, 'youtube');
      
      const channelId = channel.id;
      const exists = config.youtube.users.some(id => id === channelId);
      
      if (exists) {
        return { message: `⚠️ El canal **${channel.name}** ya está entre las cuentas que sigue el bot.` };
      }
      
      config = await addGuildListItem(guildId, 'youtube', 'users', channelId);
      
      console.log(`[YouTube] Canal guardado con ID: ${channelId} (original: ${channel.id})`);
      
      const embed = new EmbedBuilder()
        .setTitle('✅ Canal añadido')
        .setDescription(`**${channel.name}** ha sido añadido a las cuentas que sigue el bot.`)
        .addFields(
          { name: '📊 Total canales', value: `${config.youtube.users.length}`, inline: true },
          { name: '👥 Suscriptores', value: channel.subscribers?.toLocaleString() || 'N/A', inline: true },
          { name: '📺 Handle', value: `@${channel.handle || channel.id}`, inline: true },
          { name: '🆔 ID', value: channel.id, inline: false }
        )
        .setThumbnail(channel.avatar)
        .setColor(0xFF0000)
        .setTimestamp();
      
      return { message: `✅ **${channel.name}** añadido correctamente.`, embed };
    });
    return;
  }

  // ==================================================
  // YOUTUBE REMOVE
  // ==================================================
  if (interaction.customId === 'youtube_remove_modal') {
    const input = interaction.fields.getTextInputValue('channel_input').trim();
    
    if (!input) {
      await interaction.reply({ content: '❌ Nombre de canal inválido.', flags: 64 });
      return;
    }
    
    await processModalAsync(interaction, client, async () => {
      let config = await getGuildConfig(guildId);
      if (!config.youtube) config.youtube = { users: [] };
      config.youtube.users = normalizeUserArray(config.youtube.users, 'youtube');
      
      let foundChannelId = null;
      let foundChannelName = null;
      
      for (const channelId of config.youtube.users) {
        const info = await verifyChannel(channelId);
        if (info.exists) {
          const inputLower = input.toLowerCase();
          const handleLower = info.handle?.toLowerCase();
          const nameLower = info.name?.toLowerCase();
          
          if (channelId === input || handleLower === inputLower || nameLower === inputLower) {
            foundChannelId = channelId;
            foundChannelName = info.name;
            break;
          }
        }
      }
      
      if (!foundChannelId) {
        return { message: `❌ No se encontró el canal **${input}** entre las cuentas que sigue el bot.\n\nLos canales que sigue están en «Avisos de redes» del panel (/panel).` };
      }
      
      config = await removeGuildListItem(guildId, 'youtube', 'users', foundChannelId);
      
      await cleanYouTubeChannelCache(guildId, foundChannelId);
      
      return { message: `✅ **${foundChannelName || foundChannelId}** eliminado de las cuentas que sigue el bot.\n\n📋 Canales restantes: ${config.youtube.users.length}` };
    });
    return;
  }
}

module.exports = { handleModal };
