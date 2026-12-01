require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes
} = require('discord.js');
const config = require('./config');
const {
  partnerCommands,
  handlePartnerInteractions,
  handlePartnerMessage
} = require('./partnerships');
const {
  ticketCommands,
  handleTicketInteractions
} = require('./tickets');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel, Partials.Message]
});

const allCommands = [...partnerCommands, ...ticketCommands];

async function registerSlashCommands() {
  const token = process.env.DISCORD_TOKEN || config.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID || config.CLIENT_ID || client.user?.id;
  if (!token || !clientId) {
    console.warn('Skipping slash command registration: missing DISCORD_TOKEN or CLIENT_ID.');
    return;
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const body = allCommands.map(cmd => cmd.toJSON());

  try {
    if (config.GUILD_ID && config.GUILD_ID !== 'YOUR_GUILD_ID') {
      await rest.put(Routes.applicationGuildCommands(clientId, config.GUILD_ID), { body });
      console.log(`Registered ${body.length} guild slash commands.`);
    } else {
      await rest.put(Routes.applicationCommands(clientId), { body });
      console.log(`Registered ${body.length} global slash commands.`);
    }
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  await registerSlashCommands();
});

client.on('messageCreate', async (message) => {
  await handlePartnerMessage(message);
});

client.on('interactionCreate', async (interaction) => {
  const isPartnerInteraction =
    (interaction.isChatInputCommand() &&
      ['partner', 'partnerlist', 'partnerremove', 'partnerrequirements'].includes(interaction.commandName)) ||
    (interaction.isButton() &&
      [
        'partner_approve',
        'partner_reject',
        'partner_close_request',
        'partner_member_confirm_close',
        'partner_member_keep_open'
      ].includes(interaction.customId));

  if (isPartnerInteraction) {
    return handlePartnerInteractions(interaction, client);
  }

  return handleTicketInteractions(interaction);
});

client.login(process.env.DISCORD_TOKEN || config.DISCORD_TOKEN);
