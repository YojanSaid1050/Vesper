const path = require('path');
const express = require('express');
const { ChannelType, MessageFlags, PermissionFlagsBits, Routes } = require('discord.js');
const PathPanel = require('../core/PathPanel');
const AnkeriePanels = require('../core/AnkeriePanels');
const { version: packageVersion } = require('../../package.json');
const ModerationCase = require('../database/models/ModerationCase');
const Suggestion = require('../database/models/Suggestion');
const WebAuditLog = require('../database/models/WebAuditLog');
const { getGuildConfig, updateGuildSection, setGuildPlan, updateCommunitySection, addGuildListItem, removeGuildListItem } = require('../database/mongoManager');
const { setupChecks } = require('../core/SetupService');
const { isModuleEnabledConfig, isTechnicalGuild, guildTier, isAnyMainGuild, isMainGuild, guildPlan, lockedFeatures, featureAvailable, identitySources, PREMIUM_FEATURES, MAIN_ONLY_FEATURES } = require('../config/guildPolicy');
const {
  createCase,
  getCase,
  transitionCase,
  addCaseNote,
  caseIdentifier
} = require('../core/ModerationService');
const {
  dashboardEnabled,
  sessionConfigured,
  baseUrl,
  hashToken,
  securityHeaders,
  createRateLimiter
} = require('./security');
const {
  beginOAuth,
  completeOAuth,
  unlinkProvider,
  logout,
  requireSession,
  requireCsrf
} = require('./WebSessionService');
const {
  redirectUris,
  inviteUrl,
  discordConfigured,
  googleConfigured,
  discordAuthorizationUrl,
  exchangeDiscordCode,
  googleAuthorizationUrl,
  exchangeGoogleCode
} = require('./OAuthService');
const { isGlobalOwner, guildAccess, accessibleGuilds, invitableGuilds } = require('./WebPermissionService');
const { sanitizeGuildPatch } = require('./configSanitizer');
const { webAdminMode } = require('../core/CommandVisibilityService');
const { normalizeUsername } = require('../platforms/tiktok/utils');
const { verifyStreamer } = require('../platforms/twitch/utils');
const { verifyChannel } = require('../platforms/youtube/utils');
const { publishSelfRolePanel, publishTicketPanel, reviewSuggestion } = require('../core/CommunityService');
const { catalogForPanel } = require('../core/EmbedCatalog');
const { alertOverview } = require('../core/AlertRouter');
const { themesForPanel, themeAllowed, applyTheme, clearTheme, activeThemeId } = require('../core/MessageThemes');
const { KINDS } = require('../core/EmbedCatalog');
const { buildCustomEmbedPayload, draftFromMessage } = require('../core/CustomEmbedService');
const { selfAssignableRoleIssue } = require('../core/RoleSafetyService');
const { sendBrandedMessage, editBrandedMessage, deleteBrandedMessage } = require('../utils/webhookSender');

const publicDir = path.join(__dirname, 'public');
const i18nDir = path.join(__dirname, '..', 'i18n');
const authLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, max: 20 });
const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 120 });
const customPublishLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 10 });

function identity(session) {
  return {
    discord: session.discord ? {
      id: session.discord.id,
      username: session.discord.username,
      globalName: session.discord.globalName,
      avatar: session.discord.avatar
    } : null,
    google: session.google ? {
      email: session.google.email,
      name: session.google.name,
      picture: session.google.picture,
      verified: session.google.verified
    } : null,
    globalOwner: isGlobalOwner(session)
  };
}

function publicCase(record, { includeInternal = true } = {}) {
  const result = {
    id: caseIdentifier(record),
    userId: record.userId,
    action: record.action,
    reason: record.reason,
    expiresAt: record.expiresAt || null,
    status: record.status || (record.active ? 'active' : 'resolved'),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    resolvedAt: record.resolvedAt || null
  };
  if (includeInternal) {
    result.moderatorId = record.moderatorId;
    result.evidence = record.evidence || null;
    result.notes = (record.notes || []).map(note => ({
      moderatorId: note.moderatorId,
      text: note.text,
      createdAt: note.createdAt
    }));
    result.resolvedBy = record.resolvedBy || null;
  }
  return result;
}

