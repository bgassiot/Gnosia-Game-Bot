const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require('discord.js');
const crypto = require('node:crypto');

const REQUEST_DURATION_MS = 60000;

// Offers the biostasis target a chance to plead for mercy via a quick vote.
async function offerPlea(game, targetId) {
  // If target cannot be contacted, skip plea
  const channel = game.privateChannels.get(targetId);
  if (!channel) return false;

  const shortId = crypto.randomBytes(6).toString('hex');
  const requestId = `${shortId}`;
  const pleadId = `gnosiaSkill:${game.gameSessionId}:supplierPlead:${requestId}:${targetId}`;
  const declineId = `gnosiaSkill:${game.gameSessionId}:supplierDecline:${requestId}:${targetId}`;

  const message = await channel.send({
    content: `${game.getPlayerName(targetId)} — ⚠️ Tu as été choisi pour la biostase. Veux-tu supplier pour être épargné ?`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(pleadId).setLabel('Supplier (demander épargne)').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(declineId).setLabel('Ne pas supplier').setStyle(ButtonStyle.Secondary),
      ),
    ],
  }).catch(() => null);

  if (!message) return false;

  const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: REQUEST_DURATION_MS });

  const request = {
    id: requestId,
    targetId,
    message,
    collector,
    finished: false,
  };

  game.activeSkillRequests.set(requestId, request);

  return await new Promise(resolve => {
    let acted = false;

    collector.on('collect', async btn => {
      if (btn.user.id !== targetId) {
        await btn.reply({ content: 'Ce bouton ne t’est pas destiné.', flags: 64 });
        return;
      }

      const parts = btn.customId.split(':');
      const action = parts[2];

      if (action === 'supplierPlead') {
        acted = true;
        await btn.update({ content: '✅ Tu as supplié pour être épargné. Les joueurs votent maintenant.', components: [] }).catch(() => null);
        collector.stop('plead');
        game.activeSkillRequests.delete(requestId);

        // Start quick MP vote among alive players
        (async () => {
          const alivePlayers = game.getAlivePlayers();
          const majority = Math.floor(alivePlayers.length / 2) + 1;

          const voteRequestId = `supplier_${crypto.randomBytes(6).toString('hex')}`;
          const voteRequest = {
            id: voteRequestId,
            requesterId: targetId,
            targetId,
            answers: new Map(),
            collectors: [],
            messages: new Map(),
            finished: false,
            timeout: null,
          };

          // requester auto-votes to spare themselves
          voteRequest.answers.set(targetId, true);
          game.activeSkillRequests.set(voteRequestId, voteRequest);

          for (const voter of alivePlayers) {
            if (voter.id === targetId) continue;
            const ch = game.privateChannels.get(voter.id);
            if (!ch) continue;

            const yesId = `gnosiaSkill:${game.gameSessionId}:supplierYes:${voteRequestId}:${voter.id}`;
            const noId = `gnosiaSkill:${game.gameSessionId}:supplierNo:${voteRequestId}:${voter.id}`;

            const m = await ch.send({
              content: `${voter} — **Vote rapide (60 secondes) : épargner ${game.getPlayerName(targetId)} ?**`,
              components: [
                new ActionRowBuilder().addComponents(
                  new ButtonBuilder().setCustomId(yesId).setLabel('Épargner').setStyle(ButtonStyle.Success),
                  new ButtonBuilder().setCustomId(noId).setLabel("Maintenir la biostase").setStyle(ButtonStyle.Secondary),
                ),
              ],
            }).catch(() => null);

            if (!m) continue;

            voteRequest.messages.set(voter.id, m);

            const c = m.createMessageComponentCollector({ componentType: ComponentType.Button, time: REQUEST_DURATION_MS });
            voteRequest.collectors.push(c);

            c.on('collect', async bi => {
              const parts2 = bi.customId.split(':');
              const voterReqId = parts2[3];
              const voterId = parts2[4];

              if (voterReqId !== voteRequestId || voterId !== bi.user.id) {
                await bi.reply({ content: 'Ce bouton ne t’est pas destiné.', flags: 64 });
                return;
              }

              const accept = parts2[2] === 'supplierYes';
              voteRequest.answers.set(bi.user.id, accept);

              await bi.update({ content: accept ? '✅ Tu votes pour épargner.' : '❌ Tu votes pour maintenir la biostase.', components: [] }).catch(() => null);

              const yes = [...voteRequest.answers.values()].filter(Boolean).length;
              const no = [...voteRequest.answers.values()].filter(a => a === false).length;
              const currentAlive = game.getAlivePlayers().length;
              const currentMajority = Math.floor(currentAlive / 2) + 1;

              if (yes >= currentMajority || no >= currentMajority || voteRequest.answers.size >= currentAlive) {
                finishVote().catch(() => null);
              }
            });
          }

          voteRequest.timeout = setTimeout(() => finishVote().catch(() => null), REQUEST_DURATION_MS);

          // Finishes the supplier vote and resolves whether the target is spared.
          async function finishVote() {
            if (voteRequest.finished) return;
            voteRequest.finished = true;
            clearTimeout(voteRequest.timeout);
            for (const c of voteRequest.collectors) c.stop('done');
            for (const m of voteRequest.messages.values()) await m.edit({ components: [] }).catch(() => null);
            game.activeSkillRequests.delete(voteRequestId);

            const yes = [...voteRequest.answers.values()].filter(Boolean).length;
            const no = [...voteRequest.answers.values()].filter(a => a === false).length;
            const aliveCount = game.getAlivePlayers().length;
            const maj = Math.floor(aliveCount / 2) + 1;

            if (yes >= maj) {
              // spared
              await game.leviChannel?.send(`${game.getGameRoleMention()} ❤️ **${game.getPlayerName(targetId)}** a supplié et la majorité a choisi de l'épargner.`).catch(() => null);
              try {
                game.registerSkillUse({
                  skillId: 'supplier',
                  skillName: 'Supplier',
                  userId: targetId,
                  userName: game.getPlayerName(targetId),
                  result: 'spared',
                  yes,
                  no,
                });
              } catch (e) {}

              resolve(true);
            } else {
              await game.leviChannel?.send(`${game.getGameRoleMention()} 🧊 La majorité refuse d'épargner **${game.getPlayerName(targetId)}**. La biostase est maintenue.`).catch(() => null);
              try {
                game.registerSkillUse({
                  skillId: 'supplier',
                  skillName: 'Supplier',
                  userId: targetId,
                  userName: game.getPlayerName(targetId),
                  result: 'maintained',
                  yes,
                  no,
                });
              } catch (e) {}

              resolve(false);
            }
          }
        })();
      }

      if (action === 'supplierDecline') {
        acted = true;
        await btn.update({ content: 'Tu as choisi de ne pas supplier.', components: [] }).catch(() => null);
        collector.stop('decline');
        game.activeSkillRequests.delete(requestId);
        try {
          game.registerSkillUse({
            skillId: 'supplier',
            skillName: 'Supplier',
            userId: targetId,
            userName: game.getPlayerName(targetId),
            result: 'declined',
          });
        } catch (e) {}
        resolve(false);
      }
    });

    collector.on('end', async () => {
      if (request.finished) return;
      game.activeSkillRequests.delete(requestId);
      if (!acted) {
        // no response => treat as decline
        try {
          game.registerSkillUse({
            skillId: 'supplier',
            skillName: 'Supplier',
            userId: targetId,
            userName: game.getPlayerName(targetId),
            result: 'no_response',
          });
        } catch (e) {}
        resolve(false);
      }
    });
  });
}

module.exports = {
  offerPlea,
};
