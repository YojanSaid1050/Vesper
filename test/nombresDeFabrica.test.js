const test = require('node:test');
const assert = require('node:assert/strict');

test('Embers Void se llama Vesper y Ankerie Dimension AnkeBot de fábrica', () => {
  const saved = { ...process.env };
  process.env.MAIN_GUILD_ID = '111111111111111111';
  process.env.THEMED_MAIN_GUILD_IDS = '222222222222222222';
  delete process.env.MAIN_DEFAULT_NAME;
  delete process.env.THEMED_MAIN_DEFAULT_NAME;
  try {
    const { createDefaultGuildConfig } = require('../src/config/defaultGuild');
    assert.equal(createDefaultGuildConfig('111111111111111111').profile.displayName, 'Vesper');
    assert.equal(createDefaultGuildConfig('222222222222222222').profile.displayName, 'AnkeBot');
    assert.equal(createDefaultGuildConfig('333333333333333333').profile.displayName, null);
  } finally {
    process.env = saved;
  }
});

test('el apodo de fábrica se aplica con la base vacía y tras restablecer', async () => {
  const saved = { ...process.env };
  process.env.MAIN_GUILD_ID = '111111111111111111';
  process.env.THEMED_MAIN_GUILD_IDS = '222222222222222222';
  delete process.env.THEMED_MAIN_DEFAULT_NAME;
  try {
    const { applyBotNickname, effectiveDisplayName, createDefaultGuildConfig } = require('../src/config/defaultGuild');
    const guildWith = (id, current) => {
      const me = { displayName: current, setNickname: async name => { me.displayName = name; } };
      return { id, members: { me } };
    };
    // Base vacía: no hay configuración guardada.
    const anke = guildWith('222222222222222222', 'Solis');
    assert.equal(await applyBotNickname(anke, { guildId: anke.id }), 'AnkeBot');
    assert.equal(anke.members.me.displayName, 'AnkeBot');
    // Nombre guardado vacío desde el panel.
    assert.equal(effectiveDisplayName({ profile: { displayName: '' } }, '222222222222222222'), 'AnkeBot');
    // /resetconfig deja los valores de fábrica del propio servidor.
    const embers = guildWith('111111111111111111', 'Solis');
    await applyBotNickname(embers, createDefaultGuildConfig(embers.id));
    assert.equal(embers.members.me.displayName, 'Vesper');
    // Un servidor secundario sin nombre no se toca.
    const other = guildWith('333333333333333333', 'Lo que sea');
    assert.equal(await applyBotNickname(other, { guildId: other.id }), null);
    assert.equal(other.members.me.displayName, 'Lo que sea');
  } finally {
    process.env = saved;
  }
});
