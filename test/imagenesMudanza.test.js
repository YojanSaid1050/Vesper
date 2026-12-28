const test = require('node:test');
const assert = require('node:assert/strict');

process.env.WEB_BASE_URL = 'https://vesper-nuevo.example.com';

const { currentAssetUrl, rehostBundledAssets } = require('../src/utils/assets');

const NUEVO = 'https://vesper-nuevo.example.com/panel/assets/img/ankebot-avatar.png';

test('una imagen incluida guardada con la dirección vieja pasa a la actual', () => {
  assert.equal(currentAssetUrl('https://vesper-viejo.example.com/panel/assets/img/ankebot-avatar.png'), NUEVO);
  assert.equal(currentAssetUrl(NUEVO), NUEVO);
});

test('los enlaces que no son imágenes incluidas no se tocan', () => {
  const externa = 'https://cdn.discordapp.com/avatars/1/abc.png';
  assert.equal(currentAssetUrl(externa), externa);
  assert.equal(currentAssetUrl('https://otro.example.com/panel/assets/landing/x.png'), 'https://otro.example.com/panel/assets/landing/x.png');
});

test('se corrige toda la configuración guardada, también dentro de listas', () => {
  const fecha = new Date(0);
  const config = rehostBundledAssets({
    profile: { avatar: 'https://vesper-viejo.example.com/panel/assets/img/ankebot-avatar.png', displayName: 'AnkeBot' },
    community: { panels: [{ image: 'https://vesper-viejo.example.com/panel/assets/img/ankebot-entrada.gif' }] },
    updatedAt: fecha
  });
  assert.equal(config.profile.avatar, NUEVO);
  assert.equal(config.profile.displayName, 'AnkeBot');
  assert.equal(config.community.panels[0].image, 'https://vesper-nuevo.example.com/panel/assets/img/ankebot-entrada.gif');
  assert.equal(config.updatedAt, fecha);
});