function publicSuggestion(record) {
  return {
    messageId: record.messageId,
    userId: record.userId,
    text: record.text,
    status: record.status || 'open',
    reviewNote: record.reviewNote || null,
    reviewedBy: record.reviewedBy || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

// Lo que un miembro sin permisos necesita saber para usar el bot: qué
// funciones están encendidas y dónde. Nunca incluye la configuración privada,
// y solo nombra canales que esa persona ya puede ver en Discord.
function memberViewFor(config, access, guildId) {
  const member = access.member;
  const visible = channelId => {
    const channel = channelId && access.guild.channels.cache.get(String(channelId));
    if (!channel) return null;
    if (member && !channel.permissionsFor?.(member)?.has(PermissionFlagsBits.ViewChannel)) return null;
    return { id: channel.id, name: channel.name };
  };
  const on = key => isModuleEnabledConfig(config, key, guildId);
  const community = config.community || {};
  return {
    music: on('music') ? { requestChannel: visible(config.music?.requestChannel), voiceChannel: visible(config.music?.preferredVoiceChannel) } : null,
    tickets: on('tickets') ? { panelChannel: visible(community.tickets?.panelChannel) } : null,
    suggestions: on('suggestions') ? { channel: visible(community.suggestions?.channel) } : null,
    selfroles: on('selfroles') ? { panelChannel: visible(community.selfRoles?.panelChannel) } : null,
    starboard: on('starboard') ? { channel: visible(community.starboard?.channel), emoji: community.starboard?.emoji || '⭐', threshold: community.starboard?.threshold || 3 } : null,
    tempvoice: on('tempvoice') && config.tempVoice?.generatorChannel ? { generator: visible(config.tempVoice.generatorChannel) } : null
  };
}

function serializedConfig(config) {
  return {
    general: config.general || {},
    tiktok: { ...(config.tiktok || {}), users: config.tiktok?.users || [] },
    twitch: { ...(config.twitch || {}), users: config.twitch?.users || [] },
    youtube: { ...(config.youtube || {}), users: config.youtube?.users || [] },
    branding: config.branding || {},
    profile: config.profile || {},
    embeds: config.embeds && typeof config.embeds === 'object' ? config.embeds : {},
    alerts: config.alerts && typeof config.alerts === 'object' ? config.alerts : {},
    plan: config.plan === 'premium' ? 'premium' : 'free',
    features: config.features || {},
    permissions: config.permissions || {},
    moderation: config.moderation || {},
    music: config.music || {},
    tempVoice: config.tempVoice || {},
    deals: config.deals || {},
    community: config.community || {}
  };
}

// Miembro ficticio cuyo texto son las propias variables del editor. Permite
// leer el mensaje por defecto directamente del código que lo envía, sin
// duplicar las cadenas en el panel: lo que se muestra como marcador de
// posición es exactamente lo que el bot publicaría.
function templateMember(guildName) {
  return {
    id: '{userId}',
    displayName: '{displayName}',
    user: { username: '{username}', displayAvatarURL: () => '' },
    guild: { name: guildName || '{server}', memberCount: '{memberCount}' },
    toString() { return '{user}'; }
  };
}

// Valores originales de cada servidor, para mostrarlos como marcador de
// posición en el editor y permitir «restablecer» sin inventar textos.
// Con qué forma nacen la bienvenida y la despedida en este servidor. El resto
// de mensajes son embeds clásicos de fábrica en todas partes.
function welcomeLayoutsFor(guildId) {
  const layout = guildTier(guildId) === 'primary_main' ? 'components_v2' : 'classic';
  return { welcome: layout, goodbye: layout };
}

function embedDefaultsFor(guildId, guildName) {
  const tier = guildTier(guildId);
  const sample = templateMember(guildName);

  if (tier === 'primary_main') {
    const memberAdd = require('../events/guild/memberAdd');
    const memberRemove = require('../events/guild/memberRemove');
    return {
      layout: 'components_v2',
      note: 'Este servidor nace con su diseño original en bloque moderno. Puedes cambiar el texto, el color del borde y la imagen, y también pasarlo al embed clásico si lo prefieres.',
      supportsFooter: true,
      supportsThumbnail: true,
      welcome: {
        title: memberAdd.WELCOME_DEFAULT_TITLE,
        message: memberAdd.welcomeDefaultMessage(sample),
        color: `#${memberAdd.WELCOME_DEFAULT_COLOR.toString(16).padStart(6, '0').toUpperCase()}`,
        image: memberAdd.WELCOME_DEFAULT_IMAGE
      },
      goodbye: {
        title: memberRemove.GOODBYE_DEFAULT_TITLE,
        message: memberRemove.goodbyeDefaultMessage(sample),
        color: `#${memberRemove.GOODBYE_DEFAULT_COLOR.toString(16).padStart(6, '0').toUpperCase()}`,
        image: memberRemove.GOODBYE_DEFAULT_IMAGE
      }
    };
  }

  const { THEMED_DEFAULTS } = require('../core/PersonalityService');
  const themed = tier === 'themed_main';
  return {
    layout: 'classic',
    note: themed
      ? 'Cambia el título, el texto, el color, la imagen y el pie. Lo verás justo debajo.'
      : 'Un saludo sencillo. Cambia lo que quieras y míralo aquí mismo.',
    supportsFooter: true,
    supportsThumbnail: true,
    welcome: {
      title: themed ? THEMED_DEFAULTS.welcomeTitle : 'Te damos la bienvenida',
      message: themed ? THEMED_DEFAULTS.welcomeMessage : 'Hola {user}. Esperamos que disfrutes tu estancia en **{server}**.',
      color: themed ? '#8DDCF4' : '#5865F2',
      image: null
    },
    goodbye: {
      title: themed ? THEMED_DEFAULTS.goodbyeTitle : 'Hasta pronto',
      message: themed ? THEMED_DEFAULTS.goodbyeMessage : '**{username}** ha salido del servidor.',
      color: themed ? '#F8C8DC' : '#747F8D',
      image: null
    }
  };
}

// Identidad con la que el bot publica en un servidor concreto. Replica la
// misma prioridad que utils/webhookSender: perfil → branding → cuenta real del
// bot. El panel la muestra como vista previa para que se vea el resultado sin
// tener que provocar un mensaje de prueba.
function effectiveIdentity(config, client, guild) {
  const profile = config.profile || {};
  const { profile: profileIdentity, branding } = identitySources(config, guild?.id);
  const botUser = client?.user;
  const botAvatar = botUser?.displayAvatarURL?.({ extension: 'png', size: 128 }) || null;

  return {
    // Cuenta real del bot: global, igual en todos los servidores.
    account: {
      username: botUser?.username || 'Vesper',
      avatar: botAvatar
    },
    // Apodo del bot en este servidor (lo aplica Vesper desde profile.displayName).
    nickname: guild?.members?.me?.nickname || null,
    // Color del servidor: tiñe el panel también para quien no administra.
    accent: /^#[0-9a-f]{6}$/i.test(String(profile.primaryColor || '')) ? profile.primaryColor : null,
    // Lo que aparece como autor de los mensajes con webhook.
    webhook: {
      name: profileIdentity.displayName || branding.name || botUser?.username || 'Vesper',
      avatar: profileIdentity.avatar || branding.avatar || botAvatar,
      source: {
        name: profileIdentity.displayName ? 'profile' : branding.name ? 'branding' : 'account',
        avatar: profileIdentity.avatar ? 'profile' : branding.avatar ? 'branding' : 'account'
      }
    },
    guildIcon: guild?.iconURL?.({ extension: 'png', size: 128 }) || null
  };
}

function actorId(session) {
  return session.discord?.id || null;
}

async function resolveSocialAccount(platform, input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 200) throw Object.assign(new Error('La cuenta indicada no es válida.'), { statusCode: 400 });
  if (platform === 'tiktok') {
    const username = normalizeUsername(raw);
    if (!/^[A-Za-z0-9._]{2,32}$/.test(username)) throw Object.assign(new Error('El usuario de TikTok no es válido.'), { statusCode: 400 });
    const { verifyUserExists } = require('../platforms/tiktok/checks');
    const exists = await Promise.race([
      verifyUserExists(username),
      new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('TikTok tardó demasiado en responder.'), { statusCode: 504 })), 45_000))
    ]);
    if (exists !== true) throw Object.assign(new Error(`No encontré @${username} en TikTok.`), { statusCode: 404 });
    return { id: username, label: `@${username}` };
  }
  if (platform === 'twitch') {
    const streamer = await verifyStreamer(raw.toLowerCase());
    if (!streamer.exists) throw Object.assign(new Error(`No encontré ${raw} en Twitch.`), { statusCode: 404 });
    return { id: streamer.login, label: streamer.name || streamer.login };
  }
  if (platform === 'youtube') {
    const channel = await verifyChannel(raw);
    if (!channel.exists) throw Object.assign(new Error(`No encontré ${raw} en YouTube.`), { statusCode: 404 });
    return { id: channel.id, label: channel.name || channel.id };
  }
  throw Object.assign(new Error('Plataforma no compatible.'), { statusCode: 400 });
}

function actorCanTarget(access, target) {
  if (!access?.member || !target) return false;
  if (target.id === access.guild.ownerId) return false;
  if (access.member.id === access.guild.ownerId) return true;
  return target.roles.highest.comparePositionTo(access.member.roles.highest) < 0;
}

// Los archivos del panel se guardan una hora en el navegador. Para que tras un
// despliegue nadie se quede con el app.js viejo, cada enlace lleva en ?v= una
// huella de su contenido, calculada al arrancar.
let cachedPanelHtml = null;
function panelHtml() {
  if (cachedPanelHtml) return cachedPanelHtml;
  const crypto = require('crypto');
  const fs = require('fs');
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  cachedPanelHtml = html.replace(/(\/panel\/assets\/)([\w./-]+?)\?v=[\w.-]+/g, (match, prefix, file) => {
    const base = file.startsWith('i18n/') ? path.join(i18nDir, file.slice(5)) : path.join(publicDir, file);
    if (!base.startsWith(publicDir) && !base.startsWith(i18nDir)) return match;
    try {
      const hash = crypto.createHash('sha1').update(fs.readFileSync(base)).digest('hex').slice(0, 10);
      return `${prefix}${file}?v=${hash}`;
    } catch {
      return match;
    }
  });
  return cachedPanelHtml;
}

// ¿Lo escribió Vesper? Con su propia cuenta o con un webhook que creó él (los
// mensajes de webhook llevan el id de la aplicación que los publicó).
function postedByVesper(message, client) {
  const botId = client?.user?.id;
  if (!botId || !message) return false;
  if (message.author?.id === botId) return true;
  return Boolean(message.webhookId && message.applicationId === botId);
}

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

