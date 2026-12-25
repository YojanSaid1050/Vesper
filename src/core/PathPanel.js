// Panel «Choose Your Path» de Embers Void.
//
// El panel publicado en el canal es el mismo para todo el mundo, así que no
// puede enseñar lo que cada persona ya eligió. Al pulsar cualquier cosa del
// panel se aplica ese clic y se abre una vista privada con interruptores: los
// juegos y plataformas que la persona tiene se ven encendidos y, al pulsarlos
// otra vez, se quitan; el color y el país son listas con lo actual marcado y
// una opción para dejarlas vacías. No se publica ningún aviso de «hecho».
//
// Va dirigido a la comunidad de Embers Void, así que los textos están en
// inglés.
const { MessageFlags } = require('discord.js');
const { colorRoles, countryRoles, gameRoles, platformRoles } = require('../config/mainGuild');
const RoleSwitchView = require('./RoleSwitchView');

const SWITCH_PREFIX = 'path_sw:';
const PICK_PREFIX = 'path_pick:';

const GROUPS = [
  { key: 'color', map: colorRoles, single: true, label: 'What flame guides your path?', none: 'No color' },
  { key: 'country', map: countryRoles, single: true, label: 'Which realm do you hail from?', none: 'No realm' },
  { key: 'games', map: gameRoles, single: false, label: 'Which worlds do you roam?' },
  { key: 'platforms', map: platformRoles, single: false, label: 'Where do you set out on your journeys?' }
];

const HEADING = '### ✦ 𝐶ℎ𝑜𝑜𝑠𝑒 𝑌𝑜𝑢𝑟 𝑃𝑎𝑡ℎ ✦\n-# Only you can see this. Tap a lit choice again to let it go.';

const has = (map, key) => Object.hasOwn(map, key);
const groupOf = key => GROUPS.find(group => has(group.map, key));

function isViewComponent(customId) {
  if (customId.startsWith(SWITCH_PREFIX)) return Boolean(groupOf(customId.slice(SWITCH_PREFIX.length)));
  if (customId.startsWith(PICK_PREFIX)) return GROUPS.some(group => group.single && `${PICK_PREFIX}${group.key}` === customId);
  return false;
}

function isPathComponent(customId) {
  return customId === 'select_color' || customId === 'select_country' || customId === 'color_remove'
    || GROUPS.some(group => has(group.map, customId)) || isViewComponent(customId);
}

// Recorre el mensaje (también los contenedores de Components V2) para
// reutilizar en la vista los mismos emojis que tiene el panel.
function panelEmojis(message) {
  const emojis = new Map();
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (raw.custom_id && raw.emoji) emojis.set(String(raw.custom_id).replace(SWITCH_PREFIX, ''), raw.emoji);
    for (const option of raw.options || []) if (option.value && option.emoji) emojis.set(option.value, option.emoji);
    for (const child of [...(raw.components || []), raw.accessory].filter(Boolean)) visit(child);
  };
  for (const component of message?.components || []) visit(component);
  return emojis;
}

// Roles que la persona quiere tras el clic, partiendo de los que tiene.
function wantedAfterClick(owned, interaction) {
  const wanted = new Set(owned);
  const customId = String(interaction.customId || '');
  const values = interaction.values || [];
  const setGroup = (group, keys) => {
    for (const roleId of Object.values(group.map)) wanted.delete(roleId);
    for (const key of keys) if (has(group.map, key)) wanted.add(group.map[key]);
  };
  const toggle = key => {
    const roleId = groupOf(key).map[key];
    if (owned.has(roleId)) wanted.delete(roleId); else wanted.add(roleId);
  };
  const [color, country] = GROUPS;

  if (customId === 'select_color') setGroup(color, values.slice(0, 1));
  else if (customId === 'select_country') setGroup(country, values.slice(0, 1));
  else if (customId === 'color_remove') setGroup(color, []);
  else if (customId.startsWith(PICK_PREFIX)) {
    const group = GROUPS.find(item => `${PICK_PREFIX}${item.key}` === customId);
    const roleIdsByValue = new Map(Object.entries(group.map));
    const picked = RoleSwitchView.wantedFromSelect(roleIdsByValue, values, owned);
    for (const roleId of Object.values(group.map)) wanted.delete(roleId);
    for (const roleId of [...picked].slice(0, 1)) wanted.add(roleId);
  } else {
    const key = customId.startsWith(SWITCH_PREFIX) ? customId.slice(SWITCH_PREFIX.length) : customId;
    const group = groupOf(key);
    // Un color o un país pulsado en el panel se elige; un juego o una
    // plataforma se enciende o se apaga.
    if (group?.single) setGroup(group, [key]);
    else if (group) toggle(key);
  }
  return wanted;
}

