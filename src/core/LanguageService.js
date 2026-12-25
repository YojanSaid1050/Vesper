// src/core/LanguageService.js
//
// El idioma del bot en cada servidor.
//
// Vesper se escribe en español. Cuando un servidor elige inglés (en el panel
// o con /idioma), lo que el bot manda a Discord —respuestas a comandos,
// botones, ventanas, avisos de redes, bienvenidas, registros…— pasa por el
// diccionario justo antes de salir. Se engancha en un solo sitio, la conexión
// del bot con Discord, para no tener que tocar cada comando y para que lo que
// se añada mañana también salga traducido.
//
// Si una frase no está en el diccionario se manda en español, tal cual.

const path = require('path');
const { createTranslator } = require('../i18n/engine');

const LANGUAGES = Object.freeze(['es', 'en']);
const DEFAULT_LANGUAGE = 'es';
const translators = new Map();

function translatorFor(language) {
  if (language === DEFAULT_LANGUAGE || !LANGUAGES.includes(language)) return null;
  if (!translators.has(language)) {
    translators.set(language, createTranslator(require(path.join(__dirname, '..', 'i18n', `${language}.json`))));
  }
  return translators.get(language);
}

function normalizeLanguage(value) {
  return LANGUAGES.includes(value) ? value : DEFAULT_LANGUAGE;
}

/** Traduce un texto suelto al idioma indicado. En español lo deja igual. */
function translateText(text, language) {
  const translator = translatorFor(normalizeLanguage(language));
  return translator ? translator.translate(text) : text;
}

// Los canales del equipo: registros, registros de bots, transcripciones y
// cualquier canal propio que se haya dado a un aviso de registro. Lo que llega
// ahí es para los administradores y se queda en español aunque el servidor
// hable inglés con sus miembros.
function staffChannelIds(config = {}) {
  const ids = new Set([config.general?.logChannel, config.general?.botLogChannel, config.community?.tickets?.transcriptChannel]);
  for (const [kind, alert] of Object.entries(config.alerts || {})) {
    if (kind.startsWith('log_') && alert?.channelId) ids.add(alert.channelId);
  }
  ids.delete(null);
  ids.delete(undefined);
  return new Set([...ids].map(String));
}

