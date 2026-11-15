const { EventEmitter } = require("node:events");

class MockCollector extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.ended = false;
  }

  async collect(interaction) {
    for (const listener of this.listeners("collect")) {
      await listener(interaction);
    }
  }

  stop(reason = "user") {
    if (this.ended) return;
    this.ended = true;
    this.emit("end", [], reason);
  }
}

class MockMessage {
  constructor(payload) {
    this.payload = payload;
    this.edits = [];
    this.collectors = [];
  }

  createMessageComponentCollector(options) {
    const collector = new MockCollector(options);
    this.collectors.push(collector);
    return collector;
  }

  async edit(payload) {
    this.edits.push(payload);
    return this;
  }
}

class MockChannel {
  constructor() {
    this.messages = [];
    this.deleted = false;
    this.permissionOverwrites = {
      deleted: [],
      async delete(playerId) {
        this.deleted.push(playerId);
      },
    };
  }

  async send(payload) {
    const message = new MockMessage(payload);
    this.messages.push(message);
    return message;
  }

  async delete(reason) {
    this.deleted = reason ?? true;
  }
}

function createMockInteraction(userId, customId = "") {
  return {
    user: { id: userId, toString: () => userId },
    customId,
    replies: [],
    updates: [],
    async reply(payload) {
      this.replies.push(payload);
    },
    async update(payload) {
      this.updates.push(payload);
    },
  };
}

function createMockGame(roleNames) {
  const players = roleNames.map((role, index) => ({
    id: `player-${index + 1}`,
    displayName: `Player ${index + 1}`,
    role,
  }));
  const privateChannels = new Map(
    players.map((player) => [player.id, new MockChannel()]),
  );
  const collaborationPermissionEdits = [];
  const publicChannel = new MockChannel();
  const game = {
    players,
    roles: new Map(players.map((player) => [player.id, player.role])),
    alive: new Set(players.map((player) => player.id)),
    eliminated: new Set(),
    privateChannels,
    leviChannel: publicChannel,
    publicChannel,
    gameSessionId: "mock-session",
    phase: "discussion",
    turn: 1,
    finished: false,
    skills: new Map(
      players.map((player) => [
        player.id,
        new Set([
          "noVote",
          "votePriority",
          "biostasisSuspects",
          "confirmedHuman",
          "forcedReveal",
          "collaboration",
        ]),
      ]),
    ),
    activeSkillRequests: new Map(),
    claimedRoles: new Map(),
    collaborations: new Map(),
    collabChannels: new Map(),
    summary: { skills: { uses: [] }, publicReveals: [] },
    skillUses: [],
    eliminations: [],
    audioCalls: [],
    ttsLines: [],
    skipCount: 0,
    mutedEveryone: 0,
    unmutedAlive: 0,
    mutedAll: 0,
    getAlivePlayers() {
      return this.players.filter((player) => this.alive.has(player.id));
    },
    getPlayerName(playerId) {
      return (
        this.players.find((player) => player.id === playerId)?.displayName ??
        "Joueur inconnu"
      );
    },
    hasSkill(playerId, skillId) {
      return this.skills.get(playerId)?.has(skillId) ?? false;
    },
    getGameRoleMention() {
      return "<@&mock-role>";
    },
    getAliveClaimantsForRole(roleName) {
      return [...(this.claimedRoles.get(roleName) ?? [])]
        .filter((playerId) => this.alive.has(playerId))
        .map((playerId) =>
          this.players.find((player) => player.id === playerId),
        )
        .filter(Boolean);
    },
    rememberClaim(playerId, roleName) {
      if (!this.claimedRoles.has(roleName))
        this.claimedRoles.set(roleName, new Set());
      this.claimedRoles.get(roleName).add(playerId);
    },
    createSkillVoteRow(yesId, noId) {
      return { yesId, noId };
    },
    createSkillRoleSelect(customId, roles) {
      return { customId, roles };
    },
    async registerSkillUse(entry) {
      this.skillUses.push(entry);
    },
    async eliminatePlayer(playerId, reason, options) {
      this.alive.delete(playerId);
      this.eliminated.add(playerId);
      this.eliminations.push({ playerId, reason, options });
    },
    async checkVictory() {
      return false;
    },
    skipCurrentPhase() {
      this.skipCount += 1;
    },
    async refreshSkillPanels() {},
    async refreshRevealPanels() {},
    async refreshPanels() {},
    async unmuteAlivePlayers() {
      this.unmutedAlive += 1;
    },
    async muteAllPlayers() {
      this.mutedAll += 1;
    },
    async unmuteEveryone() {
      this.mutedEveryone += 1;
    },
    async removeGameRole() {},
    async announce() {},
    async announcePhase() {},
    audio: {
      playPhase(phase, fallback) {
        game.audioCalls.push(["playPhase", phase, fallback]);
      },
      playLoop(filePath) {
        game.audioCalls.push(["playLoop", filePath]);
        return true;
      },
      async playFileAndWait(filePath) {
        game.audioCalls.push(["playFileAndWait", filePath]);
      },
      stop() {
        game.audioCalls.push(["stop"]);
      },
      destroy() {
        game.audioCalls.push(["destroy"]);
      },
    },
    tts: {
      async say(line) {
        game.ttsLines.push(line);
      },
    },
  };

  game.createCollaborationChannel = async () => ({
    id: "mock-collab-channel",
    permissionOverwrites: {
      async edit(playerId, permissions) {
        collaborationPermissionEdits.push({ playerId, permissions });
      },
    },
  });
  game.collaborationPermissionEdits = collaborationPermissionEdits;

  return game;
}

function getActiveRequest(game) {
  return [...game.activeSkillRequests.values()].at(-1);
}

async function flushMicrotasks() {
  for (let index = 0; index < 32; index++) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setImmediate(resolve));
}

module.exports = {
  MockChannel,
  createMockGame,
  createMockInteraction,
  flushMicrotasks,
  getActiveRequest,
};
