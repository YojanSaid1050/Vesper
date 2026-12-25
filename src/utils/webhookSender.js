const { getGuildConfig } = require('../database/mongoManager');
const { monitorError } = require('./logger');
const { clampPayload } = require('./discordLimits');
const { identitySources, isThemedMainGuild } = require('../config/guildPolicy');
const { assetUrl } = require('./assets');

// Avatar de fábrica de AnkeBot en Ankerie Dimension. Viene dentro del bot, así
// que sigue ahí aunque Render reinicie el servicio.
function defaultAvatar(guildId) {
  return isThemedMainGuild(guildId) ? assetUrl('ankebot-avatar.png') : null;
}

const webhookCache = new Map();
const CACHE_DURATION = 5 * 60 * 1000;
const channelQueues = new Map();

async function getWebhook(channel) {
  // Hilos, MD o canales a medio cargar: no hay webhook posible y se publica
  // con la cuenta del bot.
  if (!channel?.guild || typeof channel.fetchWebhooks !== 'function') return null;
  const cacheKey = `${channel.guild.id}_${channel.id}`;
  const cached = webhookCache.get(cacheKey);
  
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return cached.webhook;
  }
  
  try {
    const hooks = await channel.fetchWebhooks();
    let webhook = hooks.find(hook => hook.owner?.id === channel.client.user.id);
    
    if (!webhook) {
      webhook = await channel.createWebhook({
        name: 'Vesper Bot',
        reason: 'Auto-created webhook for branded messages'
      });
    }
    
    webhookCache.set(cacheKey, {
      webhook: webhook,
      timestamp: Date.now()
    });
    
    return webhook;
  } catch (error) {
    monitorError('Webhook', 'Fetch/Create', channel.guild.id, error);
    return null;
  }
}

// Los botones y menús salen también por el webhook: como lo crea el propio
// bot, Discord lo trata como «de la aplicación» y le manda los clics. Si algún
// día dejara de funcionar, BRANDED_COMPONENTS=false vuelve a publicarlos con
// la cuenta del bot sin tocar el código.
function brandInteractive() {
  return String(process.env.BRANDED_COMPONENTS ?? 'true').toLowerCase() !== 'false';
}

async function sendBrandedMessageNow(channel, payload, options = {}) {
  if (!channel?.guild || (options.interactive && !brandInteractive())) {
    return channel.send({ ...payload, allowedMentions: options.allowedMentions || payload.allowedMentions || { parse: [], roles: [], users: [] } });
  }
  try {
    const config = await getGuildConfig(channel.guild.id);
    // Solo lo que cubre el plan: sin premium, el nombre y el logo guardados
    // no se usan y el mensaje sale con los de la cuenta del bot.
    const { profile, branding } = identitySources(config, channel.guild.id);
    const allowedRoleIds = [
      config.tiktok?.pingRole,
      config.twitch?.pingRole,
      config.youtube?.pingRole
    ].filter(Boolean);
    // Algunas publicaciones (por ejemplo, las creadas manualmente desde el
    // panel) deben bloquear todas las menciones aunque su texto contenga
    // @everyone o el identificador de un rol. El llamador puede imponer una
    // política más estricta; los avisos automáticos conservan sus roles
    // autorizados de siempre.
    const allowedMentions = options.allowedMentions || payload.allowedMentions || {
      parse: [],
      roles: allowedRoleIds,
      users: []
    };

    const webhook = await getWebhook(channel);
    
    if (webhook) {
      // Usar branding solo si está configurado, si no usar los valores del bot
      const webhookOptions = {
        ...payload,
        username: profile.displayName || branding.name || require('../config/defaultGuild').defaultDisplayName(channel.guild.id) || channel.client.user.username,
        avatarURL: profile.avatar || branding.avatar || defaultAvatar(channel.guild.id) || channel.client.user.displayAvatarURL(),
        allowedMentions
      };
      
      if (payload.embeds && payload.embeds.length > 0) {
        webhookOptions.embeds = payload.embeds;
      }
      if (payload.content) {
        webhookOptions.content = payload.content;
      }
      if (payload.components) {
        webhookOptions.components = payload.components;
        webhookOptions.withComponents = true;
      }
      if (payload.files) {
        webhookOptions.files = payload.files;
      }
      
      return webhook.send(webhookOptions);
    } else {
      // Fallback a mensaje normal con el bot (sin branding personalizado)
      return channel.send({
        ...payload,
        allowedMentions
      });
    }
  } catch (error) {
    monitorError('Webhook', 'Send Message', channel.guild.id, error, {
      channelId: channel.id
    });
    const fallbackMentions = options.allowedMentions || payload.allowedMentions || { parse: [], roles: [], users: [] };
    return channel.send({ ...payload, allowedMentions: fallbackMentions }).catch(fallbackError => {
      monitorError('Webhook', 'Fallback Send', channel.guild.id, fallbackError);
      if (options.throwOnFailure) throw fallbackError;
      return null;
    });
  }
}