function buildPathView(interaction, owned) {
  const guildRoles = interaction.guild?.roles?.cache;
  const emojis = panelEmojis(interaction.message);
  const item = (group, key) => ({
    roleId: group.map[key],
    label: guildRoles?.get(group.map[key])?.name || key.replace(/^[a-z]+_/, ''),
    emoji: emojis.get(key)
  });
  const sections = GROUPS.map(group => (group.single
    ? {
      kind: 'select', title: `**${group.label}**`, customId: `${PICK_PREFIX}${group.key}`, single: true,
      noneLabel: group.none, placeholder: 'Choose one',
      items: Object.keys(group.map).map(key => ({ ...item(group, key), value: key }))
    }
    : {
      kind: 'buttons', title: `**${group.label}**`,
      items: Object.keys(group.map).map(key => ({ ...item(group, key), customId: `${SWITCH_PREFIX}${key}` }))
    }));
  return RoleSwitchView.buildRoleView({ heading: HEADING, sections, owned });
}

const ALL_PATH_ROLES = GROUPS.flatMap(group => Object.values(group.map));

async function failQuietly(interaction, error) {
  const content = /Missing Permissions|50013/.test(String(error?.message))
    ? "I can't change those roles: I'm missing «Manage Roles», or a role sits above mine."
    : "I couldn't save your path. Please try again in a moment.";
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => null);
  return interaction.reply(payload).catch(() => null);
}

