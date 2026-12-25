const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const { isApprovedGuild } = require('../config/guildPolicy');
const { selfAssignableRoleIssue } = require('./RoleSafetyService');
const RoleSwitchView = require('./RoleSwitchView');

const ROLE_BUTTON = /^vesper_role:(toggle|add|remove):(\d{16,22}):\d{1,2}$/;
const ROLE_MENU = /^vesper_roles:(toggle|add|remove|exclusive)$/;

function ephemeral(interaction, content) {
  const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

function componentIsTrusted(interaction) {
  const authorId = interaction.message?.author?.id;
  const botId = interaction.client?.user?.id;
  return Boolean(authorId && botId && authorId === botId);
}

async function assignableContext(interaction, roleIds) {
  if (!interaction.guild || !isApprovedGuild(interaction.guildId)) throw new Error('Este componente no está disponible en este servidor.');
  if (!componentIsTrusted(interaction)) throw new Error('Este componente no fue publicado directamente por el bot.');
  const me = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) throw new Error('Al bot le falta el permiso «Gestionar roles».');
  const member = interaction.member;
  if (!member?.roles?.cache) throw new Error('No pude leer tus roles en este servidor.');

  const roles = [];
  for (const roleId of [...new Set(roleIds)]) {
    const role = interaction.guild.roles.cache.get(roleId) || await interaction.guild.roles.fetch(roleId).catch(() => null);
    const issue = selfAssignableRoleIssue(role, interaction.guild, me);
    if (issue) throw new Error(`El rol «${role?.name || roleId}» no es un autorrol seguro. ${issue}`);
    roles.push(role);
  }
  return { member, roles };
}

// ── Vista privada con interruptores ──────────────────────────────────────────
//
// El mensaje público es igual para todos. Al pulsar un botón o una lista de
// roles se aplica el clic como siempre y, en vez de un aviso, se abre una
// vista que solo ve quien pulsó: los botones de rol encendidos o apagados
// según sus roles y las listas con lo suyo marcado y «Sin opción».
const VIEW_BUTTON = /^vesper_rsw:(\d{16,22})$/;
const VIEW_MENU = /^vesper_rpick:(single|multi):\d{1,2}$/;
const VIEW_HEADING = '### ✦ Tus roles\n-# Solo tú ves esto. Pulsa un rol encendido para quitártelo.';

function rawComponents(message) {
  const found = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    const raw = typeof node.toJSON === 'function' ? node.toJSON() : node;
    if (raw.type === 2 || raw.type === 3) found.push(raw);
    for (const child of [...(raw.components || []), raw.accessory].filter(Boolean)) visit(child);
  };
  for (const component of message?.components || []) visit(component);
  return found;
}

// Roles del mensaje público (o de la propia vista) en el orden en que salen.
function roleSectionsFromMessage(message) {
  const sections = [];
  const buttons = [];
  let menuIndex = 0;
  for (const raw of rawComponents(message)) {
    const id = String(raw.custom_id || '');
    const button = id.match(ROLE_BUTTON) || id.match(VIEW_BUTTON);
    if (raw.type === 2 && button) {
      const roleId = button[2] || button[1];
      if (!buttons.some(item => item.roleId === roleId)) buttons.push({ roleId, customId: `vesper_rsw:${roleId}`, label: raw.label || 'Rol', emoji: raw.emoji });
      continue;
    }
    if (raw.type !== 3) continue;
    const menu = id.match(ROLE_MENU);
    const view = id.match(VIEW_MENU);
    if (!menu && !view && id !== 'community_selfroles') continue;
    const single = menu ? menu[1] === 'exclusive' : view ? view[1] === 'single' : false;
    const items = (raw.options || []).filter(option => /^\d{16,22}$/.test(String(option.value)))
      .map(option => ({ value: option.value, roleId: option.value, label: option.label, emoji: option.emoji, description: option.description }));
    if (!items.length) continue;
    sections.push({
      kind: 'select', customId: `vesper_rpick:${single ? 'single' : 'multi'}:${menuIndex++}`, single,
      noneLabel: 'Sin opción', placeholder: single ? 'Elige uno' : 'Elige los que quieras', items
    });
  }
  if (buttons.length) sections.unshift({ kind: 'buttons', items: buttons });
  return sections;
}

