const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const db = require('./database');
const config = require('./config');

const partnerCommands = [
  new SlashCommandBuilder()
    .setName('partner')
    .setDescription('Submit a partnership request')
    .addStringOption(opt =>
      opt.setName('invite').setDescription('Your Discord server invite link').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('ad').setDescription('Your server advertisement text').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('partnerlist')
    .setDescription('View all approved server partners'),
  new SlashCommandBuilder()
    .setName('partnerremove')
    .setDescription('Remove an approved partner (Staff only)')
    .addStringOption(opt =>
      opt.setName('invite_code').setDescription('Invite code of the partner to remove').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('partnerrequirements')
    .setDescription('View the requirements to partner with us')
];

function isStaff(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    (config.STAFF_ROLE_ID && member.roles.cache.has(config.STAFF_ROLE_ID))
  );
}

async function createPartnershipTicket(guild, user, rawInvite, adText, client) {
  const minMembers = config.MIN_PARTNER_MEMBERS || 25;
  const minAgeDays = config.MIN_ACCOUNT_AGE_DAYS || 7;

  const accountAgeDays = (Date.now() - user.createdTimestamp) / (1000 * 60 * 60 * 24);
  if (accountAgeDays < minAgeDays) {
    return {
      ok: false,
      message: `Anti-Alt Protection: Your account must be at least **${minAgeDays} days** old to submit a partnership.`
    };
  }

  let inviteData;
  try {
    inviteData = await client.fetchInvite(rawInvite);
  } catch {
    return {
      ok: false,
      message: 'Invalid or expired Discord invite link.'
    };
  }

  const memberCount = inviteData.memberCount ?? inviteData.approximateMemberCount ?? 0;
  if (!inviteData.guild || memberCount < minMembers) {
    return {
      ok: false,
      message: `Your server (**${inviteData.guild?.name || 'Unknown'}**) has **${memberCount}** members. Minimum required is **${minMembers}** members.`
    };
  }

  if (db.get('partners', inviteData.code)) {
    return {
      ok: false,
      message: 'That server is already on our approved partner list.'
    };
  }

  const cleanUsername = user.username.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
  const overwrites = [
    {
      id: guild.id,
      deny: [PermissionFlagsBits.ViewChannel]
    },
    {
      id: user.id,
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

  const ticketChannel = await guild.channels.create({
    name: `partnership-${cleanUsername}`,
    type: ChannelType.GuildText,
    parent: config.PARTNER_CATEGORY_ID && config.PARTNER_CATEGORY_ID !== 'YOUR_PARTNER_TICKET_CATEGORY_ID'
      ? config.PARTNER_CATEGORY_ID
      : null,
    permissionOverwrites: overwrites
  });

  db.set('pending_partners', ticketChannel.id, {
    userId: user.id,
    username: user.tag,
    guildName: inviteData.guild.name,
    memberCount,
    inviteCode: inviteData.code,
    adText,
    proofUploaded: false,
    createdAt: Date.now()
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('partner_approve')
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('partner_reject')
      .setLabel('Reject')
      .setStyle(ButtonStyle.Danger)
  );

  const proofEmbed = new EmbedBuilder()
    .setTitle('SEND PROOF')
    .setColor(0xFEE75C)
    .setDescription(
      `Hey ${user}, please upload proof (such as a screenshot) showing our server advertisement posted in **${inviteData.guild.name}**.\n\n` +
      `**Server:** ${inviteData.guild.name}\n` +
      `**Members:** ${memberCount}\n` +
      `**Invite:** discord.gg/${inviteData.code}\n` +
      `**Ad Preview:**\n${adText}`
    );

  const staffPing =
    config.STAFF_ROLE_ID && config.STAFF_ROLE_ID !== 'YOUR_STAFF_ROLE_ID'
      ? `<@&${config.STAFF_ROLE_ID}>`
      : '';

  await ticketChannel.send({
    content: `${user} ${staffPing} **SEND PROOF**`.trim(),
    embeds: [proofEmbed],
    components: [row]
  });

  return {
    ok: true,
    message: `Submission received! Go to ${ticketChannel} and **SEND PROOF**.`
  };
}

async function handlePartnerMessage(message) {
  if (!message.guild || message.author.bot) return;

  // Track if user uploaded proof inside an active partnership ticket
  if (message.channel.name && message.channel.name.startsWith('partnership-')) {
    const pending = db.get('pending_partners', message.channel.id);
    if (pending && message.author.id === pending.userId && message.attachments.size > 0) {
      pending.proofUploaded = true;
      pending.proofUrls = message.attachments.map(att => att.url);
      db.set('pending_partners', message.channel.id, pending);
      await message.reply('Proof received! Staff will review it shortly.');
    }
    return;
  }

  // Auto-delete raw submissions in the dedicated partner submit channel
  if (
    config.PARTNER_SUBMIT_CHANNEL_ID &&
    message.channel.id === config.PARTNER_SUBMIT_CHANNEL_ID
  ) {
    await message.delete().catch(() => {});
    const notice = await message.channel.send(
      `${message.author}, please use \`/partner\` to submit a partnership request.`
    );
    setTimeout(() => notice.delete().catch(() => {}), 6000);
  }
}

async function handlePartnerInteractions(interaction, client) {
  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;

    if (commandName === 'partnerrequirements') {
      const minMembers = config.MIN_PARTNER_MEMBERS || 25;
      const minAgeDays = config.MIN_ACCOUNT_AGE_DAYS || 7;
      const embed = new EmbedBuilder()
        .setTitle('Partnership Requirements')
        .setColor(0x5865F2)
        .setDescription(
          `• **Minimum Members:** ${minMembers}+\n` +
          `• **Account Age:** At least ${minAgeDays} days (Anti-Fake / Anti-Alt)\n` +
          `• **Valid Invite:** Must be active and not expired\n` +
          `• **Proof Required:** Upload proof in your \`partnership-username\` ticket after running \`/partner\``
        );
      return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'partnerlist') {
      const partners = db.getAll('partners');
      const codes = Object.keys(partners);
      if (!codes.length) {
        return interaction.reply({ content: 'No approved partners yet.', ephemeral: true });
      }
      const lines = codes.map((code, idx) => {
        const p = partners[code];
        return `**${idx + 1}.** ${p.serverName} — \`discord.gg/${code}\` (Rep: <@${p.userId}>)`;
      });
      const embed = new EmbedBuilder()
        .setTitle('Approved Partners')
        .setColor(0x57F287)
        .setDescription(lines.join('\n'));
      return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'partnerremove') {
      if (!isStaff(interaction.member)) {
        return interaction.reply({ content: 'Only staff can remove partners.', ephemeral: true });
      }
      const rawCode = interaction.options.getString('invite_code').trim();
      const code = rawCode.replace(/^https?:\/\/(www\.)?discord\.gg\//i, '').split('/')[0];
      const existing = db.get('partners', code);
      if (!existing) {
        return interaction.reply({ content: `No partner found with invite code \`${code}\`.`, ephemeral: true });
      }
      db.delete('partners', code);
      return interaction.reply({ content: `Removed **${existing.serverName}** (\`${code}\`) from the partner list.`, ephemeral: true });
    }

    if (commandName === 'partner') {
      await interaction.deferReply({ ephemeral: true });
      const rawInvite = interaction.options.getString('invite').trim();
      const adText = interaction.options.getString('ad').trim();
      const result = await createPartnershipTicket(interaction.guild, interaction.user, rawInvite, adText, client);
      return interaction.editReply(result.message);
    }
  }

  if (
    interaction.isButton() &&
    (interaction.customId === 'partner_approve' || interaction.customId === 'partner_reject')
  ) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: 'Only staff can approve or reject partnerships.', ephemeral: true });
    }

    const pending = db.get('pending_partners', interaction.channel.id);
    if (!pending) {
      return interaction.reply({ content: 'Partnership ticket data not found.', ephemeral: true });
    }

    const logChannel =
      config.PARTNER_LOG_CHANNEL_ID && config.PARTNER_LOG_CHANNEL_ID !== 'YOUR_PARTNER_LOGS_CHANNEL_ID'
        ? interaction.guild.channels.cache.get(config.PARTNER_LOG_CHANNEL_ID)
        : null;

    if (interaction.customId === 'partner_approve') {
      db.set('partners', pending.inviteCode, {
        serverName: pending.guildName,
        userId: pending.userId,
        memberCount: pending.memberCount,
        adText: pending.adText,
        approvedBy: interaction.user.id,
        approvedAt: Date.now()
      });
      db.delete('pending_partners', interaction.channel.id);

      const showcaseChannel =
        config.PARTNER_SHOWCASE_CHANNEL_ID && config.PARTNER_SHOWCASE_CHANNEL_ID !== 'YOUR_PARTNERS_CHANNEL_ID'
          ? interaction.guild.channels.cache.get(config.PARTNER_SHOWCASE_CHANNEL_ID)
          : null;

      if (showcaseChannel) {
        const partnerEmbed = new EmbedBuilder()
          .setTitle(`Partner: ${pending.guildName}`)
          .setColor(0x57F287)
          .setDescription(pending.adText)
          .addFields(
            { name: 'Invite', value: `https://discord.gg/${pending.inviteCode}`, inline: true },
            { name: 'Representative', value: `<@${pending.userId}>`, inline: true }
          );
        await showcaseChannel.send({ embeds: [partnerEmbed] });
      }

      if (logChannel) {
        const logEmbed = new EmbedBuilder()
          .setTitle('Partnership Approved')
          .setColor(0x57F287)
          .addFields(
            { name: 'Server', value: `${pending.guildName} (${pending.memberCount} members)`, inline: true },
            { name: 'Representative', value: `<@${pending.userId}>`, inline: true },
            { name: 'Staff', value: `${interaction.user}`, inline: true },
            { name: 'Proof Uploaded', value: pending.proofUploaded ? 'Yes' : 'Not detected', inline: true }
          );
        await logChannel.send({ embeds: [logEmbed] });
      }

      await interaction.reply('Partnership **approved**! Closing this ticket in 5 seconds...');
      setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
    }

    if (interaction.customId === 'partner_reject') {
      db.delete('pending_partners', interaction.channel.id);

      if (logChannel) {
        const logEmbed = new EmbedBuilder()
          .setTitle('Partnership Rejected')
          .setColor(0xED4245)
          .addFields(
            { name: 'Server', value: `${pending.guildName} (${pending.memberCount} members)`, inline: true },
            { name: 'Representative', value: `<@${pending.userId}>`, inline: true },
            { name: 'Staff', value: `${interaction.user}`, inline: true }
          );
        await logChannel.send({ embeds: [logEmbed] });
      }

      await interaction.reply('Partnership **rejected**. Closing this ticket in 5 seconds...');
      setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
    }
  }
}

module.exports = {
  partnerCommands,
  handlePartnerInteractions,
  handlePartnerMessage
};
