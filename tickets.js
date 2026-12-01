const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  AttachmentBuilder
} = require('discord.js');
const db = require('./database');
const config = require('./config');

const ticketCommands = [
  new SlashCommandBuilder()
    .setName('ticketpanel')
    .setDescription('Create or send one of 5 customizable ticket panels (Staff only)')
    .addIntegerOption(opt =>
      opt
        .setName('panel_number')
        .setDescription('Panel slot (1 to 5)')
        .setMinValue(1)
        .setMaxValue(5)
        .setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('title').setDescription('Panel title (e.g., General Support, Billing, Reports)').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('description').setDescription('Panel embed message').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('button_label').setDescription('Button text (e.g., Open Support Ticket)').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('welcome_message').setDescription('Custom message sent inside the opened ticket').setRequired(true)
    )
    .addChannelOption(opt =>
      opt
        .setName('category')
        .setDescription('Category where tickets from this panel open')
        .addChannelTypes(ChannelType.GuildCategory)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('claim')
    .setDescription('Claim the current ticket (Staff only)'),
  new SlashCommandBuilder()
    .setName('close')
    .setDescription('Request to close the current ticket and save a transcript')
];

function isStaff(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    (config.STAFF_ROLE_ID && member.roles.cache.has(config.STAFF_ROLE_ID))
  );
}

function buildTicketCloseConfirmRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_confirm_close_btn')
      .setLabel('Confirm Close')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('ticket_cancel_close_btn')
      .setLabel('Keep Open')
      .setStyle(ButtonStyle.Secondary)
  );
}

async function closeAndTranscript(channel, closedByUser, guild) {
  const ticketData = db.get('tickets', channel.id);
  const fetchedMessages = await channel.messages.fetch({ limit: 100 });
  const ordered = Array.from(fetchedMessages.values()).reverse();

  const lines = ordered.map(m => {
    const time = new Date(m.createdTimestamp).toISOString();
    const attachments = m.attachments.size ? ` [Attachments: ${m.attachments.map(a => a.url).join(', ')}]` : '';
    return `[${time}] ${m.author.tag}: ${m.content || '(embed/attachment)'}${attachments}`;
  });

  const header =
    `=== CREATOR BASE TICKET TRANSCRIPT ===\n` +
    `Channel: #${channel.name}\n` +
    `Opened By: ${ticketData ? `${ticketData.username} (${ticketData.userId})` : 'Unknown'}\n` +
    `Panel: ${ticketData?.panelTitle || 'General'}\n` +
    `Claimed By: ${ticketData?.claimedByTag || 'Unclaimed'}\n` +
    `Closed By: ${closedByUser.tag}\n` +
    `======================================\n\n`;

  const buffer = Buffer.from(header + lines.join('\n'), 'utf8');
  const transcriptFile = new AttachmentBuilder(buffer, { name: `transcript-${channel.name}.txt` });

  const transcriptChannel =
    config.TICKET_TRANSCRIPT_CHANNEL_ID && config.TICKET_TRANSCRIPT_CHANNEL_ID !== 'YOUR_TRANSCRIPTS_CHANNEL_ID'
      ? guild.channels.cache.get(config.TICKET_TRANSCRIPT_CHANNEL_ID)
      : null;

  if (transcriptChannel) {
    const embed = new EmbedBuilder()
      .setTitle('Ticket Closed — Transcript Saved')
      .setColor(0x5865F2)
      .addFields(
        { name: 'Ticket', value: `#${channel.name}`, inline: true },
        { name: 'Opened By', value: ticketData ? `<@${ticketData.userId}>` : 'Unknown', inline: true },
        { name: 'Closed By', value: `${closedByUser}`, inline: true }
      );
    await transcriptChannel.send({ embeds: [embed], files: [transcriptFile] });
  }

  db.delete('tickets', channel.id);
  setTimeout(() => channel.delete().catch(() => {}), 5000);
}

