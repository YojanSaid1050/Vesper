// Vista privada de roles con interruptores.
//
// Un panel publicado en un canal se ve igual para todo el mundo, así que no
// puede enseñar qué roles tiene cada persona. Al pulsarlo se abre esta vista,
// que solo ve quien pulsó: los botones de rol se ven encendidos (verdes) si
// la persona tiene el rol y apagados (grises) si no, y cada pulsación lo pone
// o lo quita. Las listas muestran ya marcado lo que tiene y llevan una opción
// «sin opción» para dejarlas vacías. Cada cambio actualiza la misma vista; no
// se publica ningún aviso de «hecho».
const { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, StringSelectMenuBuilder, TextDisplayBuilder } = require('discord.js');

const NONE = 'none';
const VIEW_FLAGS = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;

function cleanEmoji(emoji) {
  if (!emoji) return undefined;
  if (typeof emoji === 'string') return emoji;
  if (emoji.id) return { id: emoji.id, name: emoji.name || undefined, animated: Boolean(emoji.animated) };
  return emoji.name ? { name: emoji.name } : undefined;
}

// sections: { kind: 'buttons', title?, items: [{ customId, roleId, label, emoji }] }
//         | { kind: 'select', title?, customId, single, placeholder, noneLabel, items: [{ value, roleId, label, emoji, description }] }
function buildRoleView({ heading, sections, owned }) {
  const has = roleId => owned.has(roleId);
  const container = new ContainerBuilder();
  if (heading) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));

  for (const section of sections) {
    if (!section.items?.length) continue;
    if (section.title) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(section.title));
    if (section.kind === 'buttons') {
      for (let offset = 0; offset < section.items.length; offset += 5) {
        const buttons = section.items.slice(offset, offset + 5).map(item => {
          const button = new ButtonBuilder()
            .setCustomId(item.customId)
            .setLabel(String(item.label).slice(0, 80))
            .setStyle(has(item.roleId) ? ButtonStyle.Success : ButtonStyle.Secondary);
          const emoji = cleanEmoji(item.emoji);
          if (emoji) button.setEmoji(emoji);
          return button;
        });
        container.addActionRowComponents(row => row.addComponents(buttons));
      }
      continue;
    }
    const items = section.items.slice(0, 24);
    const anyOwned = items.some(item => has(item.roleId));
    const select = new StringSelectMenuBuilder()
      .setCustomId(section.customId)
      .setPlaceholder(String(section.placeholder || section.noneLabel).slice(0, 150))
      .setMinValues(section.single ? 1 : 0)
      .setMaxValues(section.single ? 1 : items.length + 1)
      .addOptions([
        { label: String(section.noneLabel).slice(0, 100), value: NONE, default: !anyOwned },
        ...items.map(item => {
          const emoji = cleanEmoji(item.emoji);
          return {
            label: String(item.label).slice(0, 100),
            value: item.value,
            default: has(item.roleId),
            ...(item.description ? { description: String(item.description).slice(0, 100) } : {}),
            ...(emoji ? { emoji } : {})
          };
        })
      ]);
    container.addActionRowComponents(row => row.addComponents(select));
  }
  return { flags: VIEW_FLAGS, components: [container], allowedMentions: { parse: [] } };
}

// Roles que la persona quiere de una lista tras elegir en ella. «Sin opción»
// la vacía; si la lista ya estaba vacía, «sin opción» seguía marcada y lo que
// cuenta es lo nuevo que se eligió.
function wantedFromSelect(roleIdsByValue, values, owned) {
  const picked = [...new Set(values || [])];
  const real = picked.filter(value => value !== NONE && roleIdsByValue.has(value)).map(value => roleIdsByValue.get(value));
  if (!picked.includes(NONE)) return new Set(real);
  const hadAny = [...roleIdsByValue.values()].some(roleId => owned.has(roleId));
  return hadAny ? new Set() : new Set(real);
}

// Lo que hay que añadir y quitar para que, dentro de los roles gestionados,
// la persona tenga justo los que quiere.
function diffRoles(managed, wanted, owned) {
  const add = [];
  const remove = [];
  for (const roleId of new Set(managed)) {
    if (wanted.has(roleId) && !owned.has(roleId)) add.push(roleId);
    if (!wanted.has(roleId) && owned.has(roleId)) remove.push(roleId);
  }
  return { add, remove };
}

// Roles de la persona leídos de Discord en el momento, por si cambiaron por
// otro lado desde la última vez.
async function freshOwned(interaction) {
  const fetched = await interaction.guild?.members?.fetch?.({ user: interaction.user?.id, force: true }).catch(() => null);
  const member = fetched || interaction.member;
  return { member, owned: new Set(member?.roles?.cache?.keys?.() || []) };
}

async function applyRoles(member, owned, { add, remove }, reason) {
  if (remove.length) await member.roles.remove(remove, reason);
  if (add.length) await member.roles.add(add, reason);
  for (const roleId of remove) owned.delete(roleId);
  for (const roleId of add) owned.add(roleId);
  return owned;
}

// La vista se abre desde el panel público y, desde ella misma, se actualiza.
async function showView(interaction, view, fromView) {
  if (fromView) return interaction.update(view);
  return interaction.reply(view);
}


// ── Botones directos en el panel ─────────────────────────────────────────────
//
// En los paneles de Embers Void y Ankerie Dimension los roles se cambian en el
// propio panel: un toque da el rol y otro lo quita. El panel es igual para
// todos, así que no puede cambiar de color por persona; un aviso privado de
// unos segundos dice qué se puso o se quitó. Tras una lista se repinta el
// panel con sus mismos componentes para que la lista vuelva a quedar vacía y
// se pueda elegir lo mismo otra vez.
const NOTICE_MS = 6_000;

async function directNotice(interaction, content, { resetSelect = false } = {}) {
  const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  if (resetSelect && interaction.message && typeof interaction.update === 'function') {
    await interaction.update({ components: interaction.message.components });
    const notice = await interaction.followUp(payload);
    const timer = setTimeout(() => interaction.webhook?.deleteMessage?.(notice).catch(() => null), NOTICE_MS);
    timer.unref?.();
    return notice;
  }
  await interaction.reply(payload);
  const timer = setTimeout(() => interaction.deleteReply().catch(() => null), NOTICE_MS);
  timer.unref?.();
  return null;
}

module.exports = { NOTICE_MS, directNotice, NONE, VIEW_FLAGS, buildRoleView, wantedFromSelect, diffRoles, freshOwned, applyRoles, showView, cleanEmoji };
