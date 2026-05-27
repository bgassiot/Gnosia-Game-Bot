const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
} = require('discord.js');

const { ROLE_NAMES, ROLE_EMOJIS } = require('../roles');

const forcedReveal = require('./skills/forcedReveal');
const biostasisSuspects = require('./skills/biostasisSuspects');
const collaboration = require('./skills/collaboration');
const votePriority = require('./skills/votePriority');
const noVote = require('./skills/noVote');
const confirmedHuman = require('./skills/confirmedHuman');

const SKILL_NAMES = {
  FORCED_REVEAL: 'Révélation forcée',
  BIOSTASIS_SUSPECTS: 'Biostaser les suspects',
  COLLABORATION: 'Demander collaboration',
  VOTE_PRIORITY: 'Vote prioritaire',
  NO_VOTE: 'Ne pas voter',
  CONFIRMED_HUMAN: 'Confirmé humain',
  SUPPLIER: 'Supplier',
};

const SKILL_DEFINITIONS = [
  {
    id: 'forcedReveal',
    name: SKILL_NAMES.FORCED_REVEAL,
    description: 'Force une fenêtre de 30 secondes où un rôle présent peut se déclarer, ou être contesté par des menteurs.',
  },
  {
    id: 'collaboration',
    name: SKILL_NAMES.COLLABORATION,
    description: 'Propose une discussion privée avec un joueur (disponible uniquement pendant la discussion).',
  },
  {
    id: 'confirmedHuman',
    name: SKILL_NAMES.CONFIRMED_HUMAN,
    description: 'Demande à tous les joueurs de confirmer leur humanité une fois par jour.',
  },
  {
    id: 'votePriority',
    name: SKILL_NAMES.VOTE_PRIORITY,
    description: 'Propose un vote prioritaire sur un joueur sélectionné, pour le mettre en biostase immédiatement si la majorité l’accepte.',
  },
  {
    id: 'noVote',
    name: SKILL_NAMES.NO_VOTE,
    description: 'Propose d’exclure un joueur du prochain vote si la majorité est d’accord.',
  },
  {
    id: 'biostasisSuspects',
    name: SKILL_NAMES.BIOSTASIS_SUSPECTS,
    description: 'Propose de mettre en biostase tous les joueurs déclarés Ingénieur ou Docteur, sur vote majoritaire.',
  },
  {
    id: 'supplier',
    name: SKILL_NAMES.SUPPLIER,
    description: 'Permet de supplier pour éviter une biostase : déclenche un vote rapide parmi les joueurs.',
  },
];

const PREFIX = 'gnosiaSkill';

// Builds a custom ID for skill interactions, namespaced to the current game session.
function buildSkillCustomId(game, action, payload = '') {
  return `${PREFIX}:${game.gameSessionId}:${action}:${payload}`;
}

// Parses a skill interaction custom ID into its components.
function parseSkillCustomId(customId) {
  if (!customId?.startsWith(`${PREFIX}:`)) return null;
  const parts = customId.split(':');
  if (parts.length < 3) return null;
  return {
    sessionId: parts[1],
    action: parts[2],
    payload: parts.slice(3).join(':'),
  };
}

