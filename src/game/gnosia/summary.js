const path = require("node:path");
const { ROLE_NAMES, ROLE_EMOJIS, HUMAN_EMOJI } = require("../roles");

module.exports = {
  recordPublicReveal(entry) {
    this.summary.publicReveals.push({
      ...entry,
      recordedAt: new Date().toISOString(),
    });
  },

  // Ensures a summary object exists for the given turn.
  startTurnSummary(turn) {
    if (!this.summary.turns.find((t) => t.turn === turn)) {
      this.summary.turns.push({
        turn,
        phases: [],
        votes: null,
        night: null,
        aliveCounts: [],
      });
    }
  },

  // Retrieves the summary object for a turn (creates it if missing).
  getTurnSummary(turn) {
    this.startTurnSummary(turn);
    return this.summary.turns.find((t) => t.turn === turn);
  },

  // Records a phase (Discussion, Vote, Night, etc.) for a given turn.
  recordPhase(turn, phaseName) {
    const turnSummary = this.getTurnSummary(turn);
    turnSummary.phases.push(phaseName);
  },

  recordOstPlayback(phase, trackPath) {
    if (!this.summary.osts) this.summary.osts = [];

    this.summary.osts.push({
      turn: this.turn,
      phase,
      trackName: path.basename(trackPath),
      playedAt: new Date().toISOString(),
    });
  },

  formatGamePhase(phase) {
    const phaseNames = {
      discussion: "Discussion",
      rediscussion: "Discussion avant revote",
      vote: "Vote",
      revote: "Revote",
      night: "Nuit",
      supply: "Supplier",
    };

    return phaseNames[phase] ?? phase ?? "Phase inconnue";
  },

  formatParisTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "heure inconnue";

    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(date);
  },

  // Records the number of alive players at a given moment in the turn.
  recordAliveCount(turn) {
    const turnSummary = this.getTurnSummary(turn);
    turnSummary.aliveCounts.push(this.getAlivePlayers().length);
  },

  // Converts raw vote Map into a readable array of voter → target.
  mapVotes(votes) {
    if (!votes) return [];

    return [...votes.entries()].map(([voterId, targetId]) => ({
      voter: this.getPlayerName(voterId),
      target: this.getPlayerName(targetId),
    }));
  },

  // Converts vote counts into readable { target, count } objects.
  mapVoteCounts(result) {
    if (!result?.counts) return [];

    return [...result.counts.entries()].map(([targetId, count]) => ({
      target: this.getPlayerName(targetId),
      count,
    }));
  },

  // Stores all vote-related data (first vote + optional revote) in the summary.
  recordVoteSummary(turn, voteData) {
    const turnSummary = this.getTurnSummary(turn);

    turnSummary.votes = {
      first: {
        counts: this.mapVoteCounts(voteData.firstResult),
        details: this.mapVotes(voteData.firstVotes),
        tied: voteData.firstResult.tied,
      },

      // Include revote data only if a tie occurred.
      revote: voteData.revote
        ? {
            counts: this.mapVoteCounts(voteData.revoteResult),
            details: this.mapVotes(voteData.revote),
            tied: voteData.revoteResult.tied,
          }
        : null,

      // Store the eliminated player name (or null if nobody was eliminated).
      eliminated: voteData.targetId
        ? this.getPlayerName(voteData.targetId)
        : null,
    };
  },

  // Stores night actions (Engineer, Guardian, Gnosia) in the summary.
  recordNightSummary(turn, actions) {
    const turnSummary = this.getTurnSummary(turn);

    turnSummary.night = {
      engineer: actions.engineerTargetId
        ? this.getPlayerName(actions.engineerTargetId)
        : null,
      guardian: actions.guardianTargetId
        ? this.getPlayerName(actions.guardianTargetId)
        : null,
      gnosia: actions.gnosiaTargetId
        ? this.getPlayerName(actions.gnosiaTargetId)
        : null,
      gnosiaConverted: actions.gnosiaConversionTargetId
        ? this.getPlayerName(actions.gnosiaConversionTargetId)
        : null,
      parasite: actions.parasiteTargetId
        ? this.getPlayerName(actions.parasiteTargetId)
        : null,
      doctorHeal: actions.doctorHealTargetId
        ? this.getPlayerName(actions.doctorHealTargetId)
        : null,
      revolutionaryChoice: actions.revolutionaryChoice ?? null,
      revolutionaryTarget: actions.revolutionaryTargetId
        ? this.getPlayerName(actions.revolutionaryTargetId)
        : null,
    };
  },

  // Formats a date into a human-readable string in the Europe/Paris timezone.
  formatParisDateTime(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Date inconnue";
    }

    // Main formatted date/time
    const parisDate = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      dateStyle: "full",
      timeStyle: "medium",
    }).format(date);

    // Extract UTC offset (e.g. UTC+2)
    const offsetParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris",
      timeZoneName: "longOffset",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(date);

    const utcOffset =
      offsetParts.find((part) => part.type === "timeZoneName")?.value ?? "UTC";

    return `${parisDate} (${utcOffset})`;
  },

  // Splits a long message into chunks that fit Discord's message limit.
  splitDiscordMessage(text, limit = 1900) {
    const chunks = [];
    let remaining = text;

    while (remaining.length > limit) {
      // Prefer splitting on line breaks
      let cut = remaining.lastIndexOf("\n", limit);

      // Fallback to space if no newline found
      if (cut < 500) {
        cut = remaining.lastIndexOf(" ", limit);
      }

      // Last fallback: hard cut
      if (cut < 500) {
        cut = limit;
      }

      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }

    if (remaining.length > 0) {
      chunks.push(remaining);
    }

    return chunks;
  },

  // Formats a vote block (counts + details) for display.
  formatVoteBlock(label, vote) {
    if (!vote) return "";

    const lines = [`**${label}**`];

    lines.push("Résultat :");

    // Vote counts
    if (vote.counts.length === 0) {
      lines.push("- Aucun vote reçu");
    } else {
      for (const count of vote.counts) {
        lines.push(`- ${count.target} : ${count.count} vote(s)`);
      }
    }

    lines.push("Détail :");

    // Vote details (who voted for whom)
    if (vote.details.length === 0) {
      lines.push("- Aucun vote enregistré");
    } else {
      for (const detail of vote.details) {
        lines.push(`- ${detail.voter} → ${detail.target}`);
      }
    }

    // Indicate if there was a tie
    if (vote.tied) {
      lines.push("Égalité.");
    }

    return lines.join("\n");
  },

  // Builds the full end-of-game summary text.
  buildGameSummaryText() {
    const lines = [];

    lines.push("# 📜 **Résumé de la partie Gnosia**");
    lines.push(
      `🕒 **Début :** ${this.formatParisDateTime(this.summary.startedAt)}`,
    );
    lines.push(
      `🕘 **Fin :** ${this.formatParisDateTime(this.summary.endedAt ?? new Date())}`,
    );
    lines.push("");

    // Initial roles
    lines.push("🎭 **Rôles initiaux**");
    for (const player of this.summary.initialRoles) {
      const emoji = ROLE_EMOJIS[player.role] ?? "🎭";
      lines.push(`- ${player.name} : ${emoji} ${player.role}`);
    }

    lines.push("");

    if (this.summary.skills?.assignments?.length > 0) {
      lines.push("🧬 **Skills attribués**");
      for (const assignment of this.summary.skills.assignments) {
        const skills = assignment.skills?.length
          ? assignment.skills.join(", ")
          : "Aucun";
        lines.push(`- ${assignment.playerName} : ${skills}`);
      }
      lines.push("");
    }

    if (this.summary.publicReveals?.length > 0) {
      lines.push(
        "📣 **Dévoilements annoncés dans Levi** (affirmations publiques, non vérifiées)",
      );
      for (const r of this.summary.publicReveals) {
        if (r.kind === "guard_pair" && r.playerIds?.length === 2) {
          const a = this.getPlayerName(r.playerIds[0]);
          const b = this.getPlayerName(r.playerIds[1]);
          lines.push(
            `- Tour ${r.turn} : **${a}** et **${b}** — ${r.claimedRole ?? "Chargé de Garde"}`,
          );
        } else if (r.playerId) {
          lines.push(
            `- Tour ${r.turn} : **${this.getPlayerName(r.playerId)}** se déclare **${r.claimedRole}**`,
          );
        }
      }
      lines.push("");
    }

    lines.push(`🔢 **Nombre de tours : ${this.summary.turns.length}**`);
    lines.push("");

    // Loop through each turn
    for (const turn of this.summary.turns) {
      lines.push(`## ===== Tour ${turn.turn} =====`);
      lines.push(`Phases passées : ${turn.phases.join(" → ") || "Aucune"}`);

      const skillUses = (this.summary.skills?.uses ?? []).filter(
        (use) => use.turn === turn.turn,
      );
      if (skillUses.length > 0) {
        lines.push("");
        lines.push("🧬 **Skills utilisés**");

        for (const use of skillUses) {
          const actor = use.playerName ?? this.getPlayerName(use.playerId);
          const skill = use.skillName ?? use.skillId ?? "Skill inconnu";
          const result = use.result ?? use.outcome ?? "résultat non précisé";
          const target =
            use.roleName ??
            use.requestedRole ??
            use.claimedRole ??
            use.targetRole ??
            use.targetName ??
            null;
          const moment = [
            use.turn ? `Tour ${use.turn}` : null,
            this.formatGamePhase(use.phase),
            this.formatParisTime(use.usedAt),
          ]
            .filter(Boolean)
            .join(" · ");

          lines.push(
            `- ${actor} — **${skill}**${target ? ` (${target})` : ""} — ${moment} : ${result}`,
          );
        }
      }

      const osts = (this.summary.osts ?? []).filter(
        (ost) => ost.turn === turn.turn,
      );
      if (osts.length > 0) {
        lines.push("");
        lines.push("🎵 **OST jouées**");

        for (const ost of osts) {
          lines.push(
            `- ${this.formatGamePhase(ost.phase)} — **${ost.trackName}** (${this.formatParisTime(ost.playedAt)})`,
          );
        }
      }

      // Vote section
      if (turn.votes) {
        lines.push("");
        lines.push(this.formatVoteBlock("Vote", turn.votes.first));

        if (turn.votes.revote) {
          lines.push("");
          lines.push(this.formatVoteBlock("Revote", turn.votes.revote));
        }

        lines.push(
          turn.votes.eliminated
            ? `Mis en biostase : ${turn.votes.eliminated}`
            : "Mis en biostase : personne",
        );
      }

      // Night section
      if (turn.night) {
        lines.push("");
        lines.push("🌙 **Nuit**");
        lines.push(
          `- ${ROLE_EMOJIS[ROLE_NAMES.ENGINEER]} Ingénieur : ${turn.night.engineer ? `a analysé ${turn.night.engineer}` : "aucune action"}`,
        );
        lines.push(
          `- ${ROLE_EMOJIS[ROLE_NAMES.GUARDIAN]} Ange Gardien : ${turn.night.guardian ? `a protégé ${turn.night.guardian}` : "aucune action"}`,
        );
        lines.push(
          `- ${ROLE_EMOJIS[ROLE_NAMES.GNOSIA]} Gnosia : ${turn.night.gnosia ? `ont ciblé ${turn.night.gnosia}` : "aucune action"}`,
        );
        if (turn.night.gnosiaConverted) {
          lines.push(`- Conversion Gnosia : ${turn.night.gnosiaConverted}`);
        }
        if (turn.night.parasite) {
          lines.push(`- Parasite : a infecté ${turn.night.parasite}`);
        }
        if (turn.night.doctorHeal) {
          lines.push(`- Docteur : a tenté de soigner ${turn.night.doctorHeal}`);
        }
        if (turn.night.revolutionaryChoice) {
          lines.push(
            `- Révolutionnaire : ${turn.night.revolutionaryChoice}${turn.night.revolutionaryTarget ? `, cible ${turn.night.revolutionaryTarget}` : ""}`,
          );
        }
      }

      // Alive count tracking
      if (turn.aliveCounts.length > 0) {
        lines.push(
          `Joueurs restants en fin de tour/phase : ${turn.aliveCounts.at(-1)}`,
        );
      }

      lines.push("");
    }

    // End of game summary
    lines.push("🏁 **Fin de partie**");

    const winnerEmoji =
      this.summary.winner === "Gnosia"
        ? ROLE_EMOJIS[ROLE_NAMES.GNOSIA]
        : this.summary.winner === "Humains"
          ? HUMAN_EMOJI
          : null;

    lines.push(
      `Camp gagnant : ${winnerEmoji ? `${winnerEmoji} ` : ""}${this.summary.winner ?? "Inconnu"}`,
    );

    if (this.summary.acFollowerWon) {
      lines.push(
        `${ROLE_EMOJIS[ROLE_NAMES.AC_FOLLOWER]} Le Fidèle AC gagne avec les Gnosia.`,
      );
    }

    if (this.summary.bugDestroyedUniverse) {
      lines.push(
        `${ROLE_EMOJIS[ROLE_NAMES.BUG]} Le Bug était encore en vie : il détruit l’univers.`,
      );
    }

    if (this.summary.infectedWon) {
      lines.push("☣️ Les infectés gagnent également avec le camp annoncé.");
    }

    return lines.join("\n");
  },

  // Sends the game summary to a configured channel (or fallback channel).
  async sendGameSummary() {
    if (!this.summary.initialRoles.length) return;

    const summaryChannelId = process.env.SUMMARY_CHANNEL_ID;

    // Use dedicated summary channel if configured, otherwise fallback to Levi channel.
    const targetChannel = summaryChannelId
      ? await this.guild.channels.fetch(summaryChannelId).catch(() => null)
      : this.leviChannel;

    if (!targetChannel) return;

    // Store end time before generating summary.
    this.summary.endedAt = new Date().toISOString();

    const text = this.buildGameSummaryText();
    const chunks = this.splitDiscordMessage(text);

    // Send summary in multiple messages if needed.
    for (let i = 0; i < chunks.length; i++) {
      await targetChannel
        .send(
          chunks.length === 1
            ? chunks[i]
            : `📄 **Résumé de partie ${i + 1}/${chunks.length}**\n${chunks[i]}`,
        )
        .catch(() => null);
    }
  },
};
