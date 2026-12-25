const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const { CAPABILITIES, canWithGuildConfig } = require('../../core/PermissionService');
const { getGuildConfig } = require('../../database/mongoManager');
const { isModuleEnabledConfig, isTechnicalGuild } = require('../../config/guildPolicy');
const { voicePermissionIssues } = require('../../core/MusicService');
const providers = require('../../core/music/providers');
const sources = require('../../core/music/sources');
const { friendlyError } = require('../../utils/userMessage');
const { doneQuietly } = require('../../utils/quietDone');

function trackName(track) {
  return track?.info?.title || 'Canción desconocida';
}

// Prueba real de cada fuente: busca una canción y mide cuánto tarda en
// tener el audio listo. Es la única forma de saber desde Discord qué puede
// reproducir el alojamiento, más allá de que las herramientas estén.
async function probeSources(interaction) {
  const results = await providers.probe('lofi hip hop');
  return results.map(result => {
    const seconds = (result.ms / 1000).toFixed(1).replace('.', ',');
    if (result.ok) return `✅ **${result.label}** · ${seconds} s`;
    if (result.botCheck) return `❌ **${result.label}** · YouTube no deja usarlo ahora mismo`;
    return `❌ **${result.label}** · ${friendlyError(result.error || result.detail, 'no responde ahora mismo', interaction)}`;
  });
}

function sourceSuffix(track) {
  if (!track?.provider || track.provider === 'youtube') return '';
  return ` · desde ${providers.PROVIDER_LABELS[track.provider] || track.source}`;
}

function sameVoice(interaction, player) {
  return interaction.member?.voice?.channelId && interaction.member.voice.channelId === player?.voiceChannelId;
}

