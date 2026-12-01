require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
  ChannelType,
} = require('discord.js');
const Tesseract = require('tesseract.js');

// Your partnership configuration
const CONFIG = {
  staffRoleId: process.env.STAFF_ROLE_ID || '',
  partnerManagerRoleId: process.env.PARTNER_MANAGER_ROLE_ID || '',
  partnerChannelId: '1572210624811761785',
  ourAdText: 'Join Our Server! https://discord.gg/yourinvite',
  ourAdKeyword: 'yourinvite',
  requiredPing: '@everyone',
  weWillPing: 'No ping',
};

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message],
});

// state: 'WAITING_FOR_AD' | 'WAITING_FOR_PROOF' | 'PENDING_REVIEW' | 'DECIDED'
const ticketStates = new Map();

function buildCloseTicketRow(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('close_ticket_btn')
      .setLabel('Close Ticket')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildReviewRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('approve_partner_btn')
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('deny_partner_btn')
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildCloseConfirmRow(requesterId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`confirm_close_${requesterId}`)
      .setLabel('Confirm Close')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('cancel_close_btn')
      .setLabel('Keep Open')
      .setStyle(ButtonStyle.Secondary)
  );
}

async function postPartnerAd(guild, state, approverId) {
  if (!CONFIG.partnerChannelId || !state?.partnerAd) return { posted: false };

  const targetChannel =
    guild.channels.cache.get(CONFIG.partnerChannelId) ||
    (await guild.channels.fetch(CONFIG.partnerChannelId).catch(() => null));

  if (!targetChannel || !targetChannel.isTextBased()) {
    return { posted: false, error: 'Partner channel not found or not a text channel.' };
  }

  const pingPrefix =
    CONFIG.weWillPing && CONFIG.weWillPing.toLowerCase() !== 'no ping'
      ? `${CONFIG.weWillPing}\n`
      : '';

  const partnerEmbed = new EmbedBuilder()
    .setColor('#2ECC71')
    .setTitle('🤝 New Server Partnership')
    .setDescription(state.partnerAd)
    .addFields(
      {
        name: '👤 Partner',
        value: state.partnerUserId ? `<@${state.partnerUserId}>` : 'Unknown',
        inline: true,
      },
      {
        name: '🛡️ Approved By',
        value: `<@${approverId}>`,
        inline: true,
      }
    )
    .setTimestamp();

  await targetChannel.send({
    content: pingPrefix.trim() || undefined,
    embeds: [partnerEmbed],
  });

  return { posted: true };
}

// New partnership ticket channel created
client.on('channelCreate', async (channel) => {
  if (channel.type !== ChannelType.GuildText) return;
  if (!channel.name.startsWith('partnership-')) return;

  ticketStates.set(channel.id, {
    stage: 'WAITING_FOR_AD',
    partnerUserId: null,
    partnerAd: null,
    proofUrl: null,
    ocrText: '',
    pingFound: false,
    adFound: false,
  });

  const welcomeEmbed = new EmbedBuilder()
    .setColor('#F5A623')
    .setTitle('🎟️ Partnership Ticket')
    .setDescription(
      'Welcome! Please **send your server advertisement** in this channel to begin.\n\n' +
      'Once you send your ad, I will send **our ad**, **what we will ping**, **what you should ping**, and ask for **proof**.'
    )
    .setTimestamp();

  await channel.send({
    embeds: [welcomeEmbed],
    components: [buildCloseTicketRow(true)],
  });
});

// Messages inside partnership ticket channels
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (!message.channel.name || !message.channel.name.startsWith('partnership-')) return;

  let state = ticketStates.get(message.channel.id);
  if (!state) {
    state = { stage: 'WAITING_FOR_AD', partnerUserId: message.author.id };
    ticketStates.set(message.channel.id, state);
  }

  // Step 1: Partner sends their ad
  if (state.stage === 'WAITING_FOR_AD' && message.content.trim().length > 0) {
    state.partnerUserId = message.author.id;
    state.partnerAd = message.content.trim();
    state.stage = 'WAITING_FOR_PROOF';

    const ourAdEmbed = new EmbedBuilder()
      .setColor('#2B6CB0')
      .setTitle('📢 Our Advertisement & Ping Rules')
      .addFields(
        { name: '📝 Our Ad', value: CONFIG.ourAdText },
        { name: '📣 We Will Ping', value: CONFIG.weWillPing },
        { name: '📌 You Should Ping', value: CONFIG.requiredPing }
      );

    const proofEmbed = new EmbedBuilder()
      .setColor('#F5A623')
      .setTitle('📸 Send Proof Screenshot')
      .setDescription(
        `Please post **our ad** in your partner channel using **${CONFIG.requiredPing}**, ` +
        'then **upload a full screenshot here** as proof.\n\n' +
        '🔍 **Verification:** I will scan your screenshot for the required ping and our advertisement before sending it to staff.'
      );

    await message.channel.send({ embeds: [ourAdEmbed, proofEmbed] });
    return;
  }

  // Step 2: Partner uploads proof screenshot
  if (state.stage === 'WAITING_FOR_PROOF' && message.attachments.size > 0) {
    const attachment = message.attachments.find((att) =>
      att.contentType && att.contentType.startsWith('image/')
    );
    if (!attachment) return;

    const scanningMsg = await message.channel.send('🔍 Scanning screenshot proof...');

    try {
      const { data } = await Tesseract.recognize(attachment.url, 'eng');
      const rawText = data.text || '';
      const normalized = rawText.toLowerCase();

      const requiredPing = CONFIG.requiredPing.toLowerCase();
      const pingFound =
        normalized.includes(requiredPing) ||
        normalized.includes(requiredPing.replace('@', ''));

      const adKeyword = CONFIG.ourAdKeyword.toLowerCase();
      const adFound = adKeyword ? normalized.includes(adKeyword) : true;

      state.proofUrl = attachment.url;
      state.ocrText = rawText.trim().slice(0, 800);
      state.pingFound = pingFound;
      state.adFound = adFound;
      state.stage = 'PENDING_REVIEW';

      await scanningMsg.delete().catch(() => {});

      const staffPing = CONFIG.staffRoleId ? `<@&${CONFIG.staffRoleId}>` : '@here';
      const reviewEmbed = new EmbedBuilder()
        .setColor(pingFound && adFound ? '#2ECC71' : '#E67E22')
        .setTitle('🛡️ Partnership Proof Scan & Staff Review')
        .addFields(
          { name: '👤 Player', value: `<@${message.author.id}>`, inline: true },
          {
            name: '📌 Required Ping Detected',
            value: pingFound ? `✅ Yes (${CONFIG.requiredPing})` : `❌ No (Expected ${CONFIG.requiredPing})`,
            inline: true,
          },
          {
            name: '📝 Ad Match Detected',
            value: adFound ? '✅ Yes' : '⚠️ Check manually',
            inline: true,
          },
          {
            name: '📄 Partner Ad Submitted',
            value: state.partnerAd ? state.partnerAd.slice(0, 1000) : 'N/A',
          },
          {
            name: '🔎 OCR Scanned Text',
            value: state.ocrText ? `\`\`\`${state.ocrText}\`\`\`` : '*No readable text detected*',
          }
        )
        .setImage(attachment.url)
        .setTimestamp();

      await message.channel.send({
        content: `${staffPing} <@${message.author.id}> — Proof scanned. Please review below:`,
        embeds: [reviewEmbed],
        components: [buildReviewRow()],
      });
    } catch (err) {
      console.error('OCR Error:', err);
      await scanningMsg.edit('⚠️ Could not read the image automatically. Staff can still review the attachment manually.');
    }
  }
});