// Returns a shuffled copy of an array.
function shuffle(values) {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Returns the emoji associated with a role name.
function roleEmoji(roleName) {
  return ROLE_EMOJIS[roleName] ?? '🎭';
}

module.exports = {
  SKILL_NAMES,
  SKILL_DEFINITIONS,
  buildSkillCustomId,
  parseSkillCustomId,
  roleEmoji,

  initializeSkills() {
    this.skills = new Map();
    this.skillPanelMessages = new Map();
    this.activeSkillRequests = new Map();
    this.claimedRoles = new Map();
    this.summary.skills = {
      assignments: [],
      uses: [],
    };
  },

  assignSkills() {
    if (!this.skills) this.initializeSkills();

    const playerIds = shuffle(this.players.map(player => player.id));
    const skillIds = SKILL_DEFINITIONS.map(d => d.id);

    // Start with empty skill sets for each player
    for (const pid of playerIds) {
      this.skills.set(pid, new Set());
    }

    // Ensure every skill type appears at least once by assigning each skill to a random player
    for (const skillId of skillIds) {
      const target = playerIds[Math.floor(Math.random() * playerIds.length)];
      this.skills.get(target).add(skillId);
    }

    // Ensure every player has at least one skill
    for (const pid of playerIds) {
      if (this.skills.get(pid).size === 0) {
        const pick = skillIds[Math.floor(Math.random() * skillIds.length)];
        this.skills.get(pid).add(pick);
      }
    }

    // Add some extra random skills to create variety (some duplicates across players allowed)
    for (const pid of playerIds) {
      // 30% chance to get one extra skill, 10% chance for a second extra
      if (Math.random() < 0.3) {
        this.skills.get(pid).add(skillIds[Math.floor(Math.random() * skillIds.length)]);
      }
      if (Math.random() < 0.1) {
        this.skills.get(pid).add(skillIds[Math.floor(Math.random() * skillIds.length)]);
      }
    }

    this.summary.skills.assignments = this.players.map(player => ({
      playerId: player.id,
      playerName: player.displayName,
      skills: [...(this.skills.get(player.id) ?? [])].map(id => this.getSkillName(id)),
    }));

    this.gameLogger?.write('Skills assignés', {
      assignments: this.summary.skills.assignments,
    });
  },

  // Returns the display name of a skill based on its ID.
  getSkillName(skillId) {
    return SKILL_DEFINITIONS.find(skill => skill.id === skillId)?.name ?? skillId;
  },

  // Returns the list of skills assigned to a player.
  getPlayerSkills(playerId) {
    return [...(this.skills?.get(playerId) ?? [])];
  },

  hasSkill(playerId, skillId) {
    return Boolean(this.skills?.get(playerId)?.has(skillId));
  },

  registerSkillUse(entry) {
    if (!this.summary.skills) {
      this.summary.skills = { assignments: [], uses: [] };
    }

    // Normalize actor fields so summary rendering can rely on `playerId`/`playerName`.
    const actorId = entry.playerId || entry.userId || entry.requesterId || entry.playerId;
    const actorName = entry.playerName || entry.userName || (actorId ? this.getPlayerName(actorId) : undefined);

    const normalized = {
      turn: this.turn,
      phase: this.phase,
      usedAt: new Date().toISOString(),
      playerId: actorId,
      playerName: actorName,
      // keep original fields too
      ...entry,
    };

    this.summary.skills.uses.push(normalized);
    this.gameLogger?.write('Skill utilisé', normalized);
  },

  rememberClaim(playerId, claimedRole, source = 'unknown', metadata = {}) {
    if (!this.claimedRoles) this.claimedRoles = new Map();

    if (!this.claimedRoles.has(claimedRole)) {
      this.claimedRoles.set(claimedRole, new Set());
    }

    this.claimedRoles.get(claimedRole).add(playerId);

    // Keep summary-compatible data too.
    if (source !== 'summary_replay' && source !== 'public_reveal') {
      this.recordPublicReveal?.({
        turn: this.turn,
        playerId,
        kind: metadata.kind ?? source,
        claimedRole,
        actualRole: this.roles.get(playerId),
        skillSource: metadata.skillSource ?? null,
      });
    }
  },

  rebuildClaimsFromSummary() {
    this.claimedRoles = new Map();

    for (const reveal of this.summary.publicReveals ?? []) {
      if (reveal.claimedRole === ROLE_NAMES.ENGINEER || reveal.claimedRole === ROLE_NAMES.DOCTOR) {
        if (reveal.playerId) {
          this.rememberClaim(reveal.playerId, reveal.claimedRole, 'summary_replay');
        }
      }

      if (reveal.kind === 'guard_pair' && reveal.claimedRole === ROLE_NAMES.GUARD_DUTY) {
        for (const playerId of reveal.playerIds ?? []) {
          this.rememberClaim(playerId, ROLE_NAMES.GUARD_DUTY, 'summary_replay');
        }
      }
    }
  },

  getAliveClaimantsForRole(roleName) {
    if (!this.claimedRoles) this.rebuildClaimsFromSummary();

    return [...(this.claimedRoles.get(roleName) ?? [])]
      .filter(playerId => this.alive.has(playerId))
      .map(playerId => this.players.find(player => player.id === playerId))
      .filter(Boolean);
  },

  getAvailableSkillButtons(playerId) {
    const rows = [];
    const buttons = [];

    if (this.hasSkill(playerId, 'forcedReveal') && forcedReveal.canUse(this, playerId)) {
      buttons.push(
        new ButtonBuilder()
          .setCustomId(buildSkillCustomId(this, 'forcedRevealOpen', playerId))
          .setLabel(SKILL_NAMES.FORCED_REVEAL)
          .setStyle(ButtonStyle.Primary),
      );
    }

    // Collaboration selector available to everyone during discussion (if eligible)
    if (collaboration.canUse(this, playerId)) {
      const targets = collaboration.getEligibleTargets(this, playerId);
      if (targets.length) {
        const placeholder = `Demande collaboration — sélectionne un joueur`;
        rows.push(collaboration.buildSelectRow(
          buildSkillCustomId(this, 'collabSelect', playerId),
          targets,
          placeholder,
        ));
      }
    }

    if (this.hasSkill(playerId, 'confirmedHuman') && confirmedHuman.canUse(this, playerId)) {
      buttons.push(
        new ButtonBuilder()
          .setCustomId(buildSkillCustomId(this, 'confirmedHumanRequest', playerId))
          .setLabel(SKILL_NAMES.CONFIRMED_HUMAN)
          .setStyle(ButtonStyle.Primary),
      );
    }

    if (this.hasSkill(playerId, 'votePriority') && votePriority.canUse(this, playerId)) {
      const targets = votePriority.getEligibleTargets(this, playerId);
      if (targets.length) {
        rows.push(votePriority.buildSelectRow(
          buildSkillCustomId(this, 'voteSelect', playerId),
          targets,
          'Vote prioritaire — sélectionne un joueur',
        ));
      }
    }

    if (this.hasSkill(playerId, 'noVote') && noVote.canUse(this, playerId)) {
      const targets = noVote.getEligibleTargets(this, playerId);
      if (targets.length) {
        rows.push(noVote.buildSelectRow(
          buildSkillCustomId(this, 'noVoteSelect', playerId),
          targets,
          'Ne pas voter — sélectionne un joueur',
        ));
      }
    }

    if (this.hasSkill(playerId, 'biostasisSuspects') && biostasisSuspects.canUse(this, playerId)) {
      buttons.push(
        new ButtonBuilder()
          .setCustomId(buildSkillCustomId(this, 'biostasisOpen', playerId))
          .setLabel(SKILL_NAMES.BIOSTASIS_SUSPECTS)
          .setStyle(ButtonStyle.Danger),
      );
    }

    if (buttons.length) {
      rows.push(new ActionRowBuilder().addComponents(...buttons.slice(0, 5)));
    }

    return rows;
  },

  async refreshSkillPanels() {
    if (this.phase !== 'discussion') return;

    for (const player of this.players) {
      if (!this.alive.has(player.id)) continue;

      const channel = this.privateChannels.get(player.id);
      if (!channel) continue;

      const skills = this.getPlayerSkills(player.id);
      const rows = this.getAvailableSkillButtons(player.id);
      // Include universal 'Demander collaboration' in the visible list when available.
      const displaySkills = [...skills];
      if (collaboration.canUse(this, player.id) && !displaySkills.includes('collaboration')) {
        displaySkills.push('collaboration');
      }
      const skillNames = displaySkills.map(id => `• **${this.getSkillName(id)}**`).join('\n') || 'Aucun skill';

      const content =
        `${player} — **Skills disponibles**\n`
        + `${skillNames}\n\n`
        + (rows.length
          ? 'Tu peux utiliser un skill pendant la discussion.'
          : 'Aucun de tes skills n’a de cible valide pour le moment.');

      const existing = this.skillPanelMessages.get(player.id);

      try {
        if (existing) {
          await existing.edit({ content, components: rows });
        } else {
          const message = await channel.send({ content, components: rows });
          this.skillPanelMessages.set(player.id, message);
        }
      } catch {
        const message = await channel.send({ content, components: rows }).catch(() => null);
        if (message) this.skillPanelMessages.set(player.id, message);
      }
    }
  },

  async disableSkillPanels(reason = 'Disponible pendant la prochaine discussion.') {
    for (const [playerId, message] of this.skillPanelMessages.entries()) {
      const playerName = this.getPlayerName(playerId);
      await message.edit({
        content: `**${playerName}** — **Skills**\n⏸️ ${reason}`,
        components: [],
      }).catch(() => null);
    }

    this.activeSkillRequests?.clear?.();
  },

  async stripSkillPanel(playerId) {
    const message = this.skillPanelMessages?.get(playerId);
    if (!message) return;

    await message.edit({
      content: `**${this.getPlayerName(playerId)}** — Tu es éliminé : tes skills ne sont plus disponibles.`,
      components: [],
    }).catch(() => null);
  },

  async handleSkillInteraction(interaction) {
    const parsed = parseSkillCustomId(interaction.customId);
    if (!parsed) return false;

    if (parsed.sessionId !== this.gameSessionId) {
      await interaction.reply({
        content: 'Ce composant ne correspond plus à la partie en cours.',
        flags: 64,
      }).catch(() => null);
      return true;
    }

    if (this.phase !== 'discussion' && !(parsed.action && parsed.action.startsWith('supplier'))) {
      await interaction.reply({
        content: 'Les skills ne sont utilisables que pendant la discussion de jour.',
        flags: 64,
      }).catch(() => null);
      return true;
    }

    if (parsed.action.startsWith('forcedReveal')) {
      return forcedReveal.handleInteraction(this, interaction, parsed);
    }

    if (parsed.action.startsWith('biostasis')) {
      return biostasisSuspects.handleInteraction(this, interaction, parsed);
    }

    if (parsed.action === 'collabSelect') {
      const requesterId = parsed.payload;
      const targetId = interaction.values?.[0];
      return collaboration.startCollabRequest(this, interaction, requesterId, targetId);
    }

    if (parsed.action === 'confirmedHumanRequest') {
      const requesterId = parsed.payload;
      return confirmedHuman.startHumanConfirmation(this, interaction, requesterId);
    }

    if (parsed.action === 'voteSelect') {
      const requesterId = parsed.payload;
      const targetId = interaction.values?.[0];
      return votePriority.startPriorityVote(this, interaction, requesterId, targetId);
    }

    if (parsed.action === 'noVoteSelect') {
      const requesterId = parsed.payload;
      const targetId = interaction.values?.[0];
      return noVote.startNoVote(this, interaction, requesterId, targetId);
    }

    return false;
  },

  createSkillRoleSelect(customId, roles, placeholder) {
    return new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .addOptions(roles.map(roleName => ({
          label: roleName,
          value: roleName,
          emoji: roleEmoji(roleName).startsWith('<:') ? undefined : roleEmoji(roleName),
        }))),
    );
  },

  createSkillVoteRow(yesId, noId) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(yesId)
        .setLabel('Accepter')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(noId)
        .setLabel('Refuser')
        .setStyle(ButtonStyle.Secondary),
    );
  },

  ComponentType,
  ButtonStyle,
};
