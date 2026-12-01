const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const Tesseract = require('tesseract.js');
const db = require('./database');
const config = require('./config');

// Partnership ad & ping settings
const PARTNER_SETTINGS = {
  targetChannelId: '1572210624811761785',
  ourAdText: 'Join Our Server! https://discord.gg/yourinvite',
  ourAdKeyword: 'yourinvite',
  requiredPing: '@everyone',
  weWillPing: 'No ping'
};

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

function buildReviewButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('partner_approve')
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('partner_reject')
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildCloseTicketButton(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('partner_close_request')
      .setLabel('Close Ticket')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildMemberCloseConfirmButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('partner_member_confirm_close')
      .setLabel('Confirm Close')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('partner_member_keep_open')
      .setLabel('Keep Open')
      .setStyle(ButtonStyle.Secondary)
  );
}

function buildOurAdAndProofEmbeds(user, guildName, memberCount, inviteCode, adText) {
  const ourAdEmbed = new EmbedBuilder()
    .setTitle('📢 Our Advertisement & Ping Rules')
    .setColor(0x5865F2)
    .addFields(
      { name: '📝 Our Ad', value: PARTNER_SETTINGS.ourAdText },
      { name: '📣 We Will Ping', value: PARTNER_SETTINGS.weWillPing, inline: true },
      { name: '📌 You Should Ping', value: PARTNER_SETTINGS.requiredPing, inline: true }
    );

  const proofEmbed = new EmbedBuilder()
    .setTitle('📸 Send Proof Screenshot')
    .setColor(0xFEE75C)
    .setDescription(
      `Hey ${user}, please post **our ad** in your partner channel using **${PARTNER_SETTINGS.requiredPing}**, then upload a full screenshot here as proof.\n\n` +
      `**Server:** ${guildName || 'Partner Server'}\n` +
      `**Members:** ${memberCount || 'N/A'}\n` +
      (inviteCode ? `**Invite:** discord.gg/${inviteCode}\n` : '') +
      `**Your Ad Preview:**\n${adText}\n\n` +
      `🔍 **Verification:** The bot will scan your screenshot for **${PARTNER_SETTINGS.requiredPing}** and our ad before notifying staff.`
    );

  return [ourAdEmbed, proofEmbed];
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
    stage: 'WAITING_FOR_PROOF',
    proofUploaded: false,
    createdAt: Date.now()
  });

  const ticketHeader = new EmbedBuilder()
    .setTitle('🎟️ Partnership Ticket')
    .setColor(0xF5A623)
    .addFields(
      { name: '🏷️ Ticket', value: ticketChannel.name, inline: true },
      { name: '👤 Creator', value: `${user}`, inline: true }
    )
    .setTimestamp();

  await ticketChannel.send({
    embeds: [ticketHeader],
    components: [buildCloseTicketButton(true)]
  });

  const embeds = buildOurAdAndProofEmbeds(
    user,
    inviteData.guild.name,
    memberCount,
    inviteData.code,
    adText
  );

  await ticketChannel.send({
    content: `${user}`,
    embeds
  });

  return {
    ok: true,
    message: `Submission received! Go to ${ticketChannel} to see our ad and **SEND PROOF**.`
  };
}