function buildRoleSwitchView(message, owned) {
  return RoleSwitchView.buildRoleView({ heading: VIEW_HEADING, sections: roleSectionsFromMessage(message), owned });
}

async function applyAndShow(interaction, roleIds, wantedFor, fromView) {
  const { roles } = await assignableContext(interaction, roleIds);
  const { member, owned } = await RoleSwitchView.freshOwned(interaction);
  const wanted = wantedFor(owned);
  const changes = RoleSwitchView.diffRoles(roles.map(role => role.id), wanted, owned);
  await RoleSwitchView.applyRoles(member, owned, changes, 'Rol autogestionado desde un panel de Vesper');
  await RoleSwitchView.showView(interaction, buildRoleSwitchView(interaction.message, owned), fromView);
}

async function handleCustomRoleButton(interaction) {
  const customId = String(interaction.customId || '');
  const match = customId.match(ROLE_BUTTON) || customId.match(VIEW_BUTTON);
  if (!match) return false;
  const fromView = VIEW_BUTTON.test(customId);
  const action = fromView ? 'toggle' : match[1];
  const roleId = fromView ? match[1] : match[2];
  try {
    await applyAndShow(interaction, [roleId], owned => {
      const wanted = new Set(owned);
      if (action === 'remove' || (action === 'toggle' && owned.has(roleId))) wanted.delete(roleId);
      else wanted.add(roleId);
      return wanted;
    }, fromView);
  } catch (error) {
    await ephemeral(interaction, `No pude cambiar ese rol: ${String(error.message || error).slice(0, 250)}`).catch(() => null);
  }
  return true;
}

// Lista pública de roles (modos de Vesper o el panel de autorroles) o lista de
// la vista privada.
async function handleCustomRoleMenu(interaction, { mode: forcedMode } = {}) {
  const customId = String(interaction.customId || '');
  const menu = customId.match(ROLE_MENU);
  const view = customId.match(VIEW_MENU);
  if (!menu && !view && !forcedMode) return false;
  try {
    const own = rawComponents(interaction.message).find(raw => raw.custom_id === customId);
    const configuredIds = (own?.options || []).map(option => String(option.value)).filter(value => /^\d{16,22}$/.test(value));
    const values = interaction.values || [];
    const selected = new Set(values.filter(value => configuredIds.includes(value)));
    const mode = view ? 'view' : forcedMode || menu[1];
    await applyAndShow(interaction, configuredIds, owned => {
      const wanted = new Set(owned);
      if (mode === 'view') {
        const roleIdsByValue = new Map(configuredIds.map(id => [id, id]));
        const picked = RoleSwitchView.wantedFromSelect(roleIdsByValue, values, owned);
        const keep = view[1] === 'single' ? [...picked].slice(0, 1) : [...picked];
        for (const id of configuredIds) wanted.delete(id);
        for (const id of keep) wanted.add(id);
        return wanted;
      }
      for (const id of configuredIds) {
        const chosen = selected.has(id);
        if (mode === 'add' && chosen) wanted.add(id);
        else if (mode === 'remove' && chosen) wanted.delete(id);
        else if (mode === 'toggle' && chosen) { if (owned.has(id)) wanted.delete(id); else wanted.add(id); }
        else if (mode === 'exclusive') { if (chosen) wanted.add(id); else wanted.delete(id); }
      }
      return wanted;
    }, Boolean(view));
  } catch (error) {
    await ephemeral(interaction, `No pude actualizar tus roles: ${String(error.message || error).slice(0, 250)}`).catch(() => null);
  }
  return true;
}

module.exports = { handleCustomRoleButton, handleCustomRoleMenu, componentIsTrusted, roleSectionsFromMessage, buildRoleSwitchView };
