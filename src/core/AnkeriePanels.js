// Paneles de Ankerie Dimension: reglas, verificación, autoroles y redes.
//
// Siguen la línea de los paneles de Embers Void (Components V2, título grande
// decorado, separadores e imagen a todo lo ancho, todas del mismo tamaño),
// pero con la identidad de AnkeBot: textos en español, limones y un adorno
// propio alrededor de los títulos, ₊˚⊹꒰ა 🍋 … 🍋 ໒꒱⊹˚₊, con la letra de doble
// trazo que ya usaban las reglas del servidor.
//
// Las imágenes viajan como adjuntos del propio mensaje, así que no dependen de
// que el panel web esté en línea ni de enlaces que caduquen.
//
// En autoroles cualquier clic abre una ventana emergente con todo lo que la
// persona tiene marcado (y el clic ya aplicado). Al guardar, la ventana se
// cierra sin dejar ningún mensaje en el canal.
const path = require('node:path');
const {
  AttachmentBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, MediaGalleryBuilder,
  MessageFlags, ModalBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder,
  TextDisplayBuilder, ActionRowBuilder, ButtonBuilder
} = require('discord.js');
const ankerie = require('../config/ankerieGuild');

const IMAGES_DIR = path.join(__dirname, '..', 'assets', 'ankerie');
const VERIFY_ID = 'anke_verify';
const ROLES_MODAL_ID = 'anke_roles_modal';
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

// El adorno de los títulos de Ankerie Dimension.
function title(text) {
  return `# ₊˚⊹꒰ა 🍋 ${doubleStruck(text)} 🍋 ໒꒱⊹˚₊`;
}