async function handleTicketInteractions(interaction) {
  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;

    if (commandName === 'ticketpanel') {
      if (!isStaff(interaction.member)) {
        return interaction.reply({ content: 'Only staff can create ticket panels.', ephemeral: true });
      }

      const panelNumber = interaction.options.getInteger('panel_number');
      const title = interaction.options.getString('title');
      const description = interaction.options.getString('description');
      const buttonLabel = interaction.options.getString('button_label');
      const welcomeMessage = interaction.options.getString('welcome_message');
      const category = interaction.options.getChannel('category');

      const panelConfig = {
        panelNumber,
        title,
        description,
        buttonLabel,
        welcomeMessage,
        categoryId: category ? category.id : config.TICKET_CATEGORY_ID
      };

      db.set('ticket_panels', `panel_${panelNumber}`, panelConfig);

      const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(description)
        .setColor(0x5865F2)
        .setFooter({ text: `Ticket Panel #${panelNumber}` });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`open_ticket_${panelNumber}`)
          .setLabel(buttonLabel)
          .setStyle(ButtonStyle.Primary)
      );

      await interaction.channel.send({ embeds: [embed], components: [row] });
      return interaction.reply({ content: `Ticket Panel #${panelNumber} deployed!`, ephemeral: true });
    }

    if (commandName === 'claim') {
      if (!isStaff(interaction.member)) {
        return interaction.reply({ content: 'Only staff can claim tickets.', ephemeral: true });
      }
      const ticketData = db.get('tickets', interaction.channel.id);
      if (!ticketData) {
        return interaction.reply({ content: 'This channel is not an active ticket.', ephemeral: true });
      }
      ticketData.claimedBy = interaction.user.id;
      ticketData.claimedByTag = interaction.user.tag;
      db.set('tickets', interaction.channel.id, ticketData);
      return interaction.reply(`Ticket claimed by ${interaction.user}!`);
    }

    if (commandName === 'close') {
      const ticketData = db.get('tickets', interaction.channel.id);
      if (!ticketData) {
        return interaction.reply({ content: 'This channel is not an active ticket.', ephemeral: true });
      }

      const memberMention = ticketData.userId ? `<@${ticketData.userId}>` : '';
      return interaction.reply({
        content: memberMention || undefined,
        embeds: [
          new EmbedBuilder()
            .setTitle('🔒 Close Ticket Request')
            .setColor(0xFEE75C)
            .setDescription(
              `${interaction.user} requested to close this ticket.\n` +
              (ticketData.userId ? `Please confirm below, <@${ticketData.userId}>.` : 'Confirm below to close.')
            )
        ],
        components: [buildTicketCloseConfirmRow()]
      });
    }
  }

  if (interaction.isButton()) {
    if (interaction.customId.startsWith('open_ticket_')) {
      const panelNumber = interaction.customId.replace('open_ticket_', '');
      const panel = db.get('ticket_panels', `panel_${panelNumber}`);
      if (!panel) {
        return interaction.reply({ content: 'This ticket panel is not configured yet.', ephemeral: true });
      }

      await interaction.deferReply({ ephemeral: true });

      const cleanUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
      const overwrites = [
        { id: interaction.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.ReadMessageHistory
          ]
        }
      ];

      if (config.STAFF_ROLE_ID && config.STAFF_ROLE_ID !== 'YOUR_STAFF_ROLE_ID') {
        overwrites.push({
          id: config.STAFF_ROLE_ID,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      const validCategory =
        panel.categoryId && panel.categoryId !== 'YOUR_GENERAL_TICKET_CATEGORY_ID'
          ? panel.categoryId
          : null;

      const channel = await interaction.guild.channels.create({
        name: `ticket-${panelNumber}-${cleanUser}`,
        type: ChannelType.GuildText,
        parent: validCategory,
        permissionOverwrites: overwrites
      });

      db.set('tickets', channel.id, {
        userId: interaction.user.id,
        username: interaction.user.tag,
        panelNumber,
        panelTitle: panel.title,
        claimedBy: null,
        claimedByTag: null,
        createdAt: Date.now()
      });

      const controls = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_claim_btn').setLabel('Claim').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ticket_close_btn').setLabel('Close').setStyle(ButtonStyle.Danger)
      );

      const embed = new EmbedBuilder()
        .setTitle(panel.title)
        .setDescription(panel.welcomeMessage)
        .setColor(0x57F287);

      const staffPing =
        config.STAFF_ROLE_ID && config.STAFF_ROLE_ID !== 'YOUR_STAFF_ROLE_ID'
          ? `<@&${config.STAFF_ROLE_ID}>`
          : '';

      await channel.send({
        content: `${interaction.user} ${staffPing}`.trim(),
        embeds: [embed],
        components: [controls]
      });

      return interaction.editReply(`Ticket created: ${channel}`);
    }

    if (interaction.customId === 'ticket_claim_btn') {
      if (!isStaff(interaction.member)) {
        return interaction.reply({ content: 'Only staff can claim tickets.', ephemeral: true });
      }
      const ticketData = db.get('tickets', interaction.channel.id);
      if (!ticketData) {
        return interaction.reply({ content: 'Ticket data not found.', ephemeral: true });
      }
      ticketData.claimedBy = interaction.user.id;
      ticketData.claimedByTag = interaction.user.tag;
      db.set('tickets', interaction.channel.id, ticketData);
      return interaction.reply(`Ticket claimed by ${interaction.user}!`);
    }

    if (interaction.customId === 'ticket_close_btn') {
      const ticketData = db.get('tickets', interaction.channel.id);
      if (!ticketData) {
        return interaction.reply({ content: 'Ticket data not found.', ephemeral: true });
      }

      return interaction.reply({
        content: ticketData.userId ? `<@${ticketData.userId}>` : undefined,
        embeds: [
          new EmbedBuilder()
            .setTitle('🔒 Close Ticket Request')
            .setColor(0xFEE75C)
            .setDescription(
              `${interaction.user} requested to close this ticket.\n` +
              (ticketData.userId ? `Please confirm below, <@${ticketData.userId}>.` : 'Confirm below to close.')
            )
        ],
        components: [buildTicketCloseConfirmRow()]
      });
    }

    if (interaction.customId === 'ticket_confirm_close_btn') {
      const ticketData = db.get('tickets', interaction.channel.id);
      if (ticketData && interaction.user.id !== ticketData.userId && !isStaff(interaction.member)) {
        return interaction.reply({
          content: 'Only the ticket creator or staff can confirm closing this ticket.',
          ephemeral: true
        });
      }

      await interaction.reply('Saving transcript and closing ticket in 5 seconds...');
      await closeAndTranscript(interaction.channel, interaction.user, interaction.guild);
      return;
    }

    if (interaction.customId === 'ticket_cancel_close_btn') {
      await interaction.update({
        content: '✅ Ticket closure cancelled. Ticket remains open.',
        embeds: [],
        components: []
      });
    }
  }
}

module.exports = { ticketCommands, handleTicketInteractions };
