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
