// index.js
require('dotenv').config();
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, Events, PermissionsBitField } = require('discord.js');
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.token;
if (!TOKEN) {
  console.error('❌ ضع المتغير token في ملف .env أو ضمن متغيرات البيئة للاستضافة (اسم المتغير: token)');
  process.exit(1);
}

const DATA_FILE = path.join(__dirname, 'data.json');
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({ guilds: {} }, null, 2), 'utf8');

function readData(){ return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); }
function writeData(d){ fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2), 'utf8'); }

// Prepare slash commands
const commands = [
  new SlashCommandBuilder().setName('room_adds').setDescription('حدد روم المراجعة لطلبات الإعلانات').addChannelOption(opt=>opt.setName('channel').setDescription('قناة المراجعة').setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName('new_adds').setDescription('أضف/حدّث إعلانات بصيغة "اسم:سعر" (متعدد)').addStringOption(opt=>opt.setName('ads').setDescription('مثال: اعلان السوبر:10000 اعلان الكنج:5000').setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName('list_adds').setDescription('عرض الإعلانات المُخزّنة في هذا السيرفر').toJSON(),
];

const rest = new REST({ version: '10' }).setToken(TOKEN);
(async () => {
  try {
    console.log('⏳ Registering application commands (global)...');
    // register global commands; may take minutes to propagate
    // get application id
    const app = await rest.get(Routes.oauth2CurrentApplication());
    const appId = app?.id;
    if (!appId) throw new Error('Cannot determine application id.');
    await rest.put(Routes.applicationCommands(appId), { body: commands });
    console.log('✅ Commands registered (global).');
  } catch (e) {
    console.error('Failed to register commands:', e);
  }
})();

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once('ready', () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const guildId = interaction.guildId;
      const data = readData();
      if (!data.guilds[guildId]) data.guilds[guildId] = { ads: [], reviewChannel: null, postedMessageId: null };

      // /room_adds
      if (interaction.commandName === 'room_adds') {
        if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
          return interaction.reply({ content: '❌ يلزمك صلاحية Manage Guild أو Administrator لتغيير روم المراجعة.', ephemeral: true });
        }
        const channel = interaction.options.getChannel('channel', true);
        data.guilds[guildId].reviewChannel = channel.id;
        writeData(data);
        return interaction.reply({ content: `✅ تم تعيين روم المراجعة إلى <#${channel.id}>`, ephemeral: true });
      }

      // /new_adds
      if (interaction.commandName === 'new_adds') {
        if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
          return interaction.reply({ content: '❌ يلزمك صلاحية Manage Guild أو Administrator لإضافة الإعلانات.', ephemeral: true });
        }
        const raw = interaction.options.getString('ads', true);
        const regex = /([^:]+):\s*([0-9]+)/g;
        const matches = [];
        let m;
        while ((m = regex.exec(raw)) !== null) {
          const name = m[1].trim();
          const price = m[2].trim();
          if (name && price) matches.push({ name, price });
        }
        if (matches.length === 0) {
          return interaction.reply({ content: '❌ لم أجد أزواج "اسم:سعر". تأكد من التنسيق مثل: `اعلان السوبر:10000 اعلان الكنج:5000`', ephemeral: true });
        }
        data.guilds[guildId].ads = matches;
        writeData(data);

        const embed = new EmbedBuilder()
          .setTitle('اختر إعلانك المفضل')
          .setDescription('اختر إعلان من القائمة أدناه لإرسال طلب إعلان\n\nبعد الاختيار افتح نموذج واملأ الوصف والمعلومات المطلوبة.')
          .setTimestamp();

        const options = matches.slice(0, 25).map((a, i) => ({
          label: a.name.length > 100 ? a.name.slice(0, 97) + '...' : a.name,
          description: `السعر: ${a.price}`,
          value: `${i}`
        }));

        const row = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`select_add_${guildId}`)
            .setPlaceholder('اختر إعلان...')
            .addOptions(options)
        );

        let postedId = data.guilds[guildId].postedMessageId;
        if (postedId) {
          try {
            const msg = await interaction.channel.messages.fetch(postedId);
            await msg.edit({ embeds: [embed], components: [row] });
            await interaction.reply({ content: '✅ تم تحديث قائمة الإعلانات ونشرت في هذه القناه (تم تحديث الرسالة السابقة).', ephemeral: true });
            return;
          } catch { /* send new if fetch failed */ }
        }

        const sent = await interaction.channel.send({ embeds: [embed], components: [row] });
        data.guilds[guildId].postedMessageId = sent.id;
        writeData(data);
        return interaction.reply({ content: '✅ تم حفظ الإعلانات ونشرت رسالة قائمة الإعلانات.', ephemeral: true });
      }

      // /list_adds
      if (interaction.commandName === 'list_adds') {
        const ads = data.guilds[guildId]?.ads || [];
        if (ads.length === 0) return interaction.reply({ content: 'لا يوجد إعلانات مخزنة حالياً.', ephemeral: true });
        const lines = ads.map(a => `• **${a.name}** — السعر: ${a.price}`);
        return interaction.reply({ content: `قائمة الإعلانات:\n\n${lines.join('\n')}`, ephemeral: true });
      }
    }

    // select menu
    if (interaction.isStringSelectMenu()) {
      if (!interaction.customId.startsWith('select_add_')) return;
      const guildId = interaction.guildId;
      const data = readData();
      const ads = data.guilds[guildId]?.ads || [];
      const idx = parseInt(interaction.values[0], 10);
      const ad = ads[idx];
      if (!ad) return interaction.reply({ content: 'حدث خطأ: الإعلان غير موجود.', ephemeral: true });

      const embed = new EmbedBuilder()
        .setTitle(`${ad.name}`)
        .setDescription(`السعر: ${ad.price}\n\n**الرجاء التحويل لبحر يوزر .899**\nبعد التحويل اضغط "طلب الإعلان" وأدخل الوصف والمعلومات.`)
        .setTimestamp();

      const button = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`open_modal_${guildId}_${idx}`)
          .setLabel('طلب الإعلان')
          .setStyle(ButtonStyle.Primary)
      );

      return interaction.reply({ embeds: [embed], components: [button], ephemeral: true });
    }

    // open modal button
    if (interaction.isButton() && interaction.customId.startsWith('open_modal_')) {
      const parts = interaction.customId.split('_');
      const guildId = parts[2];
      const idx = parseInt(parts[3], 10);
      const data = readData();
      const ad = data.guilds[guildId]?.ads?.[idx];
      if (!ad) return interaction.reply({ content: 'خطأ: الإعلان غير موجود.', ephemeral: true });

      const modal = new ModalBuilder()
        .setCustomId(`submit_ad_${guildId}_${idx}_${interaction.user.id}_${Date.now()}`)
        .setTitle(`طلب إعلان — ${ad.name}`);

      const inputDesc = new TextInputBuilder()
        .setCustomId('desc')
        .setLabel('وصف الإعلان (ماذا تريده أن يظهر؟)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setPlaceholder('أدخل وصف الإعلان — مثال: رابط + نص + هاشتاق');

      const inputInfo = new TextInputBuilder()
        .setCustomId('info')
        .setLabel('معلومات إضافية (مثل: عدد الجيف أوايز، ملاحظات)')
        .setRequired(false)
        .setStyle(TextInputStyle.Short);

      const row1 = new ActionRowBuilder().addComponents(inputDesc);
      const row2 = new ActionRowBuilder().addComponents(inputInfo);
      modal.addComponents(row1, row2);

      await interaction.showModal(modal);
      return;
    }

    // modal submit
    if (interaction.isModalSubmit() && interaction.customId.startsWith('submit_ad_')) {
      const parts = interaction.customId.split('_');
      const guildId = parts[2];
      const idx = parseInt(parts[3], 10);
      const requestUserId = parts[4];
      const data = readData();
      const ad = data.guilds[guildId]?.ads?.[idx];
      if (!ad) return interaction.reply({ content: 'خطأ: الإعلان غير موجود.', ephemeral: true });

      const desc = interaction.fields.getTextInputValue('desc');
      const info = interaction.fields.getTextInputValue('info') || 'لا توجد معلومات إضافية';

      const reviewEmbed = new EmbedBuilder()
        .setTitle(`طلب إعلان — ${ad.name}`)
        .setDescription(desc)
        .addFields(
          { name: 'السعر', value: `${ad.price}`, inline: true },
          { name: 'مقدّم الطلب', value: `<@${requestUserId}>`, inline: true },
          { name: 'معلومات إضافية', value: info }
        )
        .setFooter({ text: `طلب مقدم بواسطة ${requestUserId}` })
        .setTimestamp();

      const approveBtn = new ButtonBuilder().setCustomId(`approve_${guildId}_${requestUserId}_${Date.now()}`).setLabel('موافق ✅').setStyle(ButtonStyle.Success);
      const rejectBtn = new ButtonBuilder().setCustomId(`reject_${guildId}_${requestUserId}_${Date.now()}`).setLabel('رفض ❌').setStyle(ButtonStyle.Danger);
      const row = new ActionRowBuilder().addComponents(approveBtn, rejectBtn);

      const reviewChannelId = data.guilds[guildId]?.reviewChannel;
      if (!reviewChannelId) {
        await interaction.reply({ content: '⚠️ لم يتم تحديد روم المراجعة بعد. اطلب من الأدمن تشغيل الأمر /room_adds أولاً.', ephemeral: true });
        return;
      }

      const reviewChannel = await client.channels.fetch(reviewChannelId).catch(()=>null);
      if (!reviewChannel) {
        await interaction.reply({ content: '⚠️ روم المراجعة غير موجود أو لم أتمكن من الوصول إليه. تأكد من أن البوت لديه صلاحية إرسال الرسائل هناك.', ephemeral: true });
        return;
      }

      const posted = await reviewChannel.send({ embeds: [reviewEmbed], components: [row] });

      await interaction.reply({ content: '✅ تم إرسال طلب إعلانك للمراجعة. انتظر الموافقة. شكراً لك!', ephemeral: true });

      if (!data.guilds[guildId].submissions) data.guilds[guildId].submissions = [];
      data.guilds[guildId].submissions.push({
        id: `${requestUserId}_${Date.now()}`,
        userId: requestUserId,
        adName: ad.name,
        price: ad.price,
        desc,
        info,
        reviewMessageId: posted.id,
        status: 'pending'
      });
      writeData(data);

      return;
    }

    // approve/reject
    if (interaction.isButton() && (interaction.customId.startsWith('approve_') || interaction.customId.startsWith('reject_'))) {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator) && !interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return interaction.reply({ content: '❌ أنت لا تملك صلاحية قبول/رفض الإعلانات.', ephemeral: true });
      }

      const parts = interaction.customId.split('_');
      const action = parts[0];
      const guildId = parts[1];
      const requestUserId = parts[2];

      const data = readData();
      if (action === 'approve') {
        try {
          const user = await client.users.fetch(requestUserId);
          await user.send({ content: `✅ تم موافقة إعلانك!\nسيتم نشر الإعلان الآن أو التعامل معه.\n\nمحتوى إعلانك:` });
          const embed = interaction.message.embeds[0];
          if (embed) await user.send({ embeds: [embed] });
        } catch (e) {
          console.warn('لم أتمكن من ارسال DM للطالب:', e.message);
        }

        const newEmbed = EmbedBuilder.from(interaction.message.embeds[0] || new EmbedBuilder())
          .setColor(0x00FF00)
          .setFooter({ text: `تمت الموافقة من ${interaction.user.tag}` })
          .setTimestamp();

        await interaction.update({ embeds: [newEmbed], components: [] });

        if (data.guilds[guildId]?.submissions) {
          const s = data.guilds[guildId].submissions.find(x => x.reviewMessageId === interaction.message.id);
          if (s) { s.status = 'approved'; writeData(data); }
        }

        return;
      } else {
        try {
          const user = await client.users.fetch(requestUserId);
          await user.send({ content: `❌ تم رفض إعلانك. ستعود لك أموالك قريباً.\nيمكنك تعديل وصفك وإعادة المحاولة.` });
          const embed = interaction.message.embeds[0];
          if (embed) await user.send({ embeds: [embed] });
        } catch (e) {
          console.warn('لم أتمكن من ارسال DM للطالب:', e.message);
        }

        const newEmbed = EmbedBuilder.from(interaction.message.embeds[0] || new EmbedBuilder())
          .setColor(0xFF0000)
          .setFooter({ text: `تم الرفض بواسطة ${interaction.user.tag}` })
          .setTimestamp();

        await interaction.update({ embeds: [newEmbed], components: [] });

        if (data.guilds[guildId]?.submissions) {
          const s = data.guilds[guildId].submissions.find(x => x.reviewMessageId === interaction.message.id);
          if (s) { s.status = 'rejected'; writeData(data); }
        }

        return;
      }
    }

  } catch (err) {
    console.error('Interaction handling error:', err);
    try { if (interaction && !interaction.replied) await interaction.reply({ content: 'حدث خطأ داخلي.', ephemeral: true }); } catch {}
  }
});

client.login(TOKEN);