/** Idioma de lo que se manda a un canal: el del servidor, salvo en los del equipo. */
async function channelLanguage(guildId, channelId) {
  if (!guildId) return DEFAULT_LANGUAGE;
  try {
    const { getGuildConfig } = require('../database/mongoManager');
    const config = await getGuildConfig(guildId);
    if (channelId && staffChannelIds(config).has(String(channelId))) return DEFAULT_LANGUAGE;
    return normalizeLanguage(config?.general?.language);
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

async function guildLanguage(guildId) {
  if (!guildId) return DEFAULT_LANGUAGE;
  try {
    const { getGuildConfig } = require('../database/mongoManager');
    const config = await getGuildConfig(guildId);
    return normalizeLanguage(config?.general?.language);
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

// ── Qué se traduce de un mensaje ─────────────────────────────────────────────
//
// Solo los campos que lee una persona. Nunca identificadores (custom_id),
// enlaces ni el nombre de un emoji. Discord pone límites de longitud; si la
// traducción se pasara, se queda la frase original para no romper el envío.

const LIMITS = Object.freeze({
  content: 4000,
  title: 256,
  description: 4096,
  label: 80,
  placeholder: 150,
  text: 2048,
  name: 256,
  value: 1024
});

function translateField(holder, key, translator, limit = LIMITS[key]) {
  const value = holder?.[key];
  if (typeof value !== 'string' || !value) return;
  const result = translator.translate(value);
  if (result !== value && (!limit || result.length <= limit)) holder[key] = result;
}

function translateEmbed(embed, translator) {
  if (!embed || typeof embed !== 'object') return;
  translateField(embed, 'title', translator);
  translateField(embed, 'description', translator);
  translateField(embed.author, 'name', translator);
  translateField(embed.footer, 'text', translator);
  for (const field of Array.isArray(embed.fields) ? embed.fields : []) {
    translateField(field, 'name', translator);
    translateField(field, 'value', translator);
  }
}

function translateComponents(components, translator) {
  for (const component of Array.isArray(components) ? components : []) {
    if (!component || typeof component !== 'object') continue;
    translateField(component, 'label', translator, component.type === 4 ? 45 : LIMITS.label);
    translateField(component, 'placeholder', translator, component.type === 4 ? 100 : LIMITS.placeholder);
    // Componentes nuevos (texto, contenedores): el texto va en «content».
    translateField(component, 'content', translator);
    translateField(component, 'description', translator, 100);
    for (const option of Array.isArray(component.options) ? component.options : []) {
      translateField(option, 'label', translator, 100);
      translateField(option, 'description', translator, 100);
    }
    if (component.accessory) translateComponents([component.accessory], translator);
    if (component.component) translateComponents([component.component], translator);
    translateComponents(component.components, translator);
  }
}

/** Traduce en el sitio el cuerpo de un mensaje, una respuesta o una ventana. */
function translatePayload(body, translator) {
  if (!body || typeof body !== 'object' || !translator) return body;
  // Respuesta a una interacción: { type, data: {...} }.
  const data = body.data && typeof body.data === 'object' && 'type' in body ? body.data : body;
  translateField(data, 'content', translator, 2000);
  translateField(data, 'title', translator, 45);
  for (const embed of Array.isArray(data.embeds) ? data.embeds : []) translateEmbed(embed, translator);
  translateComponents(data.components, translator);
  return body;
}

// ── El enganche ──────────────────────────────────────────────────────────────

const MESSAGE_ROUTE = /^\/channels\/(\d+)\/messages(?:\/\d+)?$/;
const INTERACTION_ROUTE = /^\/interactions\/(\d+)\/[^/]+\/callback$/;
const WEBHOOK_ROUTE = /^\/webhooks\/(\d+)\/([^/?]+)(?:\/messages\/[^/]+)?$/;
const CHANNEL_WEBHOOKS_ROUTE = /^\/channels\/(\d+)\/webhooks$/;
const GUILD_CHANNELS_ROUTE = /^\/guilds\/(\d+)\/channels$/;
const CHANNEL_ROUTE = /^\/channels\/(\d+)$/;
const MEMORY_MS = 16 * 60 * 1000;

function createMemory() {
  const entries = new Map();
  return {
    set(key, guildId) {
      if (!key || !guildId) return;
      entries.set(String(key), { guildId, at: Date.now() });
      if (entries.size > 5000) {
        const limit = Date.now() - MEMORY_MS;
        for (const [entryKey, entry] of entries) if (entry.at < limit) entries.delete(entryKey);
      }
    },
    get(key) {
      const entry = entries.get(String(key));
      return entry && Date.now() - entry.at < MEMORY_MS ? entry.guildId : null;
    }
  };
}

function installLanguage(client) {
  if (!client?.rest || client.rest.__vesperLanguage) return;
  // Las interacciones y los webhooks no llevan el servidor en la dirección:
  // se apunta de qué servidor vino cada una para saber en qué idioma contestar.
  const interactions = createMemory();
  const webhooks = new Map();
  const webhookChannels = new Map();

  client.prependListener('interactionCreate', interaction => {
    interactions.set(interaction.id, interaction.guildId);
    interactions.set(interaction.token, interaction.guildId);
  });

  function channelGuild(channelId) {
    return client.channels?.cache?.get(channelId)?.guildId || null;
  }

  // Canal de destino de un mensaje, cuando la dirección lo dice.
  function channelForRoute(route) {
    const match = MESSAGE_ROUTE.exec(route);
    if (match) return match[1];
    const hook = WEBHOOK_ROUTE.exec(route);
    if (hook) return webhookChannels.get(hook[1]) || null;
    return null;
  }

  function guildForRoute(route) {
    let match = MESSAGE_ROUTE.exec(route);
    if (match) return channelGuild(match[1]);
    match = INTERACTION_ROUTE.exec(route);
    if (match) return interactions.get(match[1]);
    match = WEBHOOK_ROUTE.exec(route);
    if (match) return interactions.get(match[2]) || webhooks.get(match[1]) || null;
    match = GUILD_CHANNELS_ROUTE.exec(route);
    if (match) return match[1];
    match = CHANNEL_ROUTE.exec(route);
    if (match) return channelGuild(match[1]);
    return null;
  }

  const original = client.rest.request.bind(client.rest);
  client.rest.request = async function request(options) {
    const route = String(options?.fullRoute || '');
    try {
      const writes = options?.body && ['POST', 'PATCH'].includes(options.method);
      if (writes) {
        const guildId = guildForRoute(route);
        const translator = guildId ? translatorFor(await channelLanguage(guildId, channelForRoute(route))) : null;
        if (translator) {
          if (GUILD_CHANNELS_ROUTE.test(route) || CHANNEL_ROUTE.test(route)) {
            // Nombre de las salas de voz temporales y de los canales que crea el bot.
            translateField(options.body, 'name', translator, 100);
          } else {
            translatePayload(options.body, translator);
          }
        }
      }
    } catch (error) {
      // Traducir nunca puede impedir que el mensaje salga.
      console.warn('⚠️ No se pudo traducir un mensaje:', error.message);
    }
    const result = await original(options);
    const webhookMatch = CHANNEL_WEBHOOKS_ROUTE.exec(route);
    if (webhookMatch) {
      const guildId = channelGuild(webhookMatch[1]);
      for (const hook of Array.isArray(result) ? result : [result]) {
        if (hook?.id && (hook.guild_id || guildId)) webhooks.set(String(hook.id), hook.guild_id || guildId);
        if (hook?.id) webhookChannels.set(String(hook.id), String(hook.channel_id || webhookMatch[1]));
      }
    }
    return result;
  };
  client.rest.__vesperLanguage = true;
}

// ── Comandos de barra ────────────────────────────────────────────────────────
//
// Discord enseña a cada persona los comandos en el idioma de su aplicación.
// Aquí se añade la versión en inglés de cada descripción y opción, y un nombre
// en inglés para los comandos que tienen nombre en español.

const ENGLISH_LOCALES = ['en-US', 'en-GB'];
const COMMAND_NAMES = Object.freeze({
  advertir: 'warn',
  aislar: 'timeout',
  caso: 'case',
  musica: 'music',
  salas: 'rooms',
  sanciones: 'sanctions',
  sugerir: 'suggest',
  idioma: 'language',
  'vesper-comunidad': 'vesper-community',
  'vesper-datos': 'vesper-data',
  'vesper-historial': 'vesper-history',
  'vesper-modulo': 'vesper-module',
  'vesper-musica-config': 'vesper-music-config',
  abrir: 'open',
  accion: 'action',
  activo: 'enabled',
  actual: 'now-playing',
  bloquear_invitaciones: 'block_invites',
  borrar: 'delete',
  bucle: 'loop',
  canal: 'channel',
  canales: 'channels',
  cantidad: 'amount',
  cerrar: 'close',
  cola: 'queue',
  continuar: 'resume',
  controlador: 'controller',
  detener: 'stop',
  diagnostico: 'diagnose',
  dominios: 'domains',
  duracion: 'duration',
  estado: 'status',
  exclusiones: 'exclusions',
  filtrar_enlaces: 'filter_links',
  inactividad: 'inactivity',
  interfaz: 'interface',
  menciones: 'mentions',
  minutos: 'minutes',
  modulo: 'module',
  modulos: 'modules',
  motivo: 'reason',
  nombre: 'name',
  nota: 'note',
  pausar: 'pause',
  permisos: 'permissions',
  plataforma: 'platform',
  por_usuario: 'per_user',
  reabrir: 'reopen',
  repeticiones: 'repeats',
  reproducir: 'play',
  resolver: 'resolve',
  revisar_sugerencia: 'review_suggestion',
  revocar: 'revoke',
  rol: 'role',
  saltar: 'skip',
  servidor: 'server',
  sugerencias: 'suggestions',
  texto: 'text',
  tipo: 'type',
  usuario: 'user',
  ver: 'view',
  volumen: 'volume',
  accion_ignorado: 'ignored_action',
  accion_staff: 'staff_action',
  asunto: 'subject',
  bienvenida: 'welcome',
  busqueda: 'query',
  categoria: 'category',
  cuenta: 'account',
  descripcion: 'description',
  despedida: 'goodbye',
  etiqueta: 'label',
  ignorar_canal: 'ignore_channel',
  limpiar: 'clear',
  max_abiertos: 'max_open',
  mensaje: 'message',
  nivel: 'level',
  publicar: 'post',
  rol_bots: 'bot_role',
  transcripciones: 'transcripts',
  umbral: 'threshold',
  idioma_bot: 'bot_language'
});

function localizeNode(node, translator) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.description === 'string') {
    const english = translator.translate(node.description);
    if (english !== node.description && english.length <= 100) {
      node.description_localizations = { ...Object.fromEntries(ENGLISH_LOCALES.map(locale => [locale, english])), ...(node.description_localizations || {}) };
    }
  }
  const englishName = COMMAND_NAMES[node.name];
  if (englishName && /^[-_\p{Ll}\p{N}]{1,32}$/u.test(englishName)) {
    node.name_localizations = { ...Object.fromEntries(ENGLISH_LOCALES.map(locale => [locale, englishName])), ...(node.name_localizations || {}) };
  }
  for (const choice of Array.isArray(node.choices) ? node.choices : []) {
    if (typeof choice.name !== 'string') continue;
    const english = translator.translate(choice.name);
    if (english !== choice.name && english.length <= 100) {
      choice.name_localizations = { ...Object.fromEntries(ENGLISH_LOCALES.map(locale => [locale, english])), ...(choice.name_localizations || {}) };
    }
  }
  for (const option of Array.isArray(node.options) ? node.options : []) localizeNode(option, translator);
}

/** Añade el inglés a un comando ya convertido a JSON (command.data.toJSON()). */
function localizeCommand(json) {
  const translator = translatorFor('en');
  if (!translator || !json) return json;
  const copy = JSON.parse(JSON.stringify(json));
  localizeNode(copy, translator);
  // Discord rechaza dos opciones hermanas con el mismo nombre en un idioma.
  dedupeNames(copy);
  return copy;
}

function dedupeNames(node) {
  const options = Array.isArray(node.options) ? node.options : [];
  for (const locale of ENGLISH_LOCALES) {
    const seen = new Set(options.map(option => option.name));
    for (const option of options) {
      const localized = option.name_localizations?.[locale];
      if (!localized) continue;
      if (seen.has(localized) && localized !== option.name) delete option.name_localizations[locale];
      else seen.add(localized);
    }
  }
  for (const option of options) {
    if (option.name_localizations && !Object.keys(option.name_localizations).length) delete option.name_localizations;
    dedupeNames(option);
  }
}

module.exports = {
  LANGUAGES,
  DEFAULT_LANGUAGE,
  normalizeLanguage,
  translateText,
  translatePayload,
  guildLanguage,
  channelLanguage,
  staffChannelIds,
  installLanguage,
  localizeCommand,
  translatorFor
};
