// Paneles de Ankerie Dimension: reglas, verificación, autoroles y redes.
//
// Siguen la línea de los paneles de Embers Void (Components V2, título grande
// decorado, separadores e imagen a todo lo ancho, todas del mismo tamaño),
// pero con la identidad de AnkeBot: textos en español, limones y un adorno
// propio alrededor de los títulos, ₊˚⊹꒰ა … ໒꒱⊹˚₊, con la letra de doble
// trazo que ya usaban las reglas del servidor.
//
// Las imágenes viajan como adjuntos del propio mensaje, así que no dependen de
// que el panel web esté en línea ni de enlaces que caduquen.
//
// En autoroles los roles se cambian en el propio panel: un toque da el rol y
// otro lo quita, y un aviso privado de unos segundos dice qué cambió. No hay
// ventanas de formulario ni vistas aparte.
const path = require('node:path');
const {
  AttachmentBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MessageFlags,
  SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ActionRowBuilder, ButtonBuilder
} = require('discord.js');
const ankerie = require('../config/ankerieGuild');
const RoleSwitchView = require('./RoleSwitchView');

const IMAGES_DIR = path.join(__dirname, '..', 'assets', 'ankerie');
const VERIFY_ID = 'anke_verify';
const NOTICE_MS = 6_000;

const COLORS = Object.freeze({ sky: 0xA8DCEF, lemon: 0xFFE27A, games: 0x7AA7FF, colors: 0xFFD45E, countries: 0x6FD3A0 });

// Letra de doble trazo (𝔸𝕓𝕔). Las letras que Unicode puso en otro bloque van
// aparte; lo que no es letra latina sin tilde se deja igual.
const DOUBLE_HOLES = { C: 0x2102, H: 0x210D, N: 0x2115, P: 0x2119, Q: 0x211A, R: 0x211D, Z: 0x2124 };
function doubleStruck(text) {
  return [...String(text)].map(char => {
    if (DOUBLE_HOLES[char]) return String.fromCodePoint(DOUBLE_HOLES[char]);
    if (char >= 'A' && char <= 'Z') return String.fromCodePoint(0x1D538 + char.charCodeAt(0) - 65);
    if (char >= 'a' && char <= 'z') return String.fromCodePoint(0x1D552 + char.charCodeAt(0) - 97);
    if (char >= '0' && char <= '9') return String.fromCodePoint(0x1D7D8 + char.charCodeAt(0) - 48);
    return char;
  }).join('');
}