async function handlePartnerMessage(message) {
  if (!message.guild || message.author.bot) return;

  // Handle messages inside a partnership- ticket channel
  if (message.channel.name && message.channel.name.startsWith('partnership-')) {
    let pending = db.get('pending_partners', message.channel.id);

    // If a ticket was opened manually without /partner, capture their first text message as their ad
    if (!pending && message.content.trim().length > 0 && !isStaff(message.member)) {
      const inviteMatch = message.content.match(/discord(?:\.gg|app\.com\/invite)\/([a-zA-Z0-9-]+)/i);
      const inviteCode = inviteMatch ? inviteMatch[1] : `manual-${Date.now()}`;

      pending = {
        userId: message.author.id,
        username: message.author.tag,
        guildName: message.author.username,
        memberCount: 0,
        inviteCode,
        adText: message.content.trim(),
        stage: 'WAITING_FOR_PROOF',
        proofUploaded: false,
        createdAt: Date.now()
      };
      db.set('pending_partners', message.channel.id, pending);

      const embeds = buildOurAdAndProofEmbeds(
        message.author,
        pending.guildName,
        pending.memberCount,
        inviteMatch ? inviteMatch[1] : null,
        pending.adText
      );
      await message.channel.send({ embeds });
      return;
    }

    // Scan screenshot proof uploaded by the partner
    if (pending && message.author.id === pending.userId && message.attachments.size > 0) {
      const imageAttachment = message.attachments.find(att =>
        att.contentType && att.contentType.startsWith('image/')
      );
      if (!imageAttachment) return;

      const scanningMsg = await message.channel.send('🔍 Scanning proof screenshot for required ping and our ad...');

      let rawText = '';
      let pingFound = false;
      let adFound = false;

      try {
        const { data } = await Tesseract.recognize(imageAttachment.url, 'eng');
        rawText = (data.text || '').trim();
        const normalized = rawText.toLowerCase();

        const reqPing = PARTNER_SETTINGS.requiredPing.toLowerCase();
        pingFound =
          normalized.includes(reqPing) ||
          normalized.includes(reqPing.replace('@', ''));

        const keyword = PARTNER_SETTINGS.ourAdKeyword.toLowerCase();
        adFound = keyword ? normalized.includes(keyword) : true;
      } catch (err) {
        console.error('OCR scan error:', err);
      }

      pending.proofUploaded = true;
      pending.proofUrls = message.attachments.map(att => att.url);
      pending.pingFound = pingFound;
      pending.adFound = adFound;
      pending.stage = 'PENDING_REVIEW';
      db.set('pending_partners', message.channel.id, pending);

      await scanningMsg.delete().catch(() => {});

      const staffPing =
        config.STAFF_ROLE_ID && config.STAFF_ROLE_ID !== 'YOUR_STAFF_ROLE_ID'
          ? `<@&${config.STAFF_ROLE_ID}>`
          : '@here';

      const reviewEmbed = new EmbedBuilder()
        .setTitle('🛡️ Proof Scanned — Staff Review')
        .setColor(pingFound && adFound ? 0x57F287 : 0xFEE75C)
        .addFields(
          { name: '👤 Player', value: `<@${pending.userId}>`, inline: true },
          {
            name: '📌 Required Ping Check',
            value: pingFound
              ? `✅ Detected (${PARTNER_SETTINGS.requiredPing})`
              : `❌ Not detected (Expected ${PARTNER_SETTINGS.requiredPing})`,
            inline: true
          },
          {
            name: '📝 Our Ad Check',
            value: adFound ? '✅ Detected' : '⚠️ Verify manually',
            inline: true
          },
          {
            name: '🔎 Scanned Text',
            value: rawText ? `\`\`\`${rawText.slice(0, 700)}\`\`\`` : '*No readable text detected*'
          }
        )
        .setImage(imageAttachment.url)
        .setTimestamp();

      await message.channel.send({
        content: `${staffPing} <@${pending.userId}> Proof scanned! Staff, please **Approve** or **Deny**:`,
        embeds: [reviewEmbed],
        components: [buildReviewButtons()]
      });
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
          `• **Ping Requirement:** You ping **${PARTNER_SETTINGS.requiredPing}** | We ping **${PARTNER_SETTINGS.weWillPing}**\n` +
          `• **Proof Required:** Upload a screenshot in your \`partnership-username\` ticket after running \`/partner\``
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

  if (!interaction.isButton()) return;

  // Staff Approve or Deny button
  if (interaction.customId === 'partner_approve' || interaction.customId === 'partner_reject') {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: 'Only staff can approve or deny partnerships.', ephemeral: true });
    }

    const pending = db.get('pending_partners', interaction.channel.id);
    if (!pending) {
      return interaction.reply({ content: 'Partnership ticket data not found.', ephemeral: true });
    }

    const logChannel =
      config.PARTNER_LOG_CHANNEL_ID && config.PARTNER_LOG_CHANNEL_ID !== 'YOUR_PARTNER_LOGS_CHANNEL_ID'
        ? interaction.guild.channels.cache.get(config.PARTNER_LOG_CHANNEL_ID)
        : null;

    // Disable Approve/Deny buttons
    const disabledReviewRow = new ActionRowBuilder().addComponents(
      ButtonBuilder.from(interaction.message.components[0].components[0]).setDisabled(true),
      ButtonBuilder.from(interaction.message.components[0].components[1]).setDisabled(true)
    );
    await interaction.update({ components: [disabledReviewRow] });

    if (interaction.customId === 'partner_approve') {
      db.set('partners', pending.inviteCode, {
        serverName: pending.guildName,
        userId: pending.userId,
        memberCount: pending.memberCount,
        adText: pending.adText,
        approvedBy: interaction.user.id,
        approvedAt: Date.now()
      });

      pending.stage = 'DECIDED';
      pending.decision = 'APPROVED';
      db.set('pending_partners', interaction.channel.id, pending);

      // Post partner ad to channel 1572210624811761785
      const targetChannel =
        interaction.guild.channels.cache.get(PARTNER_SETTINGS.targetChannelId) ||
        (await interaction.guild.channels.fetch(PARTNER_SETTINGS.targetChannelId).catch(() => null));

      if (targetChannel && targetChannel.isTextBased()) {
        const pingContent =
          PARTNER_SETTINGS.weWillPing && PARTNER_SETTINGS.weWillPing.toLowerCase() !== 'no ping'
            ? PARTNER_SETTINGS.weWillPing
            : undefined;

        const partnerAdEmbed = new EmbedBuilder()
          .setTitle(`🤝 Partner: ${pending.guildName}`)
          .setColor(0x57F287)
          .setDescription(pending.adText)
          .addFields(
            { name: 'Representative', value: `<@${pending.userId}>`, inline: true },
            { name: 'Approved By', value: `${interaction.user}`, inline: true }
          )
          .setTimestamp();

        await targetChannel.send({
          content: pingContent,
          embeds: [partnerAdEmbed]
        });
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

      const approvedEmbed = new EmbedBuilder()
        .setTitle('✅ Partnership Approved')
        .setColor(0x57F287)
        .setDescription(
          `<@${pending.userId}>\n\n` +
          `Partnership approved by ${interaction.user}.\n` +
          `📢 Advertisement posted in <#${PARTNER_SETTINGS.targetChannelId}>.`
        )
        .addFields(
          { name: '🏷️ Partner Server', value: pending.guildName, inline: true },
          { name: '👥 Members', value: `${pending.memberCount}`, inline: true },
          { name: '📣 We Will Ping', value: PARTNER_SETTINGS.weWillPing, inline: true },
          { name: '📌 They Should Ping', value: PARTNER_SETTINGS.requiredPing, inline: true }
        );

      await interaction.channel.send({
        embeds: [approvedEmbed],
        components: [buildCloseTicketButton(false)]
      });
      return;
    }

    if (interaction.customId === 'partner_reject') {
      pending.stage = 'DECIDED';
      pending.decision = 'DENIED';
      db.set('pending_partners', interaction.channel.id, pending);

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

      const deniedEmbed = new EmbedBuilder()
        .setTitle('❌ Partnership Denied')
        .setColor(0xED4245)
        .setDescription(
          `<@${pending.userId}>\n\n` +
          `Partnership denied by ${interaction.user}.`
        );

      await interaction.channel.send({
        embeds: [deniedEmbed],
        components: [buildCloseTicketButton(false)]
      });
      return;
    }
  }

  // Staff clicks "Close Ticket" -> requests confirmation from the member
  if (interaction.customId === 'partner_close_request') {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: 'Only staff can request closing this ticket.', ephemeral: true });
    }

    const pending = db.get('pending_partners', interaction.channel.id);
    if (!pending || pending.stage !== 'DECIDED') {
      return interaction.reply({
        content: 'Please **Approve** or **Deny** the partnership first before closing this ticket.',
        ephemeral: true
      });
    }

    const confirmEmbed = new EmbedBuilder()
      .setTitle('🔒 Close Ticket Request')
      .setColor(0xFEE75C)
      .setDescription(
        `Hey <@${pending.userId}>, ${interaction.user} has requested to close this partnership ticket.\n\n` +
        'Click **Confirm Close** below when you are ready for the channel to be closed.'
      );

    await interaction.reply({
      content: `<@${pending.userId}>`,
      embeds: [confirmEmbed],
      components: [buildMemberCloseConfirmButtons()]
    });
    return;
  }

  // Member confirms closing the ticket
  if (interaction.customId === 'partner_member_confirm_close') {
    const pending = db.get('pending_partners', interaction.channel.id);
    if (pending && interaction.user.id !== pending.userId && !isStaff(interaction.member)) {
      return interaction.reply({
        content: 'Only the ticket creator can confirm closing this ticket.',
        ephemeral: true
      });
    }

    db.delete('pending_partners', interaction.channel.id);
    await interaction.reply('🔒 Ticket confirmed closed. Deleting channel in 5 seconds...');
    setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
    return;
  }

  // Member chooses to keep ticket open
  if (interaction.customId === 'partner_member_keep_open') {
    const pending = db.get('pending_partners', interaction.channel.id);
    if (pending && interaction.user.id !== pending.userId && !isStaff(interaction.member)) {
      return interaction.reply({
        content: 'Only the ticket creator can respond to this request.',
        ephemeral: true
      });
    }

    await interaction.update({
      content: '✅ Ticket will remain open.',
      embeds: [],
      components: []
    });
  }
}

module.exports = {
  partnerCommands,
  handlePartnerInteractions,
  handlePartnerMessage
};
