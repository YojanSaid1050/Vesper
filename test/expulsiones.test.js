// Las expulsiones van al registro de moderación y la vista previa del
// controlador usa el idioma del servidor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AuditLogEvent } = require('discord.js');
const { findKick } = require('../src/events/guild/memberRemove');
const { resolveChannelId } = require('../src/core/AlertRouter');

function fakeMember({ entries = [], bot = false } = {}) {
  const calls = [];
  const guild = {
    members: { me: null, cache: new Map() },
    fetchAuditLogs: async options => {
      calls.push(options);
      return { entries: entries.filter(entry => entry.type === options.type) };
    }
  };
  return { member: { id: '42', user: { id: '42', bot, username: 'alguien' }, guild }, calls };
}

test('una expulsión reciente se reconoce con quién y por qué', async () => {
  const { member } = fakeMember({
    entries: [{ type: AuditLogEvent.MemberKick, targetId: '42', createdTimestamp: Date.now(), executor: { username: 'Yojan' }, reason: 'spam' }]
  });
  assert.deepEqual(await findKick(member), { executor: 'Yojan', reason: 'spam' });
});

test('una salida normal no es una expulsión', async () => {
  const { member, calls } = fakeMember({
    entries: [{ type: AuditLogEvent.MemberKick, targetId: '7', createdTimestamp: Date.now(), executor: { username: 'Yojan' } }]
  });
  assert.equal(await findKick(member), null);
  assert.ok(calls.length <= 3, 'no espera los ocho segundos de siempre');
});

test('una expulsión antigua de la misma persona no cuenta', async () => {
  const { member } = fakeMember({
    entries: [{ type: AuditLogEvent.MemberKick, targetId: '42', createdTimestamp: Date.now() - 5 * 60_000, executor: { username: 'Yojan' } }]
  });
  assert.equal(await findKick(member), null);
});

test('las expulsiones van al canal de sanciones si tiene uno propio', () => {
  const config = { features: { logs: true }, general: { logChannel: 'REGISTRO' }, alerts: { log_member_kick: { channel: 'SANCIONES' } } };
  assert.equal(resolveChannelId(config, 'log_member_kick'), 'SANCIONES');
  assert.equal(resolveChannelId({ features: { logs: true }, general: { logChannel: 'REGISTRO' } }, 'log_member_kick'), 'REGISTRO');
});

test('los botones de la vista previa usan las mismas traducciones que el bot', () => {
  const app = fs.readFileSync(path.join(__dirname, '../src/web/public/app.js'), 'utf8');
  const en = require('../src/i18n/en.json');
  const block = app.match(/const FIXED_BUTTONS_EN = \{([\s\S]*?)\n\};/)[1];
  const pairs = [...block.matchAll(/'?([^\s,':]+)'?: '([^']+)'/g)];
  assert.ok(pairs.length >= 20);
  for (const [, spanish, english] of pairs) assert.equal(en[spanish], english, spanish);
});
