const { moduleDefaults, isMainGuild, isThemedMainGuild } = require('./guildPolicy');
const { defaultEmbedsConfig } = require('../core/EmbedTemplateService');

const CURRENT_SCHEMA_VERSION = 9;

function defaultProfileConfig(guildId = null) {
  if (isThemedMainGuild(guildId)) {
    return {
      theme: 'cinnamoroll',
      displayName: process.env.THEMED_MAIN_DEFAULT_NAME || 'AnkeBot',
      avatar: null,
      primaryColor: '#8DDCF4',
      secondaryColor: '#F8C8DC',
      // Vacíos: la bienvenida y la despedida salen de la voz de AnkeBot
      // (PersonalityService) hasta que la administración escriba las suyas.
      welcomeTitle: null,
      welcomeMessage: null,
      goodbyeTitle: null,
      goodbyeMessage: null,
      memberRole: null
    };
  }
  return {
    theme: isMainGuild(guildId) ? 'void' : 'neutral',
    // Embers Void siempre se llama Vesper de fábrica: así el apodo y el autor
    // de los mensajes no dependen del nombre de la cuenta del bot.
    displayName: isMainGuild(guildId) ? (process.env.MAIN_DEFAULT_NAME || 'Vesper') : null,
    avatar: null,
    primaryColor: isMainGuild(guildId) ? '#9D63FF' : '#5865F2',
    secondaryColor: isMainGuild(guildId) ? '#100C18' : '#747F8D',
    welcomeTitle: null,
    welcomeMessage: null,
    goodbyeTitle: null,
    goodbyeMessage: null,
    memberRole: null
  };
}

function defaultCommunityConfig() {
  return {
    tickets: {
      panelChannel: null,
      category: null,
      transcriptChannel: null,
      staffRoles: [],
      maxOpenPerUser: 1,
      panelMessage: null
    },
    suggestions: { channel: null },
    selfRoles: { panelChannel: null, panelMessage: null, roles: [] },
    starboard: { channel: null, threshold: 3, emoji: '⭐', ignoredChannels: [] }
  };
}

function createDefaultGuildConfig(guildId = null) {
  return {
    ...(guildId ? { guildId: String(guildId) } : {}),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    alerts: {},
    plan: 'free',
    general: { welcomeChannel: null, goodbyeChannel: null, logChannel: null, botLogChannel: null, botRole: null, boostChannel: null },
    dashboard: { channel: null, message: null, enabled: false, currentPanel: 'main', currentMode: 'default' },
    tiktok: { liveChannel: null, videoChannel: null, users: [], showUsers: false, pingRole: null },
    twitch: { liveChannel: null, users: [], showUsers: false, pingRole: null },
    youtube: { liveChannel: null, videoChannel: null, shortChannel: null, users: [], showUsers: false, pingRole: null },
    branding: { name: null, avatar: null },
    profile: defaultProfileConfig(guildId),
    embeds: defaultEmbedsConfig(),
    features: moduleDefaults(),
    permissions: { socialManagerRoles: [], moderatorRoles: [], musicDjRoles: [] },
    moderation: {
      filterLinks: false,
      allowedDomains: [],
      exemptChannels: [],
      exemptRoles: [],
      blockInvites: true,
      maxMentions: 5,
      repeatLimit: 4,
      action: 'warn'
    },
    deals: {
      channel: null, pingRole: null,
      epicFree: true, giveaways: true, steamSpecials: false,
      minDiscount: 50, giveawayPlatforms: ['steam', 'epic-games-store', 'gog'], maxPerCycle: 5
    },
    music: { requestChannel: null, preferredVoiceChannel: null, defaultVolume: 50, maxQueue: 100, maxPerUser: 3, maxTrackMinutes: 15, idleSeconds: 180, controllerChannel: null, controllerMessage: null },
    tempVoice: {
      generatorChannel: null,
      category: null,
      nameTemplate: isThemedMainGuild(guildId) ? 'Equipo de {username}' : 'Sala de {username}',
      userLimit: 0,
      bitrate: 64000,
      lockedByDefault: false,
      hiddenByDefault: false,
      interfaceChannel: null,
      interfaceMessage: null
    },
    community: defaultCommunityConfig(),
    testPanel: { activeSection: 'general' }
  };
}

module.exports = { CURRENT_SCHEMA_VERSION, createDefaultGuildConfig, defaultCommunityConfig, defaultProfileConfig, defaultEmbedsConfig };