module.exports = {
  capability: CAPABILITIES.MUSIC_USE,
  data: new SlashCommandBuilder()
    .setName('musica')
    .setDescription('Reproductor musical gratuito de Vesper.')
    .addSubcommand(command => command.setName('diagnostico').setDescription('Comprueba configuración, conexión y permisos de voz'))
    .addSubcommand(command => command.setName('controlador').setDescription('Publica el controlador de música con botones (Gestionar servidor)')
      .addChannelOption(option => option.setName('canal').setDescription('Canal de texto; por defecto, este').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(command => command.setName('reproducir').setDescription('Busca o reproduce una canción').addStringOption(option => option.setName('busqueda').setDescription('Nombre de la canción o enlace').setRequired(true)))
    .addSubcommand(command => command.setName('pausar').setDescription('Pausa la canción actual'))
    .addSubcommand(command => command.setName('continuar').setDescription('Continúa la reproducción'))
    .addSubcommand(command => command.setName('saltar').setDescription('Vota para saltar la canción'))
    .addSubcommand(command => command.setName('cola').setDescription('Muestra la cola actual'))
    .addSubcommand(command => command.setName('actual').setDescription('Muestra la canción actual'))
    .addSubcommand(command => command.setName('bucle').setDescription('Activa o desactiva la repetición').addBooleanOption(option => option.setName('activo').setDescription('Estado').setRequired(true)))
    .addSubcommand(command => command.setName('volumen').setDescription('Cambia el volumen').addIntegerOption(option => option.setName('nivel').setDescription('1 a 100').setMinValue(1).setMaxValue(100).setRequired(true)))
    .addSubcommand(command => command.setName('detener').setDescription('Detiene la música y desconecta a Vesper')),
  async execute(interaction, client) {
    const music = client.music;
    const subcommand = interaction.options.getSubcommand();
    try {
      if (subcommand === 'diagnostico') {
        await interaction.deferReply({ flags: 64 });
        const config = await getGuildConfig(interaction.guildId);
        if (music.status().configured && !music.status().connected) await music.waitUntilReady(3_000).catch(() => null);
        const status = music.status();
        const voiceChannel = interaction.member?.voice?.channel;
        const permissionIssues = voiceChannel ? voicePermissionIssues(interaction.guild, voiceChannel) : [];
        const moduleEnabled = isModuleEnabledConfig(config, 'music');
        await interaction.editReply('🔎 Probando de dónde puede sacar música el bot… (puede tardar un minuto)').catch(() => null);
        const sourceRows = status.available ? await probeSources(interaction) : ['⚠️ el reproductor no está disponible'];
        const ffmpegTest = status.available ? await sources.ffmpegSelfTest() : null;
        const sourceState = providers.status();
        const anyWorking = sourceRows.some(row => row.startsWith('✅'));
        const rows = [
          `**Música:** ${moduleEnabled ? '✅ activada' : '❌ desactivada'}`,
          `**Reproductor:** ${status.available ? '✅ listo' : '❌ no disponible'}`,
          `**Fuentes de música** (en orden de uso):\n${sourceRows.map(row => `> ${row}`).join('\n')}`,
          ...(sourceState.youtubeBlocked ? [`**YouTube:** no responde hasta <t:${Math.floor(sourceState.youtubeBlockedUntil / 1000)}:t>; mientras tanto suenan las otras fuentes.`] : []),
          ...(ffmpegTest && !ffmpegTest.mpegts ? ['**Radios y directos:** ⚠️ algunos pueden no sonar; las canciones normales funcionan.'] : []),
          ...(isTechnicalGuild(interaction.guildId) ? [`**🔧 Detalle técnico:** yt-dlp ${status.ytdlp ? '✅' : '❌'} · ffmpeg ${status.ffmpeg ? '✅' : '❌'}${ffmpegTest ? ` · MPEG-TS ${ffmpegTest.mpegts ? '✅' : '❌'}` : ''} · cookies de YouTube ${sourceState.cookies ? '✅' : 'no'} · proxy ${sourceState.proxy ? '✅' : 'no'} · orden ${sourceState.order.join(' → ')}${status.lastError ? `\n-# Último error: ${String(status.lastError).slice(0, 300)}` : ''}`] : []),
          `**Canal de pedidos:** ${config.music?.requestChannel ? `<#${config.music.requestChannel}>` : 'cualquier canal de texto'}`,
          `**Canal de voz configurado:** ${config.music?.preferredVoiceChannel ? `<#${config.music.preferredVoiceChannel}>` : 'cualquier canal de voz'}`,
          `**Tu canal de voz:** ${voiceChannel ? `🔊 ${voiceChannel.name}` : '❌ no estás en uno'}`,
          `**Permisos de Vesper:** ${!voiceChannel ? '⚠️ entra a un canal para comprobarlos' : permissionIssues.length ? `❌ faltan ${permissionIssues.join(', ')}` : '✅ Ver canal, Conectar y Hablar'}`,
          `**Sesiones activas:** ${status.players}`
        ];
        if (status.lastError) rows.push(`**Último error:** \`${String(status.lastError).replace(/`/g, '').slice(0, 220)}\``);
        if (!moduleEnabled) rows.push('\nUsa `/vesper-setup modulos` o el panel web para activar música.');
        else if (status.reason) rows.push(`\n${status.reason}`);
        else if (!voiceChannel) rows.push('\nEntra a un canal de voz y repite este diagnóstico.');
        else if (permissionIssues.length) rows.push('\nConcede esos permisos al rol de Vesper en ese canal o categoría.');
        else if (!anyWorking) rows.push(isTechnicalGuild(interaction.guildId) ? '\n❌ Ninguna fuente respondió desde el servidor del bot. Revisa los registros (vesper-logs).' : '\n❌ Ahora mismo no se puede sacar música de ningún sitio. Inténtalo en unos minutos.');
        else rows.push('\n✅ Todo está listo para `/musica reproducir`. Se usa la primera fuente que funcione.');
        return interaction.editReply(rows.join('\n'));
      }

      if (subcommand === 'controlador') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
          return interaction.reply({ content: 'Publicar el controlador requiere el permiso Gestionar servidor.', flags: 64 });
        }
        await interaction.deferReply({ flags: 64 });
        const { publishController } = require('../../core/music/controller');
        const channel = interaction.options.getChannel('canal') || interaction.channel;
        const result = await publishController(client, interaction.guildId, channel.id);
        // Solo se avisa si falta algo; si todo está bien, el controlador ya se ve en el canal.
        if (!result.canManageMessages) {
          return interaction.editReply(`⚠️ Dale a Vesper «Gestionar mensajes» en <#${result.channelId}> para que borre las peticiones y el canal quede limpio.`);
        }
        return doneQuietly(interaction);
      }

      if (subcommand === 'reproducir') {
        // Una sola llamada a Discord antes de buscar: la respuesta sale al
        // instante y luego se cambia por la canción.
        await interaction.reply('🔎 Buscando la canción…');
        const result = await music.enqueue(interaction, interaction.options.getString('busqueda'));
        return interaction.editReply(`${result.position === 0 ? '▶️ Reproduciendo' : `➕ Añadida en posición ${result.position}`}: **${trackName(result.item)}**${sourceSuffix(result.item)}`);
      }

      const player = music.queue(interaction.guildId);
      if (!player) return interaction.reply({ content: 'No hay una sesión de música activa.', flags: 64 });
      if (!sameVoice(interaction, player)) return interaction.reply({ content: `Debes estar en <#${player.voiceChannelId}> para controlar la música.`, flags: 64 });

      if (subcommand === 'cola') {
        const rows = player.queue.slice(0, 15).map((track, index) => `${index + 1}. ${trackName(track)} · <@${track.requesterId}>`);
        return interaction.reply({ content: `**Ahora:** ${trackName(player.current)}\n\n${rows.join('\n') || 'La cola está vacía.'}`, allowedMentions: { parse: [] } });
      }
      if (subcommand === 'actual') return interaction.reply(`▶️ **${trackName(player.current)}** · volumen ${player.volume}%${player.loop ? ' · bucle activo' : ''}`);

      const dj = await canWithGuildConfig(interaction, CAPABILITIES.MUSIC_DJ);
      if (subcommand === 'saltar' && !dj) {
        player.skipVotes = music.players.get(interaction.guildId).skipVotes;
        player.skipVotes.add(interaction.user.id);
        const channel = interaction.guild.channels.cache.get(player.voiceChannelId);
        const listeners = channel?.members?.filter(member => !member.user.bot).size || 1;
        const needed = Math.max(1, Math.ceil(listeners / 2));
        if (player.skipVotes.size < needed) return interaction.reply(`⏭️ Voto registrado (${player.skipVotes.size}/${needed}).`);
      }

      if (!dj && ['pausar', 'continuar', 'bucle', 'volumen', 'detener'].includes(subcommand)) {
        return interaction.reply({ content: 'Esta acción requiere el permiso DJ.', flags: 64 });
      }
      if (subcommand === 'saltar') { await music.skip(interaction.guildId); return interaction.reply('⏭️ Canción saltada.'); }
      if (subcommand === 'pausar') { await music.pause(interaction.guildId, true); return interaction.reply('⏸️ Reproducción pausada.'); }
      if (subcommand === 'continuar') { await music.pause(interaction.guildId, false); return interaction.reply('▶️ Reproducción reanudada.'); }
      if (subcommand === 'bucle') { music.setLoop(interaction.guildId, interaction.options.getBoolean('activo')); return interaction.reply(`🔁 Bucle ${interaction.options.getBoolean('activo') ? 'activado' : 'desactivado'}.`); }
      if (subcommand === 'volumen') { const level = interaction.options.getInteger('nivel'); await music.setVolume(interaction.guildId, level); return interaction.reply(`🔊 Volumen ajustado a ${level}%.`); }
      if (subcommand === 'detener') { await music.stop(interaction.guildId); return interaction.reply('⏹️ Reproducción detenida y sesión cerrada.'); }
    } catch (error) {
      const message = friendlyError(error, 'No pude hacer eso con la música. Inténtalo de nuevo en un momento.', interaction);
      if (interaction.deferred || interaction.replied) return interaction.editReply(`❌ ${message}`).catch(() => null);
      return interaction.reply({ content: `❌ ${message}`, flags: 64 }).catch(() => null);
    }
  }
};