// Button interactions: Approve, Deny, Close Ticket, Confirm Close
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;

  const isStaff =
    interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) ||
    (CONFIG.staffRoleId && interaction.member?.roles?.cache?.has(CONFIG.staffRoleId)) ||
    (CONFIG.partnerManagerRoleId &&
      interaction.member?.roles?.cache?.has(CONFIG.partnerManagerRoleId));

  if (interaction.customId === 'approve_partner_btn' || interaction.customId === 'deny_partner_btn') {
    if (!isStaff) {
      return interaction.reply({ content: '❌ Only staff can approve or deny partnerships.', ephemeral: true });
    }

    const approved = interaction.customId === 'approve_partner_btn';
    const state = ticketStates.get(interaction.channel.id) || {};
    state.stage = 'DECIDED';
    ticketStates.set(interaction.channel.id, state);

    const disabledRow = new ActionRowBuilder().addComponents(
      ButtonBuilder.from(interaction.message.components[0].components[0]).setDisabled(true),
      ButtonBuilder.from(interaction.message.components[0].components[1]).setDisabled(true)
    );
    await interaction.update({ components: [disabledRow] });

    let postStatusText = '';
    if (approved) {
      try {
        const result = await postPartnerAd(interaction.guild, state, interaction.user.id);
        postStatusText = result.posted
          ? `\n📢 Posted advertisement to <#${CONFIG.partnerChannelId}>.`
          : `\n⚠️ Could not post to <#${CONFIG.partnerChannelId}> (${result.error || 'missing ad content'}).`;
      } catch (err) {
        console.error('Partner post error:', err);
        postStatusText = `\n⚠️ Failed to post to <#${CONFIG.partnerChannelId}>. Check bot permissions in that channel.`;
      }
    }

    const decisionEmbed = new EmbedBuilder()
      .setColor(approved ? '#2ECC71' : '#E74C3C')
      .setTitle(approved ? '✅ Partnership Approved' : '❌ Partnership Denied')
      .setDescription(
        approved
          ? `Approved by <@${interaction.user.id}>. Your partnership is now complete!${postStatusText}`
          : `Denied by <@${interaction.user.id}>. Check the ping/ad requirements or ask staff for details.`
      )
      .setTimestamp();

    await interaction.channel.send({
      embeds: [decisionEmbed],
      components: [buildCloseTicketRow(false)],
    });
    return;
  }

  if (interaction.customId === 'close_ticket_btn') {
    if (!isStaff) {
      return interaction.reply({ content: '❌ Only staff can initiate closing this ticket.', ephemeral: true });
    }

    const state = ticketStates.get(interaction.channel.id);
    if (state && state.stage !== 'DECIDED') {
      return interaction.reply({
        content: '⚠️ Please **Approve** or **Deny** the partnership first before closing the ticket.',
        ephemeral: true,
      });
    }

    const promptEmbed = new EmbedBuilder()
      .setColor('#F5A623')
      .setTitle('🔒 Close Ticket Request')
      .setDescription(
        `<@${interaction.user.id}> requested to close this ticket.\n` +
        'Please confirm below if you are ready to close this partnership ticket.'
      );

    await interaction.reply({
      embeds: [promptEmbed],
      components: [buildCloseConfirmRow(interaction.user.id)],
    });
    return;
  }

  if (interaction.customId.startsWith('confirm_close_')) {
    await interaction.reply('🔒 Closing ticket in 5 seconds...');
    setTimeout(() => {
      interaction.channel.delete().catch(() => {});
    }, 5000);
    return;
  }

  if (interaction.customId === 'cancel_close_btn') {
    await interaction.update({
      content: '✅ Ticket closure cancelled. Ticket remains open.',
      embeds: [],
      components: [],
    });
  }
});

client.login(process.env.DISCORD_TOKEN);