// Los títulos van en minúsculas y sin tildes: las mayúsculas ℂ ℍ ℕ ℙ ℚ ℝ ℤ y
// las vocales con tilde no existen en el mismo bloque de Unicode que el resto
// y Discord las dibuja con otro trazo («ℝoles»). Así todo el título se ve
// igual.
function titleText(text) {
  return doubleStruck(String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
}

// El adorno de los títulos de Ankerie Dimension.
function title(text) {
  return `# ₊˚⊹꒰ა ${titleText(text)} ໒꒱⊹˚₊`;
}

const GROUPS = [
  {
    key: 'games', map: ankerie.gameRoles, single: false, image: 'juegos.webp', color: COLORS.games,
    heading: '### 🎮 ¿Qué clase de juegos te gustan?',
    text: 'Toca un juego para ponerte su rol y tócalo otra vez para quitártelo.',
    placeholder: 'Selecciona tus juegos',
    label: '¿Qué clase de juegos te gustan?',
    emojis: {
      anke_game_valorant: '🔫', anke_game_lol: '🧙', anke_game_fortnite: '🪂', anke_game_minecraft: '⛏️',
      anke_game_amongus: '🚀', anke_game_repo: '📦', anke_game_rpgs: '⚔️', anke_game_chatting: '💬'
    },
    names: {
      anke_game_valorant: 'Valorant', anke_game_lol: 'League of Legends', anke_game_fortnite: 'Fortnite',
      anke_game_minecraft: 'Minecraft', anke_game_amongus: 'Among Us', anke_game_repo: 'R.E.P.O',
      anke_game_rpgs: 'RPGs', anke_game_chatting: 'Just Chatting'
    }
  },
  {
    key: 'color', map: ankerie.colorRoles, single: true, image: 'colores.webp', color: COLORS.colors,
    heading: '### 🌈 ¿De qué color quieres tu nombre?',
    text: 'Escoge uno de los 9 colores para que tu nombre tenga un estilo único.',
    placeholder: 'Selecciona un color', none: 'Sin color', article: 'tu color',
    label: '¿De qué color quieres tu nombre?',
    emojis: {
      anke_color_red: '🔴', anke_color_orange: '🟠', anke_color_yellow: '🟡', anke_color_green: '🟢', anke_color_cyan: '🩵',
      anke_color_blue: '🔵', anke_color_purple: '🟣', anke_color_pink: '🩷', anke_color_white: '⚪'
    },
    names: {
      anke_color_red: 'Rojo', anke_color_orange: 'Naranja', anke_color_yellow: 'Amarillo', anke_color_green: 'Verde',
      anke_color_cyan: 'Celeste', anke_color_blue: 'Azul', anke_color_purple: 'Morado', anke_color_pink: 'Rosa', anke_color_white: 'Blanco'
    }
  },
  {
    key: 'country', map: ankerie.countryRoles, single: true, image: 'paises.webp', color: COLORS.countries,
    heading: '### ✈️ ¿De qué país eres?',
    text: 'Selecciona el país al cual perteneces.',
    placeholder: 'Selecciona tu país', none: 'Sin país', article: 'tu país',
    label: '¿De qué país eres?',
    emojis: {
      anke_country_colombia: '🇨🇴', anke_country_argentina: '🇦🇷', anke_country_mexico: '🇲🇽', anke_country_peru: '🇵🇪',
      anke_country_chile: '🇨🇱', anke_country_ecuador: '🇪🇨', anke_country_venezuela: '🇻🇪', anke_country_spain: '🇪🇸',
      anke_country_usa: '🇺🇸', anke_country_other: '🌎'
    },
    names: {
      anke_country_colombia: 'Colombia', anke_country_argentina: 'Argentina', anke_country_mexico: 'México', anke_country_peru: 'Perú',
      anke_country_chile: 'Chile', anke_country_ecuador: 'Ecuador', anke_country_venezuela: 'Venezuela', anke_country_spain: 'España',
      anke_country_usa: 'Estados Unidos', anke_country_other: 'Otro país'
    }
  }
];

const SELECT_PREFIX = 'anke_roles_';
const BUTTON_PREFIX = 'anke_role:';
const has = (map, key) => Object.hasOwn(map, key);
const groupBySelect = customId => GROUPS.find(group => `${SELECT_PREFIX}${group.key}` === customId) || null;

function isAnkerieGuild(guildId) {
  return String(guildId || '') === ankerie.guildId;
}

function image(name) {
  return new AttachmentBuilder(path.join(IMAGES_DIR, name), { name });
}

function gallery(name) {
  return new MediaGalleryBuilder().addItems(item => item.setURL(`attachment://${name}`));
}

const separator = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = content => new TextDisplayBuilder().setContent(content);

function groupOptions(group) {
  return [
    { label: group.none, value: RoleSwitchView.NONE, emoji: { name: '✖️' } },
    ...Object.keys(group.map).map(key => ({ label: group.names[key], value: key, emoji: { name: group.emojis[key] } }))
  ];
}

// Los juegos son botones (cinco por fila); el color y el país, una lista con
// «sin color» / «sin país» para quitárselo.
function groupRows(group) {
  if (group.single) {
    return [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${SELECT_PREFIX}${group.key}`)
      .setPlaceholder(group.placeholder)
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(groupOptions(group)))];
  }
  const keys = Object.keys(group.map);
  const rows = [];
  for (let offset = 0; offset < keys.length; offset += 5) {
    rows.push(new ActionRowBuilder().addComponents(keys.slice(offset, offset + 5).map(key => new ButtonBuilder()
      .setCustomId(`${BUTTON_PREFIX}${key}`)
      .setStyle(ButtonStyle.Secondary)
      .setLabel(group.names[key])
      .setEmoji({ name: group.emojis[key] }))));
  }
  return rows;
}

// ── Los cuatro paneles ───────────────────────────────────────────────────────

function rulesPanel() {
  const rules = [
    ['𝟙', 'Cada canal con su tema', 'Respeta el contenido de cada canal y no publiques cosas que no van acorde a él.'],
    ['𝟚', 'El respeto va primero', 'Prohibido el acoso a otros miembros. El respeto va por encima de todo y no se permite la discriminación de ningún tipo.'],
    ['𝟛', 'Nada de contenido explícito', 'Prohibido mandar contenido sexual y/o explícito en cualquier canal.'],
    ['𝟜', 'Respeta las llamadas', 'No entres a un canal de voz que ya está ocupado sin que te inviten.']
  ];
  const container = new ContainerBuilder().setAccentColor(COLORS.lemon)
    .addTextDisplayComponents(text(title('Reglas del Servidor')))
    .addSeparatorComponents(separator())
    .addMediaGalleryComponents(gallery('reglas.webp'))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(rules.map(([number, head, body]) => `**${number} · ${head}**\n${body}`).join('\n\n')))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text('**¡Disfruta de una comunidad sana!** 🍋\n-# Si alguien rompe las reglas, avísale al equipo de staff.'));
  return { components: [container], files: [image('reglas.webp')] };
}

function verifyPanel() {
  const container = new ContainerBuilder().setAccentColor(COLORS.sky)
    .addTextDisplayComponents(text(title('Bienvenid@')))
    .addSeparatorComponents(separator())
    .addMediaGalleryComponents(gallery('verificacion.webp'))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text('¡Qué bueno que llegaste a **Ankerie Dimension**! :3\n\n'
      + 'Para ver todos los canales y ser parte de la comunidad, verifícate con el botón de abajo.\n'
      + '-# Al verificarte aceptas las reglas del servidor.'))
    .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
      .setCustomId(VERIFY_ID).setStyle(ButtonStyle.Primary).setLabel('Verifícate aquí').setEmoji({ name: '🍋' })));
  return { components: [container], files: [image('verificacion.webp')] };
}

function rolesPanel() {
  const header = new ContainerBuilder().setAccentColor(COLORS.lemon)
    .addTextDisplayComponents(text(title('Elige tus Roles')))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text('¡Holaaa! Cuéntanos un poquito de ti :3\n'
      + 'Elige tus juegos, el color de tu nombre y tu país. Puedes cambiarlo o quitarlo cuando quieras.'));
  const sections = GROUPS.map(group => new ContainerBuilder().setAccentColor(group.color)
    .addTextDisplayComponents(text(`${group.heading}\n${group.text}`))
    .addMediaGalleryComponents(gallery(group.image))
    .addActionRowComponents(...groupRows(group)));
  return {
    components: [header, ...sections],
    files: GROUPS.map(group => image(group.image))
  };
}

function socialsPanel() {
  const { tiktok, twitch, instagram } = ankerie.socials;
  const link = (label, emoji, url) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji({ name: emoji }).setURL(url);
  const container = new ContainerBuilder().setAccentColor(COLORS.sky)
    .addTextDisplayComponents(text(title('Mis Redes')))
    .addSeparatorComponents(separator())
    .addMediaGalleryComponents(gallery('redes.webp'))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text('Si te gusta mi contenido y quieres apoyarme, aquí te dejo mis redes :3\n'
      + 'Dale click a los botoncitos de abajo ↓\n-# Los directos de TikTok y Twitch se avisan en sus canales.'))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      link('TikTok', '📸', tiktok), link('Twitch', '💜', twitch), link('Instagram', '⭐', instagram)));
  return { components: [container], files: [image('redes.webp')] };
}

const PANELS = Object.freeze({ rules: rulesPanel, verify: verifyPanel, roles: rolesPanel, socials: socialsPanel });

function buildPanel(kind) {
  const build = PANELS[kind];
  if (!build) return null;
  const { components, files } = build();
  return { components, files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

// ── Verificación ─────────────────────────────────────────────────────────────

const VERIFY_TEXTS = {
  joined: '🍋 ¡Listo, ya eres parte de Ankerie Dimension! Elige tus roles en autoroles :3',
  already: '🍋 Ya estabas verificad@, tu limón sigue guardado :3'
};

async function verify(interaction) {
  const role = interaction.guild?.roles?.cache?.get(ankerie.verificationRole);
  if (!role) {
    return interaction.reply({ content: 'No encuentro el rol de verificación. Avísale al staff, porfa.', flags: MessageFlags.Ephemeral });
  }
  const already = interaction.member.roles.cache.has(role.id);
  if (!already) {
    try {
      await interaction.member.roles.add(role, 'Verificación de Ankerie Dimension');
    } catch {
      return interaction.reply({
        content: 'No pude verificarte: me falta «Gestionar roles» o el rol está por encima del mío. Avísale al staff.',
        flags: MessageFlags.Ephemeral
      });
    }
  }
  await interaction.reply({ content: VERIFY_TEXTS[already ? 'already' : 'joined'], flags: MessageFlags.Ephemeral });
  const timer = setTimeout(() => interaction.deleteReply().catch(() => null), NOTICE_MS);
  timer.unref?.();
  return true;
}

// ── Autoroles ────────────────────────────────────────────────────────────────
//
// Todo pasa en el panel público: un toque en un juego pone el rol y otro lo
// quita; en las listas se elige el color o el país (o «sin color» / «sin
// país»). Un aviso privado de unos segundos dice qué cambió. El panel es el
// mismo para todo el mundo, así que los botones no cambian de color.

const ALL_ROLES = GROUPS.flatMap(group => Object.values(group.map));
const groupOfKey = key => GROUPS.find(group => has(group.map, key)) || null;

function isRolesComponent(customId) {
  const id = String(customId || '');
  if (id.startsWith(BUTTON_PREFIX)) return GROUPS.some(group => !group.single && has(group.map, id.slice(BUTTON_PREFIX.length)));
  return Boolean(groupBySelect(id));
}

// Roles que la persona quiere tras el clic, partiendo de los que tiene.
function wantedAfterClick(owned, interaction) {
  const wanted = new Set(owned);
  const customId = String(interaction.customId || '');
  const selectGroup = groupBySelect(customId);
  if (selectGroup) {
    for (const roleId of Object.values(selectGroup.map)) wanted.delete(roleId);
    const key = (interaction.values || []).find(value => has(selectGroup.map, value));
    if (key) wanted.add(selectGroup.map[key]);
  } else if (customId.startsWith(BUTTON_PREFIX)) {
    const key = customId.slice(BUTTON_PREFIX.length);
    const group = groupOfKey(key);
    if (group) {
      const roleId = group.map[key];
      if (owned.has(roleId)) wanted.delete(roleId); else wanted.add(roleId);
    }
  }
  return wanted;
}

// El aviso privado que dice qué cambió.
function describeChanges(changes, customId) {
  const nameOf = roleId => {
    for (const group of GROUPS) {
      const key = Object.keys(group.map).find(item => group.map[item] === roleId);
      if (key) return { group, label: `${group.emojis[key]} **${group.names[key]}**` };
    }
    return null;
  };
  const added = changes.add.map(nameOf).filter(Boolean);
  const removed = changes.remove.map(nameOf).filter(Boolean);
  const group = groupBySelect(customId);
  if (group) {
    if (added.length) return `🍋 Listo, ${group.article} ahora es ${added[0].label} :3`;
    if (removed.length) return `🍋 Te quité ${group.article}, ya no tienes ${removed[0].label}`;
    return `🍋 Te quedaste ${group.none.toLowerCase()}, no había nada que quitar`;
  }
  if (added.length) return `🍋 Te puse ${added[0].label} :3\n-# Tócalo otra vez para quitártelo.`;
  if (removed.length) return `🍋 Te quité ${removed[0].label}`;
  return '🍋 No hubo cambios';
}

async function failQuietly(interaction, error) {
  const content = /Missing Permissions|50013/.test(String(error?.message))
    ? 'No pude cambiar esos roles: me falta «Gestionar roles» o alguno está por encima del mío.'
    : 'No pude cambiar tus roles. Inténtalo otra vez en un momento.';
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => null);
  return interaction.reply(payload).catch(() => null);
}

async function handleRolesClick(interaction) {
  const customId = String(interaction.customId || '');
  try {
    const { member, owned } = await RoleSwitchView.freshOwned(interaction);
    const changes = RoleSwitchView.diffRoles(ALL_ROLES, wantedAfterClick(owned, interaction), owned);
    await RoleSwitchView.applyRoles(member, owned, changes, 'Autoroles de Ankerie Dimension');
    await RoleSwitchView.directNotice(interaction, describeChanges(changes, customId), { resetSelect: Boolean(groupBySelect(customId)) });
  } catch (error) {
    console.error('❌ No se pudieron cambiar los autoroles de Ankerie:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

// Punto de entrada desde interactionCreate. Devuelve true si la interacción
// era de estos paneles.
async function handleInteraction(interaction) {
  if (!isAnkerieGuild(interaction.guildId || interaction.guild?.id)) return false;
  const customId = String(interaction.customId ?? '');
  if (interaction.isButton?.() && customId === VERIFY_ID) return verify(interaction);
  if ((interaction.isButton?.() || interaction.isStringSelectMenu?.()) && isRolesComponent(customId)) return handleRolesClick(interaction);
  return false;
}

module.exports = {
  PANELS: Object.keys(PANELS), GROUPS, VERIFY_ID, VERIFY_TEXTS, NOTICE_MS,
  doubleStruck, title, isAnkerieGuild, isRolesComponent, buildPanel,
  wantedAfterClick, describeChanges, handleRolesClick, verify, handleInteraction
};