async function handlePathClick(interaction) {
  try {
    const { member, owned } = await RoleSwitchView.freshOwned(interaction);
    const wanted = wantedAfterClick(owned, interaction);
    const changes = RoleSwitchView.diffRoles(ALL_PATH_ROLES, wanted, owned);
    await RoleSwitchView.applyRoles(member, owned, changes, 'Choose Your Path');
    await RoleSwitchView.showView(interaction, buildPathView(interaction, owned), isViewComponent(String(interaction.customId || '')));
  } catch (error) {
    console.error('❌ No se pudo cambiar Choose Your Path:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

// ── El panel ya publicado, al inglés ─────────────────────────────────────────
//
// El panel que está en el canal se publicó con un script en mayo, con los
// textos en español. En vez de volver a dibujarlo (y perder su diseño y sus
// emojis), se recorre tal cual y solo se cambian las frases conocidas, línea a
// línea, conservando los adornos y el estilo de letra (𝑐𝑢𝑟𝑠𝑖𝑣𝑎, 𝒏𝒆𝒈𝒓𝒊𝒕𝒂…).

const PANEL_PHRASES = Object.freeze({
  'el vacio observa pero las brasas recuerdan': 'The void watches, but the embers remember.',
  'antes de continuar tu travesia revela aquello que te define': 'Before you continue your journey, reveal what defines you.',
  'que llama guia tu camino': 'What flame guides your path?',
  'de que reino provienes': 'Which realm do you hail from?',
  'que mundos recorres': 'Which worlds do you roam?',
  'donde emprendes tus travesias': 'Where do you set out on your journeys?',
  'escoge un color': 'Choose a color',
  'escoge tu pais': 'Choose your country',
  'quitar color': 'Remove color',
  // Panel de reglas: el título va en inglés; las reglas se quedan en español.
  'reglas del reino': 'Rules Of The Realm'
});

// Letras matemáticas de Unicode: mayúscula A, minúscula a y huecos que Unicode
// rellenó en otro bloque (la «h» cursiva es U+210E).
const LETTER_STYLES = [
  { cap: 0x1D468, small: 0x1D482 }, // negrita cursiva
  { cap: 0x1D434, small: 0x1D44E, holes: { h: 0x210E } }, // cursiva
  { cap: 0x1D400, small: 0x1D41A } // negrita
];

function letterStyle(text) {
  for (const style of LETTER_STYLES) {
    for (const char of text) {
      const code = char.codePointAt(0);
      if ((code >= style.cap && code < style.cap + 52) || Object.values(style.holes || {}).includes(code)) return style;
    }
  }
  return null;
}

function styled(text, style) {
  if (!style) return text;
  return [...text].map(char => {
    if (style.holes?.[char]) return String.fromCodePoint(style.holes[char]);
    if (char >= 'A' && char <= 'Z') return String.fromCodePoint(style.cap + char.charCodeAt(0) - 65);
    if (char >= 'a' && char <= 'z') return String.fromCodePoint(style.small + char.charCodeAt(0) - 97);
    return char;
  }).join('');
}

const phraseKey = text => text.normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Traduce una línea si es una frase conocida. Lo que va antes de la primera
// letra y después de la última (#, *, adornos) se queda igual.
function translateLine(line) {
  const english = PANEL_PHRASES[phraseKey(line)];
  if (!english) return line;
  const chars = [...line];
  // Solo letras latinas: los adornos (𓆩, 𒆜…) también son «letras» en Unicode.
  const isLetter = char => /\p{Script=Latin}/u.test(char.normalize('NFKC'));
  const first = chars.findIndex(isLetter);
  let last = chars.length - 1;
  while (last > first && !isLetter(chars[last])) last--;
  let tail = chars.slice(last + 1).join('');
  // La frase en inglés ya trae su signo final: no se duplica.
  if (/[.?!]$/.test(english)) tail = tail.replace(/^[.?!¿¡]+/, '');
  const head = chars.slice(0, first).join('').replace(/[¿¡]+$/, '');
  return head + styled(english, letterStyle(line)) + tail;
}

function translateText(text) {
  return String(text).split('\n').map(translateLine).join('\n');
}

function isPathPanelMessage(message) {
  let found = false;
  const visit = node => {
    if (!node || typeof node !== 'object' || found) return;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (raw.custom_id && isPathComponent(raw.custom_id)) found = true;
    for (const child of [...(raw.components || []), raw.accessory].filter(Boolean)) visit(child);
  };
  for (const component of message?.components || []) visit(component);
  return found;
}

// El panel de reglas es el que lleva el botón «Embrace the Void».
function isRulesPanelMessage(message) {
  let found = false;
  const visit = node => {
    if (!node || typeof node !== 'object' || found) return;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (raw.custom_id === 'verify_void') found = true;
    for (const child of [...(raw.components || []), raw.accessory].filter(Boolean)) visit(child);
  };
  for (const component of message?.components || []) visit(component);
  return found;
}

function mainPanelKind(message) {
  if (isPathPanelMessage(message)) return 'path';
  if (isRulesPanelMessage(message)) return 'rules';
  return null;
}

// Emoji propio del botón de entrada, subido al servidor con este nombre.
const VERIFY_EMOJI_NAME = 'EmbraceTheVoid';

// Pone el emoji del servidor en el botón de entrada y cambia por él los emojis
// del texto que ya no existen (se ven como un círculo gris en Discord).
function refreshVerifyEmoji(components, emoji, knownEmojiIds = new Set()) {
  if (!emoji?.id) return components;
  const markup = `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
  const visit = node => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object') return node;
    const copy = { ...node };
    if (copy.custom_id === 'verify_void') copy.emoji = { id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) };
    if (typeof copy.content === 'string') {
      copy.content = copy.content.replace(/<a?:\w+:(\d+)>/g, (match, id) => (knownEmojiIds.has(id) ? match : markup));
    }
    if (copy.components) copy.components = visit(copy.components);
    if (copy.accessory) copy.accessory = visit(copy.accessory);
    return copy;
  };
  return visit(components);
}

// Devuelve los componentes del mensaje con las frases en inglés y cuántas
// cambiaron. No toca ids, emojis ni la estructura.
function translatePanelComponents(components) {
  let changed = 0;
  const visit = node => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object') return node;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    const copy = { ...raw };
    for (const key of ['content', 'placeholder', 'label']) {
      if (typeof copy[key] !== 'string') continue;
      const next = translateText(copy[key]);
      if (next !== copy[key]) { copy[key] = next; changed++; }
    }
    if (copy.components) copy.components = visit(copy.components);
    if (copy.accessory) copy.accessory = visit(copy.accessory);
    return copy;
  };
  const translated = visit(components || []);
  return { components: translated, changed };
}

module.exports = {
  GROUPS, isPathComponent, isViewComponent, panelEmojis, wantedAfterClick, buildPathView, handlePathClick,
  isPathPanelMessage, isRulesPanelMessage, mainPanelKind, VERIFY_EMOJI_NAME, refreshVerifyEmoji,
  translatePanelComponents, translateText
};
