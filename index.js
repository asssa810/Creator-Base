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

// New partnership ticket channel created
client.on('channelCreate', async (channel) => {
  if (channel.type !== ChannelType.GuildText) return;
  if (!channel.name.startsWith('partnership-')) return;

  ticketStates.set(channel.id, {
    stage: 'WAITING_FOR_AD',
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
    state = { stage: 'WAITING_FOR_AD' };
    ticketStates.set(message.channel.id, state);
  }

  // Step 1: Partner sends their ad
  if (state.stage === 'WAITING_FOR_AD' && message.content.trim().length > 0) {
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
            value: adFound ? '✅ Yes' : '
