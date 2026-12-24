const { isMainGuild, isThemedMainGuild } = require('../config/guildPolicy');
const { resolveEmbedTemplate } = require('./EmbedTemplateService');
const { containerFromTemplate } = require('./EmbedLayouts');
const { assetUrl } = require('../utils/assets');

const TEXT = Object.freeze({
  neutral: {
    unexpectedError: 'Ocurrió un error al ejecutar esta acción. Inténtalo nuevamente.',
    notAuthorized: 'No tienes autorización para utilizar esta función.',
    welcomeTitle: 'Te damos la bienvenida',
    welcomeBody: member => `Hola ${member}. Esperamos que disfrutes tu estancia en **${member.guild.name}**.`,
    goodbyeTitle: 'Hasta pronto',
    goodbyeBody: member => `**${member.user.username}** ha salido del servidor.`
  },
  themed: {
    unexpectedError: 'Algo salió mal y no pude hacerlo. Inténtalo otra vez en un momento.',
    notAuthorized: 'Este rincón está reservado para el equipo de Ankerie Dimension.'
  }
});

function profileForGuild(guildId) {
  if (isMainGuild(guildId)) return 'main';
  if (isThemedMainGuild(guildId)) return 'themed_main';
  return 'neutral';
}

function text(guildId, key, ...args) {
  const profile = profileForGuild(guildId);
  if (profile === 'main') return null;
  const value = profile === 'themed_main' ? TEXT.themed[key] || TEXT.neutral[key] : TEXT.neutral[key];
  return typeof value === 'function' ? value(...args) : value;
}

