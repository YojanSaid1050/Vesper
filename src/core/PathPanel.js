// Panel «Choose Your Path» de Embers Void.
//
// El panel publicado en el canal es el mismo para todo el mundo, así que no
// puede enseñar lo que cada persona ya eligió. Antes cada clic cambiaba el rol
// al momento y respondía con un mensaje temporal, y no había forma de quitar
// el color o el país. Ahora cualquier clic abre una ventana emergente con todo
// lo que la persona tiene marcado (y el clic ya aplicado), donde puede marcar
// o desmarcar lo que quiera. Al guardar, la ventana se cierra sin dejar ningún
// mensaje en el canal.
//
// Va dirigido a la comunidad de Embers Void, así que los textos están en
// inglés.
const {
  MessageFlags, ModalBuilder, LabelBuilder, StringSelectMenuBuilder, TextDisplayBuilder
} = require('discord.js');
const { colorRoles, countryRoles, gameRoles, platformRoles } = require('../config/mainGuild');

const MODAL_ID = 'path_modal';

const GROUPS = [
  { key: 'color', map: colorRoles, single: true, label: 'What flame guides your path?', description: 'Your name color. Leave it empty to remove it.' },
  { key: 'country', map: countryRoles, single: true, label: 'Which realm do you hail from?', description: 'Leave it empty to remove it.' },
  { key: 'games', map: gameRoles, single: false, label: 'Which worlds do you roam?', description: 'Pick as many as you like.' },
  { key: 'platforms', map: platformRoles, single: false, label: 'Where do you set out on your journeys?', description: 'Pick as many as you like.' }
];

const has = (map, key) => Object.hasOwn(map, key);

function isPathComponent(customId) {
  return customId === 'select_color' || customId === 'select_country' || customId === 'color_remove'
    || GROUPS.some(group => has(group.map, customId));
}

// Recorre el mensaje publicado (también los contenedores de Components V2)
// para reutilizar en la ventana los mismos emojis que tiene el panel.
function panelEmojis(message) {
  const emojis = new Map();
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (raw.custom_id && raw.emoji) emojis.set(raw.custom_id, raw.emoji);
    for (const option of raw.options || []) if (option.value && option.emoji) emojis.set(option.value, option.emoji);
    for (const child of [...(raw.components || []), raw.accessory].filter(Boolean)) visit(child);
  };
  for (const component of message?.components || []) visit(component);
  return emojis;
}

function cleanEmoji(emoji) {
  if (!emoji) return undefined;
  if (emoji.id) return { id: emoji.id, name: emoji.name || undefined, animated: Boolean(emoji.animated) };
  return emoji.name ? { name: emoji.name } : undefined;
}

// Lo que la persona tiene ahora, en claves del panel (color_red, game_er…).
function currentChoices(member) {
  const owned = id => member?.roles?.cache?.has(id);
  return Object.fromEntries(GROUPS.map(group => [group.key, Object.keys(group.map).filter(key => owned(group.map[key]))]));
}

// Aplica sobre la selección actual el clic que abrió la ventana, para que la
// persona solo tenga que confirmar.
function withClick(choices, interaction) {
  const next = Object.fromEntries(Object.entries(choices).map(([key, values]) => [key, [...values]]));
  const customId = String(interaction.customId || '');
  const values = interaction.values || [];
  if (customId === 'select_color') next.color = values.filter(value => has(colorRoles, value)).slice(0, 1);
  else if (customId === 'select_country') next.country = values.filter(value => has(countryRoles, value)).slice(0, 1);
  else if (customId === 'color_remove') next.color = [];
  else if (has(colorRoles, customId)) next.color = [customId];
  else if (has(countryRoles, customId)) next.country = [customId];
  else {
    for (const group of GROUPS.filter(item => !item.single)) {
      if (!has(group.map, customId)) continue;
      const list = next[group.key];
      next[group.key] = list.includes(customId) ? list.filter(value => value !== customId) : [...list, customId];
    }
  }
  return next;
}

function buildPathModal(interaction) {
  const guildRoles = interaction.guild?.roles?.cache;
  const emojis = panelEmojis(interaction.message);
  const chosen = withClick(currentChoices(interaction.member), interaction);

  const modal = new ModalBuilder()
    .setCustomId(MODAL_ID)
    .setTitle('Choose Your Path')
    .addTextDisplayComponents(new TextDisplayBuilder()
      .setContent('*The void watches, but the embers remember.*\nMark or unmark whatever defines you, then save.'));

  for (const group of GROUPS) {
    const keys = Object.keys(group.map);
    const select = new StringSelectMenuBuilder()
      .setCustomId(`path_${group.key}`)
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(group.single ? 1 : keys.length)
      .setPlaceholder(group.single ? 'Choose one' : 'Choose any')
      .addOptions(keys.map(key => {
        const emoji = cleanEmoji(emojis.get(key));
        return {
          label: String(guildRoles?.get(group.map[key])?.name || key.replace(/^[a-z]+_/, '')).slice(0, 100),
          value: key,
          default: chosen[group.key].includes(key),
          ...(emoji ? { emoji } : {})
        };
      }));
    modal.addLabelComponents(new LabelBuilder()
      .setLabel(group.label)
      .setDescription(group.description)
      .setStringSelectMenuComponent(select));
  }
  return modal;
}

function readSubmitted(interaction) {
  const read = key => {
    try { return interaction.fields.getStringSelectValues(`path_${key}`) || []; } catch { return []; }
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
    const wanted = new Set(submitted[group.key].map(key => group.map[key]));
    for (const roleId of Object.values(group.map)) {
      if (wanted.has(roleId) && !owned(roleId)) add.push(roleId);
      if (!wanted.has(roleId) && owned(roleId)) remove.push(roleId);
    }
  }
  return { add, remove };
}

async function failQuietly(interaction, error) {
  const content = /Missing Permissions|50013/.test(String(error?.message))
    ? "I can't change those roles: I'm missing «Manage Roles», or a role sits above mine."
    : "I couldn't save your path. Please try again in a moment.";
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => null);
  return interaction.reply(payload).catch(() => null);
}

async function openPathModal(interaction) {
  try {
    await interaction.showModal(buildPathModal(interaction));
  } catch (error) {
    console.error('❌ No se pudo abrir la ventana de Choose Your Path:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

async function savePath(interaction) {
  const member = interaction.member;
  const { add, remove } = roleChanges(member, readSubmitted(interaction));
  try {
    if (remove.length) await member.roles.remove(remove, 'Choose Your Path');
    if (add.length) await member.roles.add(add, 'Choose Your Path');
    // Cierra la ventana sin publicar nada: el cambio se ve en el perfil.
    if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) await interaction.deferUpdate();
    else await interaction.reply({ content: '🌑 Your path is set.', flags: MessageFlags.Ephemeral });
  } catch (error) {
    console.error('❌ No se pudo guardar Choose Your Path:', error);
    await failQuietly(interaction, error);
  }
  return true;
}

module.exports = {
  MODAL_ID, GROUPS, isPathComponent, panelEmojis, currentChoices, withClick,
  buildPathModal, readSubmitted, roleChanges, openPathModal, savePath
};
