const { Client, Collection, GatewayIntentBits, Partials } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
const { executeEventWithPolicy } = require('./EventPolicy');
const { getMainGuildId, getThemedMainGuildIds } = require('../config/guildPolicy');
const { MusicService } = require('./MusicService');
const { commandVisible } = require('./CommandVisibilityService');

const MAIN_SCOPES = new Set(['main', 'primary_main']);
const { installLanguage, localizeCommand } = require('./LanguageService');

class BotClient extends Client {
  constructor() {
    super({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
      ],
      partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.User, Partials.Reaction]
    });

    this.commands = new Collection();
    this.cooldowns = new Collection();
    this.timers = {};
    this.music = new MusicService(this);
    // Lo que el bot manda a Discord sale en el idioma de cada servidor.
    installLanguage(this);
  }

  async initialize() {
    try {
      // Cargar comandos y eventos
      await this.loadCommands();
      await this.loadEvents();
      
      // Login del bot
      await this.login(process.env.TOKEN);
      
      console.log(`🤖 Bot ${this.user.tag} listo para usar`);
    } catch (error) {
      console.error('❌ Error inicializando el bot:', error);
      throw error;
    }
  }

  async loadCommands() {
    const commandsPath = path.join(__dirname, '..', 'commands');
    if (!fs.existsSync(commandsPath)) {
      console.warn('⚠️ Directorio de comandos no encontrado');
      return;
    }

    const loadRecursive = (dir) => {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
          loadRecursive(filePath);
        } else if (file.endsWith('.js')) {
          try {
            const command = require(filePath);
            if (command.data && command.execute) {
              this.commands.set(command.data.name, command);
              console.log(`✅ Comando cargado: ${command.data.name}`);
            } else {
              console.warn(`⚠️ Comando inválido en: ${file}`);
            }
          } catch (error) {
            console.error(`❌ Error cargando comando ${file}:`, error.message);
          }
        }
      }
    };

    loadRecursive(commandsPath);
    console.log(`📋 Total comandos: ${this.commands.size}`);
  }

  async loadEvents() {
    const eventsPath = path.join(__dirname, '..', 'events');
    if (!fs.existsSync(eventsPath)) {
      console.warn('⚠️ Directorio de eventos no encontrado');
      return;
    }

    const loadRecursive = (dir) => {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
          loadRecursive(filePath);
        } else if (file.endsWith('.js')) {
          try {
            const event = require(filePath);
            if (event.name) {
              const handler = (...args) => {
                Promise.resolve(executeEventWithPolicy(event, args, this)).catch(error => {
                  console.error(`❌ Error no controlado en evento ${event.name}:`, error);
                });
              };
              
              if (event.once) {
                this.once(event.name, handler);
              } else {
                this.on(event.name, handler);
              }
              
              console.log(`✅ Evento cargado: ${event.name}`);
            } else {
              console.warn(`⚠️ Evento sin nombre en: ${file}`);
            }
          } catch (error) {
            console.error(`❌ Error cargando evento ${file}:`, error.message);
          }
        }
      }
    };

    loadRecursive(eventsPath);
    console.log(`📋 Eventos cargados correctamente`);
  }

  // Método para registrar comandos globalmente
  async registerCommands() {
    const globalCommands = this.commands
      .filter(command => !MAIN_SCOPES.has(command.scope) && commandVisible(command))
      .map(command => localizeCommand(command.data.toJSON()));
    const mainCommands = this.commands
      .filter(command => command.scope === 'main' && commandVisible(command))
      .map(command => localizeCommand(command.data.toJSON()));
    // Lo de 'primary_main' (como /vesper-datos) solo funciona en Embers Void,
    // así que tampoco se enseña en el menú de los demás servidores.
    const primaryCommands = this.commands
      .filter(command => command.scope === 'primary_main' && commandVisible(command))
      .map(command => localizeCommand(command.data.toJSON()));
    // Los comandos de Main se publican en Embers Void y también en cada Main
    // temático: ambos servidores tienen el mismo conjunto de funciones.
    const mainGuildIds = [getMainGuildId(), ...getThemedMainGuildIds()].filter(Boolean);
    const uniqueMainGuildIds = [...new Set(mainGuildIds)];
    const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);

    try {
      await rest.put(Routes.applicationCommands(this.application.id), { body: globalCommands });
      console.log(`✅ ${globalCommands.length} comandos comunes registrados globalmente`);
      for (const guildId of uniqueMainGuildIds) {
        // Un Main puede no estar disponible todavía: que falle uno no debe
        // impedir el registro en los demás.
        try {
          const body = guildId === getMainGuildId() ? [...mainCommands, ...primaryCommands] : mainCommands;
          await rest.put(Routes.applicationGuildCommands(this.application.id, guildId), { body });
          console.log(`✅ ${body.length} comandos de Main registrados en ${guildId}`);
        } catch (guildError) {
          console.error(`⚠️ No se pudieron registrar los comandos de Main en ${guildId}: ${guildError.message}`);
        }
      }
    } catch (error) {
      console.error('❌ Error registrando comandos:', error);
    }
  }
}

module.exports = BotClient;