const GROUPS = [
  {
    key: 'games', map: ankerie.gameRoles, single: false, image: 'juegos.webp', color: COLORS.games,
    heading: '### 🎮 ¿Qué clase de juegos te gustan?',
    text: 'Escoge todos los que juegues y te pongo el rol de cada uno.',
    placeholder: 'Selecciona tus juegos',
    label: '¿Qué clase de juegos te gustan?', description: 'Escoge todos los que quieras.',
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
    placeholder: 'Selecciona un color',
    label: '¿De qué color quieres tu nombre?', description: 'Déjalo vacío para quitar el color.',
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
    placeholder: 'Selecciona tu país',
    label: '¿De qué país eres?', description: 'Déjalo vacío para quitarlo.',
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
const has = (map, key) => Object.hasOwn(map, key);
const groupBySelect = customId => GROUPS.find(group => `${SELECT_PREFIX}${group.key}` === customId) || null;

function isAnkerieGuild(guildId) {
  return String(guildId || '') === ankerie.guildId;
}

function isRolesComponent(customId) {
  return Boolean(groupBySelect(String(customId || '')));
}

function image(name) {
  return new AttachmentBuilder(path.join(IMAGES_DIR, name), { name });
}

function gallery(name) {
  return new MediaGalleryBuilder().addItems(item => item.setURL(`attachment://${name}`));
}

const separator = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = content => new TextDisplayBuilder().setContent(content);

function groupOptions(group, chosen = []) {
  return Object.keys(group.map).map(key => ({
    label: group.names[key], value: key, emoji: { name: group.emojis[key] }, default: chosen.includes(key)
  }));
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
    .addMediaGalleryComponents(gallery('autoroles.webp'))
    .addTextDisplayComponents(text('¡Holaaa! Cuéntanos un poquito de ti :3\n'
      + 'Elige tus juegos, el color de tu nombre y tu país. Puedes cambiarlo o quitarlo cuando quieras.'));
  const sections = GROUPS.map(group => new ContainerBuilder().setAccentColor(group.color)
    .addTextDisplayComponents(text(`${group.heading}\n${group.text}`))
    .addMediaGalleryComponents(gallery(group.image))
    .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${SELECT_PREFIX}${group.key}`)
      .setPlaceholder(group.placeholder)
      .setMinValues(1)
      .setMaxValues(group.single ? 1 : Object.keys(group.map).length)
      .addOptions(groupOptions(group)))));
  return {
    components: [header, ...sections],
    files: [image('autoroles.webp'), ...GROUPS.map(group => image(group.image))]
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

function currentChoices(member) {
  const owned = id => member?.roles?.cache?.has(id);
  return Object.fromEntries(GROUPS.map(group => [group.key, Object.keys(group.map).filter(key => owned(group.map[key]))]));
}

// Lo que se eligió en el menú del panel ya aplicado sobre lo que la persona
// tiene: en juegos se suma (o se quita si ya lo tenía), en color y país se
// cambia.
function withClick(choices, interaction) {
  const next = Object.fromEntries(Object.entries(choices).map(([key, values]) => [key, [...values]]));
  const group = groupBySelect(String(interaction.customId || ''));
  if (!group) return next;
  const values = (interaction.values || []).filter(value => has(group.map, value));
  if (group.single) {
    next[group.key] = values.slice(0, 1);
  } else {
    let list = next[group.key];
    for (const value of values) list = list.includes(value) ? list.filter(item => item !== value) : [...list, value];
    next[group.key] = list;
  }
  return next;
}

function buildRolesModal(interaction) {
  const chosen = withClick(currentChoices(interaction.member), interaction);
  const modal = new ModalBuilder().setCustomId(ROLES_MODAL_ID).setTitle('Elige tus roles 🍋')
    .addTextDisplayComponents(text('Marca o desmarca lo que quieras y guarda :3'));
  for (const group of GROUPS) {
    const keys = Object.keys(group.map);
    modal.addLabelComponents(new LabelBuilder()
      .setLabel(group.label)
      .setDescription(group.description)
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId(`anke_modal_${group.key}`)
        .setRequired(false)
        .setMinValues(0)
        .setMaxValues(group.single ? 1 : keys.length)
        .setPlaceholder(group.single ? 'Escoge uno' : 'Escoge los que quieras')
        .addOptions(groupOptions(group, chosen[group.key]))));
  }
  return modal;
}

function readSubmitted(interaction) {
  const read = key => {
    try { return interaction.fields.getStringSelectValues(`anke_modal_${key}`) || []; } catch { return []; }
  };
  return Object.fromEntries(GROUPS.map(group => {
    const values = [...new Set(read(group.key))].filter(value => has(group.map, value));
    return [group.key, group.single ? values.slice(0, 1) : values];
  }));
}

function roleChanges(member, submitted) {
  const owned = id => member?.roles?.cache?.has(id);
  const add = [];
  const remove = [];
  for (const group of GROUPS) {
    const wanted = new Set((submitted[group.key] || []).map(key => group.map[key]));
    for (const roleId of Object.values(group.map)) {
      if (wanted.has(roleId) && !owned(roleId)) add.push(roleId);
      if (!wanted.has(roleId) && owned(roleId)) remove.push(roleId);
    }
  }
  return { add, remove };
}

async function failQuietly(interaction, error) {
  const content = /Missing Permissions|50013/.test(String(error?.message))
    ? 'No pude cambiar esos roles: me falta «Gestionar roles» o alguno está por encima del mío.'
    : 'No pude guardar tus roles. Inténtalo otra vez en un momento.';
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => null);
  return interaction.reply(payload).catch(() => null);
}

async function openRolesModal(interaction) {
  try {
    await interaction.showModal(buildRolesModal(interaction));
  } catch (error) {
    console.error('❌ No se pudo abrir la ventana de autoroles de Ankerie:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

async function saveRoles(interaction) {
  const member = interaction.member;
  const { add, remove } = roleChanges(member, readSubmitted(interaction));
  try {
    if (remove.length) await member.roles.remove(remove, 'Autoroles de Ankerie Dimension');
    if (add.length) await member.roles.add(add, 'Autoroles de Ankerie Dimension');
    // Cierra la ventana sin publicar nada: el cambio se ve en el perfil.
    if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral }).then(() => interaction.deleteReply()).catch(() => null);
  } catch (error) {
    console.error('❌ No se pudieron guardar los autoroles de Ankerie:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

// Punto de entrada desde interactionCreate. Devuelve true si la interacción
// era de estos paneles.
async function handleInteraction(interaction) {
  if (!isAnkerieGuild(interaction.guildId || interaction.guild?.id)) return false;
  const customId = String(interaction.customId ?? '');
  if (interaction.isModalSubmit?.() && customId === ROLES_MODAL_ID) return saveRoles(interaction);
  if (interaction.isButton?.() && customId === VERIFY_ID) return verify(interaction);
  if (interaction.isStringSelectMenu?.() && isRolesComponent(customId)) return openRolesModal(interaction);
  return false;
}

module.exports = {
  PANELS: Object.keys(PANELS), GROUPS, VERIFY_ID, ROLES_MODAL_ID, VERIFY_TEXTS, NOTICE_MS,
  doubleStruck, title, isAnkerieGuild, isRolesComponent, buildPanel, currentChoices, withClick,
  buildRolesModal, readSubmitted, roleChanges, verify, saveRoles, handleInteraction
};