// Comprobaciones comunes para enviar o editar una publicación del compositor:
// canal válido, permisos del bot, mención permitida, autorroles seguros,
// canales enlazados del mismo servidor y tickets activos.
async function checkCustomPost(context, built) {
  const guild = context.access.guild;
  const channel = guild.channels.cache.get(built.channelId)
    || await guild.channels.fetch(built.channelId).catch(() => null);
  if (!channel || channel.guild?.id !== guild.id || !channel.isTextBased() || channel.isThread?.()) {
    throw httpError(400, 'El canal seleccionado no pertenece a este servidor o no admite mensajes.');
  }

  const permissions = channel.permissionsFor(guild.members.me);
  if (!permissions?.has([
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks
  ])) {
    throw httpError(409, `El bot necesita Ver canal, Enviar mensajes e Insertar enlaces en #${channel.name}.`);
  }

  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (built.targets.mentionRoleId) {
    const mentionRole = guild.roles.cache.get(built.targets.mentionRoleId)
      || await guild.roles.fetch(built.targets.mentionRoleId).catch(() => null);
    if (!mentionRole || mentionRole.id === guild.id || mentionRole.managed) {
      throw httpError(400, 'El rol seleccionado para mencionar no existe o no se puede mencionar.');
    }
    if (!mentionRole.mentionable && !botMember?.permissions.has(PermissionFlagsBits.MentionEveryone)) {
      throw httpError(409, `El rol ${mentionRole.name} no es mencionable y al bot le falta Mencionar @everyone, @here y todos los roles.`);
    }
  }

  if (built.targets.assignableRoleIds.length) {
    if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw httpError(409, 'El bot necesita el permiso Gestionar roles para publicar controles de autorroles.');
    }
    for (const roleId of built.targets.assignableRoleIds) {
      const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
      const issue = selfAssignableRoleIssue(role, guild, botMember);
      if (issue) throw httpError(409, `El rol ${role?.name || roleId} no puede ser un autorrol. ${issue}`);
    }
  }

  for (const channelId of built.targets.channelIds) {
    const target = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!target || target.guild?.id !== guild.id) throw httpError(400, 'Uno de los canales enlazados no pertenece a este servidor.');
  }
  if (built.targets.usesTicket && context.config.features?.tickets !== true) {
    throw httpError(409, 'Activa y configura el módulo de tickets antes de publicar un botón para abrir tickets.');
  }
  return channel;
}

async function recordAudit(req, guildId, action, target = null, metadata = {}) {
  const configuredDays = Number(process.env.WEB_AUDIT_DAYS || 180);
  const days = Number.isFinite(configuredDays) ? Math.min(365, Math.max(7, configuredDays)) : 180;
  await WebAuditLog.create({
    guildId,
    actorDiscordId: req.webSession.discord?.id || null,
    actorGoogleEmail: req.webSession.google?.email || null,
    action,
    target,
    metadata,
    ipHash: hashToken(req.ip || req.socket?.remoteAddress || 'unknown'),
    expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  });
}

function oauthErrorRedirect(provider, error) {
  const message = encodeURIComponent(String(error.message || 'No se pudo iniciar sesión').slice(0, 180));
  let root = '/panel';
  try { root = `${baseUrl()}/panel`; } catch {}
  return `${root}?auth_error=${encodeURIComponent(provider)}&message=${message}`;
}

function requireDashboard(req, res, next) {
  if (!dashboardEnabled()) return res.status(503).json({ error: 'El panel web está desactivado.' });
  if (!sessionConfigured()) return res.status(503).json({ error: 'El panel web todavía no tiene una clave de sesión válida.' });
  return next();
}

function getClientOr503(getClient, res) {
  const client = getClient();
  if (!client?.isReady?.()) {
    res.status(503).json({ error: 'Vesper todavía no está conectado a Discord.' });
    return null;
  }
  return client;
}

async function accessFor(req, res, getClient) {
  const client = getClientOr503(getClient, res);
  if (!client) return null;
  const config = await getGuildConfig(req.params.guildId);
  const access = await guildAccess(client, req.params.guildId, req.webSession, config);
  if (!access) {
    res.status(404).json({ error: 'Servidor no disponible.' });
    return null;
  }
  return { client, config, access };
}

