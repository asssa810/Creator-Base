require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');

const config = require('./config');
const { partnerCommands, handlePartnerInteractions, handlePartnerMessage } = require('./partnerships');
const { ticketCommands, handleTicketInteractions } = require('./tickets');
const {
  communityCommands,
  cacheGuildInvites,
  handleMemberJoinInvites,
  handleMemberLeaveInvites,
  handleBoosterUpdate,
  handleCustomMessageCommand,
  handleCommunityInteractions
} = require('./community');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites
  ]
});

const modCommands = [
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the server (Staff/Managers only)')
    .addUserOption(opt => opt.setName('target').setDescription('Member to ban').setRequired(true))
    .addStringOption(opt => opt.setName('reason').setDescription('Reason for ban')),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server (Staff/Managers only)')
    .addUserOption(opt => opt.setName('target').setDescription('Member to kick').setRequired(true))
    .addStringOption(opt => opt.setName('reason').setDescription('Reason for kick')),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout a member (Staff/Managers only)')
    .addUserOption(opt => opt.setName('target').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption(opt => opt.setName('duration').setDescription('Duration in minutes').setMinValue(1).setRequired(true))
    .addStringOption(opt => opt.setName('reason').setDescription('Reason for timeout'))
];

const allCommands = [
  ...modCommands,
  ...partnerCommands,
  ...ticketCommands,
  ...communityCommands
].map(cmd => cmd.toJSON());

function canModerate(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    (config.MANAGER_ROLE_ID && member.roles.cache.has(config.MANAGER_ROLE_ID)) ||
    (config.STAFF_ROLE_ID && member.roles.cache.has(config.STAFF_ROLE_ID))
  );
}

client.once('ready', async () => {
  console.log(`Creator Base online as ${client.user.tag}`);

  for (const [, guild] of client.guilds.cache) {
    await cacheGuildInvites(guild);
  }

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(client.user.id), { body: allCommands });
    console.log('Registered all Creator Base slash commands.');
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
});

client.on('guildCreate', async guild => {
  await cacheGuildInvites(guild);
});

client.on('guildMemberAdd', async member => {
  await handleMemberJoinInvites(member);
});

client.on('guildMemberRemove', async member => {
  await handleMemberLeaveInvites(member);
});

client.on('guildMemberUpdate', async (oldMember, newMember) => {
  await handleBoosterUpdate(oldMember, newMember);
});

client.on('messageCreate', async message => {
  await handlePartnerMessage(message, client);
  await handleCustomMessageCommand(message);
});

client.on('interactionCreate', async interaction => {
  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;

    if (commandName === 'ban' || commandName === 'kick' || commandName === 'timeout') {
      if (!canModerate(interaction.member)) {
        return interaction.reply({ content: 'You do not have permission to use moderation commands.', ephemeral: true });
      }

      const targetUser = interaction.options.getUser('target');
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

      if (!targetMember) {
        return interaction.reply({ content: 'User is not in this server.', ephemeral: true });
      }

      if (commandName === 'ban') {
        if (!targetMember.bannable) return interaction.reply({ content: 'I cannot ban this user.', ephemeral: true });
        await targetMember.ban({ reason });
        const embed = new EmbedBuilder()
          .setTitle('Member Banned')
          .setColor(0xED4245)
          .addFields(
            { name: 'User', value: `${targetUser.tag}`, inline: true },
            { name: 'Moderator', value: `${interaction.user}`, inline: true },
            { name: 'Reason', value: reason }
          );
        return interaction.reply({ embeds: [embed] });
      }

      if (commandName === 'kick') {
        if (!targetMember.kickable) return interaction.reply({ content: 'I cannot kick this user.', ephemeral: true });
        await targetMember.kick(reason);
        const embed = new EmbedBuilder()
          .setTitle('Member Kicked')
          .setColor(0xFEE75C)
          .addFields(
            { name: 'User', value: `${targetUser.tag}`, inline: true },
            { name: 'Moderator', value: `${interaction.user}`, inline: true },
            { name: 'Reason', value: reason }
          );
        return interaction.reply({ embeds: [embed] });
      }

      if (commandName === 'timeout') {
        const duration = interaction.options.getInteger('duration');
        if (!targetMember.moderatable) return interaction.reply({ content: 'I cannot timeout this user.', ephemeral: true });
        await targetMember.timeout(duration * 60 * 1000, reason);
        const embed = new EmbedBuilder()
          .setTitle('Member Timed Out')
          .setColor(0xF1C40F)
          .addFields(
            { name: 'User', value: `${targetUser.tag}`, inline: true },
            { name: 'Duration', value: `${duration} minute(s)`, inline: true },
            { name: 'Reason', value: reason }
          );
        return interaction.reply({ embeds: [embed] });
      }
    }
  }

  await handlePartnerInteractions(interaction, client);
  await handleTicketInteractions(interaction);
  await handleCommunityInteractions(interaction);
});

client.login(process.env.DISCORD_TOKEN);