function enqueueChannel(channelId, operation) {
  const previous = channelQueues.get(channelId) || Promise.resolve();
  const current = previous.catch(() => null).then(operation);
  const queued = current.finally(() => {
    if (channelQueues.get(channelId) === queued) channelQueues.delete(channelId);
  });
  channelQueues.set(channelId, queued);
  return queued;
}

async function sendBrandedMessage(channel, payload, options = {}) {
  // Red de seguridad: si algo se pasa de los límites de Discord —un registro
  // con 40 campos, una lista de canales larguísima— se recorta aquí en vez de
  // que Discord rechace el mensaje entero y el aviso no llegue a publicarse.
  return enqueueChannel(channel.id, () => sendBrandedMessageNow(channel, clampPayload(payload), options));
}

async function editBrandedMessage(channel, messageId, payload) {
  return enqueueChannel(channel.id, async () => {
    const webhook = await getWebhook(channel);
    const safePayload = {
      ...clampPayload(payload),
      allowedMentions: { parse: [], roles: [], users: [] }
    };
    // El mensaje puede haberse publicado por el camino de respaldo (sin
    // webhook) o el webhook puede haberse borrado y recreado desde entonces.
    // En esos casos `editMessage` lanza «Unknown Message» y el aviso de
    // directo se quedaba para siempre sin marcar como terminado.
    if (webhook) {
      try {
        return await webhook.editMessage(messageId, safePayload);
      } catch {
        // se intenta por el canal, más abajo
      }
    }
    const message = await channel.messages.fetch(messageId);
    return message.edit(safePayload);
  });
}

// Borra un mensaje publicado con el webhook (el bot no necesita «Gestionar
// mensajes» para eso) o, si salió por la cuenta del bot, por el canal.
async function deleteBrandedMessage(channel, messageId) {
  if (!channel || !messageId) return false;
  const webhook = await getWebhook(channel);
  if (webhook) {
    try {
      await webhook.deleteMessage(messageId);
      return true;
    } catch {
      // se intenta por el canal, más abajo
    }
  }
  const message = await channel.messages?.fetch(messageId).catch(() => null);
  if (!message) return false;
  return message.delete().then(() => true).catch(() => false);
}

// ¿Saldría este mensaje con el nombre y la foto del servidor? Sirve para
// volver a publicar con el webhook los paneles que se publicaron antes con la
// cuenta del bot.
async function brandingAvailable(channel, { interactive = false } = {}) {
  if (interactive && !brandInteractive()) return false;
  return Boolean(await getWebhook(channel));
}

// Un mensaje que no se borra solo: aviso breve que desaparece a los `ms`.
async function sendTemporaryBranded(channel, payload, ms) {
  const message = await sendBrandedMessage(channel, payload).catch(() => null);
  if (message?.id) setTimeout(() => deleteBrandedMessage(channel, message.id).catch(() => null), ms).unref?.();
  return message;
}

function clearWebhookCache(guildId = null) {
  if (guildId) {
    for (const [key, value] of webhookCache.entries()) {
      if (key.startsWith(guildId)) {
        webhookCache.delete(key);
      }
    }
  } else {
    webhookCache.clear();
  }
  console.log(`🗑️ Webhook cache cleared${guildId ? ` for guild ${guildId}` : ''}`);
}

module.exports = {
  sendBrandedMessage,
  editBrandedMessage,
  deleteBrandedMessage,
  sendTemporaryBranded,
  brandingAvailable,
  clearWebhookCache
};