function mountWebDashboard(app, { getClient, runtimeHealth }) {
  const proxyValue = String(process.env.WEB_TRUST_PROXY ?? '1').trim().toLowerCase();
  const trustProxy = proxyValue === 'false' || proxyValue === '0' ? false : proxyValue === 'true' ? 1 : Number(proxyValue);
  app.set('trust proxy', Number.isNaN(trustProxy) ? 1 : trustProxy);
  app.use(securityHeaders);
  // El traductor y los diccionarios viven junto al bot, que también los usa.
  app.use('/panel/assets/i18n', express.static(i18nDir, { maxAge: '1h', index: false, dotfiles: 'deny' }));
  app.use('/panel/assets', express.static(publicDir, { maxAge: '1h', index: false, dotfiles: 'deny' }));
  app.get('/panel', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(panelHtml());
  });

  app.get('/api/web/public', (req, res) => res.json({
    enabled: dashboardEnabled(),
    ready: dashboardEnabled() && sessionConfigured(),
    discordEnabled: dashboardEnabled() && sessionConfigured() && discordConfigured(),
    googleEnabled: dashboardEnabled() && sessionConfigured() && googleConfigured(),
    webAdminMode: webAdminMode(),
    // Las direcciones que hay que dar de alta en Discord y en Google. Se
    // publican aquí para que la pantalla de acceso pueda enseñarlas cuando el
    // proveedor las rechace: es literalmente lo único que hace falta saber
    // para arreglar un «redirect_uri_mismatch».
    redirectUris: redirectUris(),
    version: packageVersion
  }));

  app.get('/auth/discord', authLimiter, requireDashboard, async (req, res, next) => {
    try {
      if (!discordConfigured()) return res.status(503).send('OAuth de Discord no está configurado.');
      const state = await beginOAuth(req, res, 'discord');
      return res.redirect(discordAuthorizationUrl(state));
    } catch (error) { return next(error); }
  });

  app.get('/auth/discord/callback', authLimiter, requireDashboard, async (req, res) => {
    try {
      if (!req.query.code || !req.query.state) throw Object.assign(new Error('Discord no devolvió un código válido.'), { statusCode: 400 });
      const user = await exchangeDiscordCode(String(req.query.code));
      await completeOAuth(req, res, 'discord', String(req.query.state), user);
      return res.redirect('/panel');
    } catch (error) { return res.redirect(oauthErrorRedirect('discord', error)); }
  });

  app.get('/auth/google', authLimiter, requireDashboard, async (req, res, next) => {
    try {
      if (!googleConfigured()) return res.status(503).send('OAuth de Google no está configurado.');
      const state = await beginOAuth(req, res, 'google');
      return res.redirect(googleAuthorizationUrl(state));
    } catch (error) { return next(error); }
  });

  app.get('/auth/google/callback', authLimiter, requireDashboard, async (req, res) => {
    try {
      if (!req.query.code || !req.query.state) throw Object.assign(new Error('Google no devolvió un código válido.'), { statusCode: 400 });
      const user = await exchangeGoogleCode(String(req.query.code));
      await completeOAuth(req, res, 'google', String(req.query.state), user);
      return res.redirect('/panel');
    } catch (error) { return res.redirect(oauthErrorRedirect('google', error)); }
  });

  const api = express.Router();
  api.use(apiLimiter, requireDashboard, express.json({ limit: '32kb', strict: true }));
  api.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.get('/session', requireSession, (req, res) => res.json({
    user: identity(req.webSession),
    csrfToken: req.webSession.csrfToken,
    expiresAt: req.webSession.expiresAt
  }));
  api.post('/logout', requireSession, requireCsrf, async (req, res, next) => {
    try {
      await logout(req, res);
      return res.status(204).end();
    } catch (error) { return next(error); }
  });
  api.post('/unlink', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const session = await unlinkProvider(req.webSession, String(req.body.provider || ''));
      return res.json({ user: identity(session), csrfToken: session.csrfToken, expiresAt: session.expiresAt });
    } catch (error) { return next(error); }
  });

  api.get('/status', requireSession, (req, res) => res.json(runtimeHealth()));
  api.get('/guilds', requireSession, async (req, res, next) => {
    try {
      const client = getClientOr503(getClient, res);
      if (!client) return;
      const guilds = await accessibleGuilds(client, req.webSession, getGuildConfig);
      return res.json({
        guilds,
        // Servidores donde mandas pero Vesper aún no está: se ofrecen con un
        // botón para añadirlo, en vez de dejarte buscándolo en Discord.
        invitable: invitableGuilds(client, req.webSession, guilds),
        inviteUrl: inviteUrl()
      });
    } catch (error) { return next(error); }
  });

  api.get('/guilds/:guildId', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      const { config, access, client } = context;
      let cases = [];
      let suggestions = [];
      if (access.moderate) {
        cases = await ModerationCase.find({ guildId: req.params.guildId }).sort({ createdAt: -1 }).limit(25).lean();
      } else if (access.viewOwnCases) {
        cases = await ModerationCase.find({ guildId: req.params.guildId, userId: req.webSession.discord.id }).sort({ createdAt: -1 }).limit(25).lean();
      }
      if (access.configure) {
        suggestions = await Suggestion.find({ guildId: req.params.guildId }).sort({ createdAt: -1 }).limit(25).lean();
      }
      const availableChannels = access.configure ? [...access.guild.channels.cache.values()] : [];
      const channels = availableChannels
        .filter(channel => channel.isTextBased() && !channel.isThread?.())
        .map(channel => {
          const permissions = channel.permissionsFor(access.guild.members.me);
          return {
            id: channel.id,
            name: channel.name,
            parent: channel.parent?.name || null,
            sendable: Boolean(permissions?.has([
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks
            ]))
          };
        })
        .sort((a, b) => (a.parent || '').localeCompare(b.parent || '', 'es') || a.name.localeCompare(b.name, 'es'));
      const voiceChannels = availableChannels
        .filter(channel => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type))
        .map(channel => ({ id: channel.id, name: channel.name, parent: channel.parent?.name || null, stage: channel.type === ChannelType.GuildStageVoice }))
        .sort((a, b) => (a.parent || '').localeCompare(b.parent || '', 'es') || a.name.localeCompare(b.name, 'es'));
      const categories = availableChannels
        .filter(channel => channel.type === ChannelType.GuildCategory)
        .map(channel => ({ id: channel.id, name: channel.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));
      const roles = access.configure ? [...access.guild.roles.cache.values()]
        .filter(role => role.id !== access.guild.id && !role.managed)
        .map(role => ({
          id: role.id,
          name: role.name,
          color: role.hexColor,
          assignable: !selfAssignableRoleIssue(role, access.guild, access.guild.members.me)
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')) : [];
      return res.json({
        guild: {
          id: access.guild.id,
          name: access.guild.name,
          icon: access.guild.iconURL({ extension: 'png', size: 128 }),
          memberCount: access.guild.memberCount,
          maximumBitrate: access.guild.maximumBitrate || 96000,
          tier: guildTier(access.guild.id)
        },
        permissions: {
          configure: access.configure,
          moderate: access.moderate,
          social: access.social,
          music: access.music,
          viewOwnCases: access.viewOwnCases
        },
        health: runtimeHealth(),
        setup: setupChecks(config),
        modules: { moderation: isModuleEnabledConfig(config, 'moderation') },
        memberView: memberViewFor(config, access, req.params.guildId),
        embedDefaults: access.configure ? embedDefaultsFor(req.params.guildId, access.guild.name) : null,
        messageCatalog: access.configure
          ? catalogForPanel(welcomeLayoutsFor(req.params.guildId), { config, guildId: req.params.guildId })
          : null,
        plan: {
          id: guildPlan(req.params.guildId, config),
          locked: lockedFeatures(req.params.guildId, config),
          premiumFeatures: [...PREMIUM_FEATURES],
          mainOnlyFeatures: [...MAIN_ONLY_FEATURES]
        },
        alerts: access.configure ? alertOverview(config) : null,
        messageThemes: access.configure ? themesForPanel(guildTier(req.params.guildId)) : null,
        activeMessageTheme: access.configure ? activeThemeId(config, guildTier(req.params.guildId)) : null,
        // El nombre con el que nacen las salas aquí (en Ankerie, «Equipo de…»).
        roomNameTemplate: access.configure ? require('../core/TempVoiceService').roomTemplate(config.tempVoice, req.params.guildId) : null,
        identity: effectiveIdentity(config, client, access.guild),
        config: access.configure ? serializedConfig(config) : null,
        channels,
        voiceChannels,
        categories,
        roles,
        assignableRoles: roles.filter(role => role.assignable),
        cases: cases.map(record => publicCase(record, { includeInternal: access.moderate })),
        suggestions: suggestions.map(publicSuggestion),
        bot: { username: client.user.username, avatar: client.user.displayAvatarURL({ extension: 'png', size: 128 }) }
      });
    } catch (error) { return next(error); }
  });

  // Conceder o quitar el plan premium. Solo el propietario global: es una
  // decisión sobre recursos de la máquina, no sobre un servidor.
  api.post('/guilds/:guildId/plan', requireSession, requireCsrf, async (req, res, next) => {
    try {
      if (!isGlobalOwner(req.webSession)) {
        return res.status(403).json({ error: 'Solo el propietario del bot puede cambiar el plan de un servidor.' });
      }
      const plan = String(req.body?.plan ?? '');
      if (!['free', 'premium'].includes(plan)) return res.status(400).json({ error: 'El plan debe ser «free» o «premium».' });

      if (isAnyMainGuild(req.params.guildId)) {
        return res.status(409).json({ error: 'Los servidores principales ya lo tienen todo: su plan no se cambia desde aquí.' });
      }

      await setGuildPlan(req.params.guildId, plan);
      await recordAudit(req, req.params.guildId, 'plan.update', null, { plan });
      const config = await getGuildConfig(req.params.guildId);
      return res.json({ ok: true, plan: guildPlan(req.params.guildId, config), config: serializedConfig(config) });
    } catch (error) { return next(error); }
  });

  // Aplicar (o quitar) un paquete de mensajes completo. Se hace aquí y no en
  // el navegador para no mandar los 38 mensajes por la red en cada clic.
  api.post('/guilds/:guildId/message-theme', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para cambiar los mensajes.' });

      if (!featureAvailable('embeds', req.params.guildId, await getGuildConfig(req.params.guildId))) {
        return res.status(403).json({ error: 'Editar los mensajes es parte del plan premium.' });
      }

      const themeId = String(req.body?.theme ?? '');
      if (themeId !== 'ninguno' && !themeAllowed(themeId, guildTier(req.params.guildId))) {
        return res.status(403).json({ error: 'Ese paquete no está disponible en este servidor.' });
      }
      const embeds = themeId === 'ninguno' ? clearTheme(KINDS) : applyTheme(themeId);
      if (!embeds) return res.status(400).json({ error: 'Ese paquete de mensajes no existe.' });

      const flattened = {};
      for (const [kind, fields] of Object.entries(embeds)) {
        for (const [field, value] of Object.entries(fields)) flattened[`${kind}.${field}`] = value;
      }
      await updateGuildSection(req.params.guildId, 'embeds', flattened);
      // Se recuerda el paquete para los mensajes que se añadan más adelante.
      await updateGuildSection(req.params.guildId, 'profile', { messageTheme: themeId });
      await recordAudit(req, req.params.guildId, 'config.messageTheme', null, { theme: themeId });
      const { refreshGuildPanels } = require('../core/FixedPanels');
      refreshGuildPanels(context.client, req.params.guildId).catch(() => null);

      const config = await getGuildConfig(req.params.guildId);
      return res.json({ ok: true, theme: themeId, config: serializedConfig(config) });
    } catch (error) { return next(error); }
  });

  // Mensajes fijos con botones: el controlador de música y la interfaz de
  // salas de voz. Se publican en el canal elegido y sustituyen al anterior.
  const FIXED_PANELS = {
    'music-controller': {
      label: 'el controlador de música',
      publish: (client, guildId, channelId) => require('../core/music/controller').publishController(client, guildId, channelId),
      remove: (client, guildId) => require('../core/music/controller').removeController(client, guildId)
    },
    'tempvoice-interface': {
      label: 'la interfaz de salas',
      publish: (client, guildId, channelId) => require('../core/TempVoiceService').publishInterface(client, guildId, channelId),
      remove: (client, guildId) => require('../core/TempVoiceService').removeInterface(client, guildId)
    }
  };

  api.post('/guilds/:guildId/fixed-panels/:panel', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const panel = FIXED_PANELS[req.params.panel];
      if (!panel) return res.status(404).json({ error: 'Ese panel no existe.' });
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: `Necesitas Administrar servidor para publicar ${panel.label}.` });
      const channelId = String(req.body?.channelId || '');
      const channel = context.access.guild.channels.cache.get(channelId);
      if (!channel || channel.guild?.id !== context.access.guild.id) return res.status(400).json({ error: 'Elige un canal de este servidor.' });
      let result;
      try {
        result = await panel.publish(context.client, req.params.guildId, channelId);
      } catch (error) {
        return res.status(400).json({ error: String(error.message || error).slice(0, 300) });
      }
      await recordAudit(req, req.params.guildId, 'fixedPanel.publish', null, { panel: req.params.panel, channelId });
      const config = await getGuildConfig(req.params.guildId);
      return res.json({ ok: true, ...result, config: serializedConfig(config) });
    } catch (error) { return next(error); }
  });

  api.delete('/guilds/:guildId/fixed-panels/:panel', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const panel = FIXED_PANELS[req.params.panel];
      if (!panel) return res.status(404).json({ error: 'Ese panel no existe.' });
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: `Necesitas Administrar servidor para quitar ${panel.label}.` });
      await panel.remove(context.client, req.params.guildId);
      await recordAudit(req, req.params.guildId, 'fixedPanel.remove', null, { panel: req.params.panel });
      const config = await getGuildConfig(req.params.guildId);
      return res.json({ ok: true, config: serializedConfig(config) });
    } catch (error) { return next(error); }
  });

  api.patch('/guilds/:guildId/config', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para cambiar la configuración.' });
      const updates = sanitizeGuildPatch(req.body, context.access.guild, context.config);
      for (const [section, values] of Object.entries(updates)) {
        if (section === 'community') {
          for (const [subsection, fields] of Object.entries(values)) await updateCommunitySection(req.params.guildId, subsection, fields);
        } else if (section === 'embeds' || section === 'alerts') {
          // Se guarda campo a campo (embeds.welcome.title, alerts.log_voice_join.enabled…)
          // para que un formulario parcial no borre el resto del bloque.
          const flattened = {};
          for (const [kind, fields] of Object.entries(values)) {
            for (const [field, value] of Object.entries(fields)) flattened[`${kind}.${field}`] = value;
          }
          await updateGuildSection(req.params.guildId, section, flattened);
        } else await updateGuildSection(req.params.guildId, section, values);
      }
      let nicknameWarning = null;
      if (isAnyMainGuild(req.params.guildId) && updates.profile?.displayName !== undefined) {
        await require('../config/defaultGuild').applyBotNickname(context.access.guild, { guildId: req.params.guildId, profile: { displayName: updates.profile.displayName } }, 'Perfil actualizado desde el panel web')
          .catch(error => { nicknameWarning = `La configuración se guardó, pero no pude actualizar el apodo: ${error.message}`; });
      }
      if (updates.profile || updates.branding) {
        // El webhook se cachea 5 minutos. Sin esto, cambiar el nombre o el
        // avatar desde el panel no se notaba hasta que la caché expiraba.
        const { clearWebhookCache } = require('../utils/webhookSender');
        clearWebhookCache(req.params.guildId);
      }
      if (updates.features?.music === false) await context.client.music?.stop?.(req.params.guildId).catch(() => null);
      // El controlador de música y la interfaz de salas ya publicados se
      // repintan con lo recién guardado.
      const fixedKinds = Object.keys(updates.embeds || {}).some(kind => /^(music|tempvoice)_/.test(kind));
      if (fixedKinds || updates.tempVoice || updates.profile) {
        const { refreshGuildPanels } = require('../core/FixedPanels');
        refreshGuildPanels(context.client, req.params.guildId).catch(() => null);
      }
      await recordAudit(req, req.params.guildId, 'config.update', null, {
        fields: Object.entries(updates).flatMap(([section, values]) => section === 'community'
          ? Object.entries(values).flatMap(([subsection, fields]) => Object.keys(fields).map(key => `${section}.${subsection}.${key}`))
          : Object.keys(values).map(key => `${section}.${key}`))
      });
      const config = await getGuildConfig(req.params.guildId);
      return res.json({ ok: true, config: serializedConfig(config), setup: setupChecks(config), warning: nicknameWarning });
    } catch (error) { return next(error); }
  });

  // Publicación manual: crea un embed nuevo y lo envía al canal elegido. No
  // guarda el texto en MongoDB (evita almacenar anuncios privados); el
  // navegador conserva un borrador local hasta que el administrador lo limpie.
  api.post('/guilds/:guildId/custom-embeds/send', customPublishLimiter, requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) {
        return res.status(403).json({ error: 'Necesitas Administrar servidor para enviar publicaciones.' });
      }

      const guildId = req.params.guildId;
      const built = buildCustomEmbedPayload(req.body, { guildId });
      const channel = await checkCustomPost(context, built);

      // El webhook lo crea el propio bot, así que Discord lo trata como de la
      // aplicación y le manda los clics de los botones: el mensaje sale con
      // el nombre y la imagen del servidor también cuando lleva botones.
      const message = await sendBrandedMessage(channel, built.payload, {
        interactive: built.hasInteractiveComponents,
        throwOnFailure: true,
        allowedMentions: built.payload.allowedMentions
      });
      if (!message) throw Object.assign(new Error('Discord no confirmó el envío del mensaje.'), { statusCode: 502 });

      // La publicación ya ocurrió: un fallo secundario al escribir la auditoría
      // no debe devolver error y provocar que la persona la envíe dos veces.
      await recordAudit(req, req.params.guildId, 'customEmbed.send', message.id, {
        channelId: channel.id,
        ...built.summary
      }).catch(error => console.error('❌ No se pudo auditar customEmbed.send:', error));

      return res.status(201).json({
        ok: true,
        messageId: message.id,
        channelId: channel.id,
        url: message.url || `https://discord.com/channels/${context.access.guild.id}/${channel.id}/${message.id}`
      });
    } catch (error) { return next(error); }
  });

  // Publicaciones ya enviadas desde el compositor. El texto no se guarda en
  // MongoDB: la lista sale de la auditoría (canal e id del mensaje) y el
  // contenido se lee de Discord en el momento, así que solo se pueden abrir y
  // editar las que el panel envió y que siguen existiendo.
  const sentPostIds = async guildId => {
    const rows = await WebAuditLog.find({ guildId, action: { $in: ['customEmbed.send', 'customEmbed.delete'] } })
      .sort({ createdAt: -1 }).limit(200).lean();
    const deleted = new Set(rows.filter(row => row.action === 'customEmbed.delete').map(row => row.target));
    const seen = new Set();
    return rows.filter(row => row.action === 'customEmbed.send' && row.target && row.metadata?.channelId
      && !deleted.has(row.target) && !seen.has(row.target) && seen.add(row.target))
      .map(row => ({ messageId: row.target, channelId: row.metadata.channelId, sentAt: row.createdAt }));
  };

  const fetchSentPost = async (context, channelId, messageId) => {
    if (!/^\d{16,22}$/.test(String(channelId)) || !/^\d{16,22}$/.test(String(messageId))) throw httpError(400, 'La publicación indicada no es válida.');
    const known = (await sentPostIds(context.access.guild.id)).find(post => post.messageId === messageId && post.channelId === channelId);
    const guild = context.access.guild;
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.guild?.id !== guild.id || !channel.isTextBased()) {
      throw httpError(404, known ? 'El canal de esa publicación ya no existe.' : 'Ese enlace no es de un canal de texto de este servidor.');
    }
    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (!message) throw httpError(404, 'La publicación ya no existe en Discord.');
    // Lo que Vesper publicó antes de que el panel guardara un registro (o tras
    // vaciarse la base de datos) también se puede abrir con su enlace: basta
    // con que lo haya escrito Vesper, con su cuenta o con su webhook.
    if (!known && !postedByVesper(message, context.client)) {
      throw httpError(404, 'Solo puedo editar publicaciones que haya escrito Vesper.');
    }
    return { channel, message, known };
  };

  api.get('/guilds/:guildId/custom-embeds', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para ver las publicaciones.' });
      const guild = context.access.guild;
      const posts = (await sentPostIds(guild.id)).slice(0, 25);
      const items = [];
      for (const post of posts) {
        const channel = guild.channels.cache.get(post.channelId);
        const message = channel?.isTextBased?.() ? await channel.messages.fetch(post.messageId).catch(() => null) : null;
        if (!message) continue;
        const embed = message.embeds?.[0];
        items.push({
          ...post,
          channelName: channel.name,
          title: embed?.title || embed?.author?.name || (embed?.description || message.content || '').slice(0, 80) || 'Publicación sin título',
          editedAt: message.editedAt || null,
          url: message.url
        });
      }
      return res.json({ posts: items });
    } catch (error) { return next(error); }
  });

  api.get('/guilds/:guildId/custom-embeds/:channelId/:messageId', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para editar publicaciones.' });
      const { message } = await fetchSentPost(context, req.params.channelId, req.params.messageId);
      // El panel Choose Your Path no es una publicación del compositor: el
      // navegador ofrece pasarlo al inglés en su sitio.
      const panel = isMainGuild(req.params.guildId) ? PathPanel.mainPanelKind(message) : null;
      if (panel) return res.json({ pathPanel: true, panel, url: message.url });
      return res.json({ draft: draftFromMessage(message, { guildId: req.params.guildId }), url: message.url });
    } catch (error) { return next(error); }
  });

  api.patch('/guilds/:guildId/custom-embeds/:channelId/:messageId', customPublishLimiter, requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para editar publicaciones.' });
      const { channel, message } = await fetchSentPost(context, req.params.channelId, req.params.messageId);
      // El canal no se puede cambiar al editar: Discord no mueve mensajes.
      const built = buildCustomEmbedPayload({ ...req.body, channelId: channel.id }, { guildId: req.params.guildId });
      await checkCustomPost(context, built);
      const payload = { content: built.payload.content ?? '', embeds: built.payload.embeds, components: built.payload.components || [] };
      await editBrandedMessage(channel, message.id, payload);
      await recordAudit(req, req.params.guildId, 'customEmbed.edit', message.id, { channelId: channel.id, ...built.summary })
        .catch(error => console.error('❌ No se pudo auditar customEmbed.edit:', error));
      return res.json({ ok: true, messageId: message.id, channelId: channel.id, url: message.url });
    } catch (error) { return next(error); }
  });

  // Vuelve a publicar el panel Choose Your Path ya en inglés, con los mismos
  // emojis, botones y diseño, y borra el anterior. Se publica uno nuevo en vez
  // de editarlo para que en Discord no aparezca «(editado)».
  api.post('/guilds/:guildId/path-panel/republish', customPublishLimiter, requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para publicar.' });
      if (!isMainGuild(req.params.guildId)) return res.status(404).json({ error: 'Choose Your Path solo existe en Embers Void.' });
      const { channel, message } = await fetchSentPost(context, String(req.body?.channelId || ''), String(req.body?.messageId || ''));
      const panel = PathPanel.mainPanelKind(message);
      if (!panel) throw httpError(400, 'Ese mensaje no es el panel Choose Your Path ni el de reglas.');
      let { components } = PathPanel.translatePanelComponents(message.components);
      if (panel === 'path') components = PathPanel.addNoneOptions(components);
      if (panel === 'rules') {
        const emoji = channel.guild?.emojis?.cache?.find(item => item.name === PathPanel.VERIFY_EMOJI_NAME);
        components = PathPanel.refreshVerifyEmoji(components, emoji, new Set(context.client.emojis.cache.keys()));
      }
      // Primero el nuevo: si Discord lo rechaza, el viejo sigue en su sitio.
      const created = await context.client.rest.post(Routes.channelMessages(channel.id), {
        body: { components, flags: MessageFlags.IsComponentsV2, allowed_mentions: { parse: [] } }
      });
      const removed = message.webhookId
        ? await deleteBrandedMessage(channel, message.id).catch(() => false)
        : await message.delete().then(() => true).catch(() => false);
      await recordAudit(req, req.params.guildId, 'pathPanel.republish', created.id, { channelId: channel.id, panel, previous: message.id, removed: Boolean(removed) })
        .catch(error => console.error('❌ No se pudo auditar pathPanel.republish:', error));
      return res.json({ ok: true, removed: Boolean(removed), url: `https://discord.com/channels/${req.params.guildId}/${channel.id}/${created.id}` });
    } catch (error) { return next(error); }
  });

  // Paneles de Ankerie Dimension (reglas, verificación, autoroles y redes).
  // Se publica uno nuevo y, si se indica, se borra el que reemplaza: así en
  // Discord no aparece «(editado)». Primero el nuevo, para que si Discord lo
  // rechaza el viejo siga en su sitio.
  api.post('/guilds/:guildId/ankerie-panels/:panel', customPublishLimiter, requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para publicar.' });
      if (!AnkeriePanels.isAnkerieGuild(req.params.guildId)) return res.status(404).json({ error: 'Estos paneles solo existen en Ankerie Dimension.' });
      const payload = AnkeriePanels.buildPanel(req.params.panel);
      if (!payload) return res.status(400).json({ error: 'Panel desconocido.' });
      const guild = context.access.guild;
      const channelId = String(req.body?.channelId || '');
      const channel = /^\d{16,22}$/.test(channelId) ? (guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null)) : null;
      if (!channel || channel.guild?.id !== guild.id || !channel.isTextBased()) return res.status(400).json({ error: 'Elige un canal de texto de este servidor.' });
      const replaceId = String(req.body?.replaceMessageId || '');
      const previous = /^\d{16,22}$/.test(replaceId) ? await channel.messages.fetch(replaceId).catch(() => null) : null;
      if (replaceId && !previous) return res.status(404).json({ error: 'El mensaje que quieres reemplazar ya no existe.' });
      if (previous && !postedByVesper(previous, context.client)) return res.status(400).json({ error: 'Solo reemplazo mensajes que haya escrito Vesper.' });
      // Sale por el webhook del propio bot, con el nombre y el logo de AnkeBot,
      // igual que la bienvenida o los boosts. Al ser de la aplicación, Discord
      // le manda los clics de los botones y las listas.
      const created = await sendBrandedMessage(channel, payload, { interactive: true, allowedMentions: { parse: [] }, throwOnFailure: true });
      if (!created?.id) throw httpError(502, 'Discord no aceptó el panel.');
      const removed = previous
        ? (previous.webhookId ? await deleteBrandedMessage(channel, previous.id).catch(() => false) : await previous.delete().then(() => true).catch(() => false))
        : false;
      await recordAudit(req, req.params.guildId, 'ankeriePanel.publish', created.id, { channelId: channel.id, panel: req.params.panel, previous: previous?.id || null, removed: Boolean(removed) })
        .catch(error => console.error('❌ No se pudo auditar ankeriePanel.publish:', error));
      return res.json({ ok: true, removed: Boolean(removed), messageId: created.id, url: `https://discord.com/channels/${guild.id}/${channel.id}/${created.id}` });
    } catch (error) { return next(error); }
  });

  api.delete('/guilds/:guildId/custom-embeds/:channelId/:messageId', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para borrar publicaciones.' });
      const { channel, message } = await fetchSentPost(context, req.params.channelId, req.params.messageId);
      const removed = await deleteBrandedMessage(channel, message.id);
      if (!removed) throw httpError(409, 'Discord no me dejó borrar esa publicación.');
      await recordAudit(req, req.params.guildId, 'customEmbed.delete', message.id, { channelId: channel.id })
        .catch(error => console.error('❌ No se pudo auditar customEmbed.delete:', error));
      return res.json({ ok: true });
    } catch (error) { return next(error); }
  });

  api.post('/guilds/:guildId/social/:platform', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.social || !actorId(req.webSession)) {
        return res.status(403).json({ error: 'Vincula Discord y verifica tu permiso de gestión de redes.' });
      }
      const platform = String(req.params.platform || '').toLowerCase();
      const account = await resolveSocialAccount(platform, req.body.account);
      const current = context.config[platform]?.users || [];
      if (current.includes(account.id)) return res.status(409).json({ error: `${account.label} ya está siendo monitoreado.` });
      const updated = await addGuildListItem(req.params.guildId, platform, 'users', account.id);
      await recordAudit(req, req.params.guildId, 'social.add', `${platform}:${account.id}`);
      return res.status(201).json({ ok: true, account, users: updated[platform]?.users || [] });
    } catch (error) { return next(error); }
  });

  api.delete('/guilds/:guildId/social/:platform/:account', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.social || !actorId(req.webSession)) {
        return res.status(403).json({ error: 'Vincula Discord y verifica tu permiso de gestión de redes.' });
      }
      const platform = String(req.params.platform || '').toLowerCase();
      if (!['tiktok', 'twitch', 'youtube'].includes(platform)) return res.status(400).json({ error: 'Plataforma no compatible.' });
      const account = String(req.params.account || '').trim();
      if (!(context.config[platform]?.users || []).includes(account)) return res.status(404).json({ error: 'La cuenta ya no está en la lista.' });
      const updated = await removeGuildListItem(req.params.guildId, platform, 'users', account);
      await recordAudit(req, req.params.guildId, 'social.remove', `${platform}:${account}`);
      return res.json({ ok: true, users: updated?.[platform]?.users || [] });
    } catch (error) { return next(error); }
  });

  api.post('/guilds/:guildId/community/publish', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para publicar paneles.' });
      const kind = String(req.body.kind || '').toLowerCase();
      if (!['tickets', 'selfroles'].includes(kind)) return res.status(400).json({ error: 'Tipo de panel no compatible.' });
      const settings = kind === 'tickets'
        ? context.config.community?.tickets
        : context.config.community?.selfRoles;
      const channelId = settings?.panelChannel;
      const channel = channelId && (context.access.guild.channels.cache.get(channelId)
        || await context.access.guild.channels.fetch(channelId).catch(() => null));
      if (!channel) return res.status(409).json({ error: 'Guarda primero el canal donde se publicará el panel.' });
      let message;
      try {
        message = kind === 'tickets'
          ? await publishTicketPanel(context.access.guild, channel)
          : await publishSelfRolePanel(context.access.guild, channel, settings?.roles || []);
      } catch (error) {
        if (!error.statusCode) error.statusCode = 409;
        throw error;
      }
      const subsection = kind === 'tickets' ? 'tickets' : 'selfRoles';
      await updateCommunitySection(req.params.guildId, subsection, { panelChannel: channel.id, panelMessage: message.id });
      await recordAudit(req, req.params.guildId, `community.${kind}.publish`, message.id, { channelId: channel.id });
      return res.status(201).json({ ok: true, messageId: message.id, channelId: channel.id });
    } catch (error) { return next(error); }
  });

  api.patch('/guilds/:guildId/suggestions/:messageId', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'Necesitas Administrar servidor para revisar sugerencias.' });
      const status = String(req.body.status || '');
      if (!['open', 'approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Estado de sugerencia no válido.' });
      const note = req.body.note === undefined ? null : String(req.body.note || '').trim().slice(0, 500);
      const reviewer = actorId(req.webSession) || `google:${req.webSession.google?.email || 'owner'}`;
      const suggestion = await reviewSuggestion(context.access.guild, String(req.params.messageId), status, reviewer, note);
      await recordAudit(req, req.params.guildId, `suggestion.${status}`, suggestion.messageId, { hasNote: Boolean(note) });
      return res.json({ ok: true, suggestion: publicSuggestion(suggestion) });
    } catch (error) { return next(error); }
  });

  api.get('/guilds/:guildId/cases', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      const filter = { guildId: req.params.guildId };
      if (!context.access.moderate) {
        if (!context.access.viewOwnCases) return res.status(403).json({ error: 'No tienes acceso a estos casos.' });
        filter.userId = req.webSession.discord.id;
      } else if (req.query.userId) filter.userId = String(req.query.userId);
      if (req.query.status && ['active', 'resolved', 'revoked'].includes(req.query.status)) filter.status = req.query.status;
      const requestedLimit = Number(req.query.limit || 50);
      const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 50;
      const cases = await ModerationCase.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
      return res.json({ cases: cases.map(record => publicCase(record, { includeInternal: context.access.moderate })) });
    } catch (error) { return next(error); }
  });

  api.get('/guilds/:guildId/members', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.moderate || !actorId(req.webSession)) {
        return res.status(403).json({ error: 'Vincula Discord y verifica tu permiso de moderación.' });
      }
      const query = String(req.query.q || '').trim().slice(0, 100);
      if (query.length < 2) return res.json({ members: [] });
      let members;
      if (/^\d{16,22}$/.test(query)) {
        const member = await context.access.guild.members.fetch(query).catch(() => null);
        members = member ? [member] : [];
      } else {
        members = [...(await context.access.guild.members.search({ query, limit: 20 })).values()];
      }
      return res.json({ members: members
        .filter(member => !member.user.bot && member.id !== context.client.user.id)
        .map(member => ({
          id: member.id,
          username: member.user.username,
          displayName: member.displayName,
          avatar: member.displayAvatarURL({ extension: 'png', size: 64 })
        })) });
    } catch (error) { return next(error); }
  });

  api.post('/guilds/:guildId/cases', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.moderate || !actorId(req.webSession)) return res.status(403).json({ error: 'Vincula Discord y verifica tu permiso de moderación.' });
      if (!isModuleEnabledConfig(context.config, 'moderation')) return res.status(409).json({ error: 'El módulo de moderación está desactivado.' });
      const action = String(req.body.action || '');
      const userId = String(req.body.userId || '').trim();
      const reason = String(req.body.reason || '').trim().slice(0, 1000);
      if (!['warning', 'timeout'].includes(action) || !/^\d{16,22}$/.test(userId) || !reason) return res.status(400).json({ error: 'Acción, usuario o motivo no válidos.' });
      if (userId === req.webSession.discord.id || userId === context.client.user.id) return res.status(400).json({ error: 'No puedes sancionarte a ti mismo ni sancionar a Vesper.' });
      const member = await context.access.guild.members.fetch(userId).catch(() => null);
      if (!member || member.user.bot) return res.status(400).json({ error: 'El usuario no es un miembro sancionable de este servidor.' });
      if (!actorCanTarget(context.access, member)) return res.status(403).json({ error: 'La jerarquía de roles no te permite actuar sobre ese miembro.' });
      let expiresAt = null;
      if (action === 'timeout') {
        // Antes, un valor con decimales (10.5) se rechazaba con un error poco
        // claro en vez de ajustarse al minuto más cercano.
        const requested = Number(req.body.minutes);
        const minutes = Number.isFinite(requested) ? Math.min(40320, Math.max(1, Math.floor(requested))) : NaN;
        if (!Number.isInteger(minutes) || !member.moderatable) return res.status(400).json({ error: 'Duración inválida o jerarquía insuficiente para aislar al miembro.' });
        await member.timeout(minutes * 60 * 1000, `${reason} · Panel web · ${req.webSession.discord.id}`);
        expiresAt = new Date(Date.now() + minutes * 60 * 1000);
      }
      const record = await createCase({
        guildId: req.params.guildId,
        userId,
        moderatorId: req.webSession.discord.id,
        action,
        reason,
        expiresAt
      });
      if (action === 'warning') {
        await member.send({
          content: `Recibiste una advertencia en **${context.access.guild.name}**.\nMotivo: ${reason}\nCaso: **#${caseIdentifier(record)}**`,
          allowedMentions: { parse: [] }
        }).catch(() => null);
      }
      await recordAudit(req, req.params.guildId, `case.${action}`, caseIdentifier(record), { userId, expiresAt });
      return res.status(201).json({ ok: true, case: publicCase(record) });
    } catch (error) { return next(error); }
  });

  api.patch('/guilds/:guildId/cases/:caseId', requireSession, requireCsrf, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.moderate || !actorId(req.webSession)) return res.status(403).json({ error: 'Vincula Discord y verifica tu permiso de moderación.' });
      const identifier = String(req.params.caseId).toUpperCase();
      const current = await getCase(req.params.guildId, identifier);
      if (!current) return res.status(404).json({ error: 'No encontré ese caso.' });
      const status = req.body.status;
      const note = req.body.note === undefined ? null : String(req.body.note || '').trim().slice(0, 1000);
      if (!status && !note) return res.status(400).json({ error: 'Indica un nuevo estado o una nota.' });
      if (status && !['active', 'resolved', 'revoked'].includes(status)) return res.status(400).json({ error: 'El estado indicado no es válido.' });
      if (status === 'revoked' && current.action === 'timeout') {
        const member = await context.access.guild.members.fetch(current.userId).catch(() => null);
        if (member?.communicationDisabledUntilTimestamp) {
          if (!member.moderatable) return res.status(409).json({ error: 'La jerarquía impide retirar el aislamiento; el caso no fue revocado.' });
          await member.timeout(null, `Caso #${caseIdentifier(current)} revocado desde el panel web`);
        }
      }
      let record = current;
      if (status) record = await transitionCase(req.params.guildId, identifier, status, req.webSession.discord.id, note);
      else record = await addCaseNote(req.params.guildId, identifier, req.webSession.discord.id, note);
      await recordAudit(req, req.params.guildId, status ? `case.${status}` : 'case.note', identifier, { hasNote: Boolean(note) });
      return res.json({ ok: true, case: publicCase(record) });
    } catch (error) { return next(error); }
  });

  api.get('/guilds/:guildId/audit', requireSession, async (req, res, next) => {
    try {
      const context = await accessFor(req, res, getClient);
      if (!context) return;
      if (!context.access.configure) return res.status(403).json({ error: 'No tienes acceso a la auditoría web.' });
      const rows = await WebAuditLog.find({ guildId: req.params.guildId }).sort({ createdAt: -1 }).limit(100).lean();
      const showOwnerEmail = isGlobalOwner(req.webSession);
      // Se enseña el nombre de quien hizo el cambio, no su número de cuenta.
      const guild = context.access.guild;
      const actorName = id => {
        if (!id) return null;
        const member = guild?.members?.cache?.get(id);
        return member?.displayName || context.client.users?.cache?.get(id)?.username || 'Un administrador';
      };
      return res.json({ audit: rows.map(row => ({
        id: String(row._id),
        actorName: actorName(row.actorDiscordId),
        actorGoogleEmail: showOwnerEmail ? row.actorGoogleEmail : row.actorGoogleEmail ? 'Cuenta Google del propietario' : null,
        action: row.action,
        target: row.target,
        metadata: row.metadata,
        createdAt: row.createdAt
      })) });
    } catch (error) { return next(error); }
  });

  app.use('/api/web', api);
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const candidateStatus = Number(error.statusCode || error.status || 500);
    const status = Number.isInteger(candidateStatus) && candidateStatus >= 400 && candidateStatus <= 599 ? candidateStatus : 500;
    if (status >= 500) console.error('❌ Error en panel web:', error);
    // En el servidor de pruebas el panel enseña también qué falló de verdad.
    const guildId = String(req.originalUrl || '').match(/\/guilds\/(\d{5,25})/)?.[1];
    const detail = isTechnicalGuild(guildId) ? require('../utils/userMessage').technicalDetail(error) : undefined;
    return res.status(status).json({ error: status >= 500 ? 'Ocurrió un error interno en el panel.' : error.message, ...(detail ? { detail } : {}) });
  });
}

module.exports = { mountWebDashboard, panelHtml, postedByVesper, publicCase, publicSuggestion, serializedConfig, identity, actorCanTarget, embedDefaultsFor, welcomeLayoutsFor, templateMember, effectiveIdentity, memberViewFor };