function colorNumber(value, fallback) {
  const normalized = String(value || '').replace(/^#/, '');
  return /^[0-9A-Fa-f]{6}$/.test(normalized) ? Number.parseInt(normalized, 16) : fallback;
}

function profileMessage(template, member) {
  return String(template || '')
    .replaceAll('{user}', member.toString())
    .replaceAll('{username}', member.user.username)
    .replaceAll('{displayName}', member.displayName || member.user.username)
    .replaceAll('{server}', member.guild.name);
}

// La voz de AnkeBot: cercana, juguetona y con limones. La bienvenida y la
// despedida son las mismas del paquete Limones, para que el panel y Discord
// enseñen lo mismo.
const THEMED_DEFAULTS = Object.freeze({
  welcomeTitle: '🍋 ¡Qué bueno que llegaste! :3',
  welcomeMessage: 'Olaaa {user}, ya eres parte de **{server}**\nEspero que te sientas como en casa y que disfrutes mucho',
  welcomeFooter: 'Reclama tu limón',
  welcomeImage: 'ankebot-entrada.gif',
  goodbyeImage: 'ankebot-salida.gif',
  avatar: 'ankebot-avatar.png',
  goodbyeTitle: '🍋 Hasta pronto, {displayName}',
  goodbyeMessage: 'Adiós {username}, gracias por haber sido parte de **{server}**\n¡Te guardamos tu limón! :3',
  goodbyeFooter: 'Devuelve los limones',
  primaryColor: 0x8DDCF4,
  secondaryColor: 0xF8C8DC,
  displayName: 'AnkeBot',
  guildLabel: 'Ankerie Dimension'
});

// Los textos de nubes y estrellas que el bot guardaba de fábrica en el perfil
// de Ankerie Dimension. Guardados tal cual no son algo que escribiera la
// administración, así que se toman como «sin personalizar» y sale la voz
// actual de AnkeBot.
const OLD_THEMED_DEFAULTS = new Set([
  '☁️ ¡Una nueva estrella llegó!',
  'Hola {user}, bienvenido a **{server}**. Tu aventura entre nubes comienza aquí. ✨',
  '🌙 Hasta pronto',
  '**{username}** dejó {server}. Que las nubes acompañen su próximo viaje.'
]);
const ownText = value => (value && !OLD_THEMED_DEFAULTS.has(value) ? value : null);

// Construye el embed temático. El orden de prioridad es:
// 1) lo guardado en `embeds.<kind>` desde el editor del panel,
// 2) los campos antiguos de `profile` (compatibilidad con configuraciones ya
//    existentes, para no perder lo que el administrador ya había escrito),
// 3) el texto original del bot.
function themedPayload(member, kind, config = {}) {
  const profile = config?.profile || {};
  const welcome = kind === 'welcome';
  const legacyTitle = ownText(welcome ? profile.welcomeTitle : profile.goodbyeTitle);
  const legacyMessage = ownText(welcome ? profile.welcomeMessage : profile.goodbyeMessage);
  const legacyColor = welcome ? profile.primaryColor : profile.secondaryColor;
  const displayName = profile.displayName || THEMED_DEFAULTS.displayName;

  const template = resolveEmbedTemplate(config, kind, member, {
    title: profileMessage(legacyTitle || (welcome ? THEMED_DEFAULTS.welcomeTitle : THEMED_DEFAULTS.goodbyeTitle), member),
    message: profileMessage(legacyMessage || (welcome ? THEMED_DEFAULTS.welcomeMessage : THEMED_DEFAULTS.goodbyeMessage), member),
    // El pie lleva el guiño de AnkeBot y su firma.
    footer: `${welcome ? THEMED_DEFAULTS.welcomeFooter : THEMED_DEFAULTS.goodbyeFooter} · ${displayName}`,
    color: colorNumber(legacyColor, welcome ? THEMED_DEFAULTS.primaryColor : THEMED_DEFAULTS.secondaryColor),
    // Los GIF de AnkeBot vienen dentro del bot (src/web/public/img), así no
    // dependen de un enlace de Discord que caduca.
    image: assetUrl(welcome ? THEMED_DEFAULTS.welcomeImage : THEMED_DEFAULTS.goodbyeImage),
    thumbnail: true,
    layout: 'classic'
  });

  // Aquí el embed clásico es lo de fábrica, pero el administrador puede pedir
  // el contenedor V2 desde el panel y queda igual que el de Embers Void.
  if (template.layout === 'components_v2') return containerFromTemplate(template);

  const embed = {
    title: template.title,
    description: template.message,
    color: template.color,
    timestamp: new Date().toISOString()
  };
  if (template.thumbnail) embed.thumbnail = { url: member.user.displayAvatarURL() };
  if (template.image) embed.image = { url: template.image };
  if (template.footer) embed.footer = { text: template.footer };
  return { embeds: [embed] };
}

// Se sigue aceptando un `profile` suelto como segundo argumento por
// compatibilidad con las llamadas antiguas.
function normalizeThemedConfig(configOrProfile) {
  if (!configOrProfile || typeof configOrProfile !== 'object') return {};
  return configOrProfile.profile || configOrProfile.embeds
    ? configOrProfile
    : { profile: configOrProfile };
}

function themedWelcomePayload(member, configOrProfile = {}) {
  return themedPayload(member, 'welcome', normalizeThemedConfig(configOrProfile));
}

function themedGoodbyePayload(member, configOrProfile = {}) {
  return themedPayload(member, 'goodbye', normalizeThemedConfig(configOrProfile));
}

function neutralWelcomePayload(member) {
  return {
    embeds: [{
      title: TEXT.neutral.welcomeTitle,
      description: TEXT.neutral.welcomeBody(member),
      color: 0x5865F2,
      thumbnail: { url: member.user.displayAvatarURL() },
      timestamp: new Date().toISOString()
    }]
  };
}

function neutralGoodbyePayload(member) {
  return {
    embeds: [{
      title: TEXT.neutral.goodbyeTitle,
      description: TEXT.neutral.goodbyeBody(member),
      color: 0x747F8D,
      thumbnail: { url: member.user.displayAvatarURL() },
      timestamp: new Date().toISOString()
    }]
  };
}

module.exports = {
  profileForGuild,
  text,
  colorNumber,
  profileMessage,
  neutralWelcomePayload,
  neutralGoodbyePayload,
  themedWelcomePayload,
  themedGoodbyePayload,
  themedPayload,
  THEMED_DEFAULTS
};
