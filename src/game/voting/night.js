const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ComponentType,
} = require("discord.js");
const { HUMAN_EMOJI, ROLE_EMOJIS } = require("../roles");
const { createPlayerSelectMenu } = require("./day");

async function waitForGnosiaReady({ gnosiaPlayers, channel, durationMs, signal }) {
  if (gnosiaPlayers.length < 2) return true;

  const gnosiaIds = new Set(gnosiaPlayers.map((player) => player.id));
  const readyIds = new Set();
  const customId = `gnosia_ready_${Date.now()}`;
  const buildRow = () =>
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(customId)
        .setLabel(`Prêt à voter (${readyIds.size}/${gnosiaIds.size})`)
        .setStyle(ButtonStyle.Success),
    );
  const message = await channel
    .send({
      content:
        "**Vote Gnosia** — Mettez-vous d’accord dans le canal, puis cliquez tous sur le bouton pour ouvrir le vote.",
      components: [buildRow()],
    })
    .catch(() => null);

  if (!message) return false;

  return new Promise((resolve) => {
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: durationMs,
    });
    const onSkip = () => collector.stop("skip");
    signal?.once?.("skip", onSkip);

    collector.on("collect", async (interaction) => {
      if (!gnosiaIds.has(interaction.user.id)) {
        await interaction.reply({
          content: "Ce bouton est réservé aux Gnosia.",
          flags: 64,
        });
        return;
      }

      readyIds.add(interaction.user.id);
      const everyoneReady = readyIds.size === gnosiaIds.size;
      await interaction
        .update({
          content: everyoneReady
            ? "✅ Tous les Gnosia sont prêts. Le vote s’ouvre."
            : `**Vote Gnosia** — Accords : **${readyIds.size}/${gnosiaIds.size}**.`,
          components: everyoneReady ? [] : [buildRow()],
        })
        .catch(() => null);

      if (everyoneReady) collector.stop("ready");
    });

    collector.on("end", async (_, reason) => {
      signal?.off?.("skip", onSkip);
      await message.edit({ components: [] }).catch(() => null);
      resolve(reason === "ready");
    });
  });
}

// Private menus for night actions; results are returned together after all available actors finish.
async function collectSingleAction({
  actor,
  candidates,
  channel,
  durationMs,
  actionName,
  excludeSelf = false,
  signal = null,
}) {
  if (!actor || !channel) return null;

  const availableCandidates = candidates.filter((candidate) => {
    if (!excludeSelf) return true;
    return candidate.id !== actor.id;
  });

  if (availableCandidates.length === 0) return null;

  const customId = `${actionName}_${actor.id}_${Date.now()}`;
  const row = createPlayerSelectMenu(customId, availableCandidates);
  const message = await channel.send({
    content: `**${actionName}** — ${actor}, choisis une cible.`,
    components: [row],
  });

  return new Promise((resolve) => {
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: durationMs,
      filter: (interaction) => interaction.user.id === actor.id,
      max: 1,
    });
    const onSkip = () => collector.stop("skip");
    signal?.once?.("skip", onSkip);

    let value = null;
    collector.on("collect", async (interaction) => {
      value = interaction.values[0];
      await interaction.update({
        content: "✅ Action enregistrée.",
        components: [],
      });
    });

    collector.on("end", async () => {
      signal?.off?.("skip", onSkip);
      await message.edit({ components: [] }).catch(() => null);
      resolve(value);
    });
  });
}

async function collectPrivateSelection({
  actor,
  channel,
  actionName,
  prompt,
  options,
  durationMs,
  signal,
}) {
  if (!actor || !channel || options.length === 0) return null;

  const customId = `${actionName}_${actor.id}_${Date.now()}`;
  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(prompt)
      .addOptions(options),
  );
  const message = await channel
    .send({
      content: `${actor} — **${actionName}**`,
      components: [row],
    })
    .catch(() => null);

  if (!message) return null;

  return new Promise((resolve) => {
    let value = null;
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: durationMs,
      filter: (interaction) => interaction.user.id === actor.id,
      max: 1,
    });
    const onSkip = () => collector.stop("skip");

    signal?.once("skip", onSkip);

    collector.on("collect", async (interaction) => {
      value = interaction.values?.[0] ?? null;
      await interaction
        .update({ content: "✅ Choix enregistré.", components: [] })
        .catch(() => null);
      collector.stop("selected");
    });

    collector.on("end", async () => {
      signal?.off("skip", onSkip);
      await message.edit({ components: [] }).catch(() => null);
      resolve(value);
    });
  });
}

async function collectPrivateConfirmation({
  actor,
  channel,
  actionName,
  prompt,
  yesLabel,
  noLabel,
  durationMs,
  signal,
}) {
  if (!actor || !channel || durationMs <= 0) return false;

  const requestId = `${Date.now()}_${actor.id}`;
  const yesId = `${actionName}_${requestId}_yes`;
  const noId = `${actionName}_${requestId}_no`;
  const message = await channel
    .send({
      content: `${actor} — **${actionName}**\n${prompt}`,
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(yesId)
            .setLabel(yesLabel)
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(noId)
            .setLabel(noLabel)
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    })
    .catch(() => null);

  if (!message) return false;

  return new Promise((resolve) => {
    let confirmed = false;
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: durationMs,
    });
    const onSkip = () => collector.stop("skip");
    signal?.once?.("skip", onSkip);

    collector.on("collect", async (interaction) => {
      if (interaction.user.id !== actor.id) {
        await interaction.reply({
          content: "Ce bouton ne t’est pas destiné.",
          flags: 64,
        });
        return;
      }

      confirmed = interaction.customId === yesId;
      await interaction
        .update({
          content: confirmed
            ? "✅ Conversion confirmée."
            : "❌ Conversion refusée. L’attaque normale est maintenue.",
          components: [],
        })
        .catch(() => null);
      collector.stop("answered");
    });

    collector.on("end", async () => {
      signal?.off?.("skip", onSkip);
      await message.edit({ components: [] }).catch(() => null);
      resolve(confirmed);
    });
  });
}

// Lets a false Engineer/Doctor claimant choose a fabricated report within the night-action window.
async function collectClaimedRoleReport({
  actor,
  claimedRole,
  channel,
  candidates,
  targetId,
  roleNames,
  durationMs,
  signal,
}) {
  const deadline = Date.now() + durationMs;
  let target = null;

  if (claimedRole === roleNames.ENGINEER) {
    const targetIdChoice = await collectPrivateSelection({
      actor,
      channel,
      actionName: "Analyse Ingénieur revendiquée",
      prompt: "Choisis un joueur à analyser",
      options: candidates.map((player) => ({
        label: player.displayName.slice(0, 100),
        value: player.id,
      })),
      durationMs: Math.max(0, deadline - Date.now()),
      signal,
    });

    target = candidates.find((player) => player.id === targetIdChoice);
    if (!target) return;
  } else {
    target = candidates.find((player) => player.id === targetId) ?? {
      id: targetId,
      displayName: "Joueur inconnu",
    };
  }

  const result = await collectPrivateSelection({
    actor,
    channel,
    actionName:
      claimedRole === roleNames.DOCTOR
        ? "Autopsie revendiquée"
        : "Résultat de l’analyse revendiquée",
    prompt: "Choisis le résultat à annoncer",
    options: [
      { label: "Humain", value: "Humain" },
      { label: "Gnosia", value: "Gnosia" },
    ],
    durationMs: Math.max(0, deadline - Date.now()),
    signal,
  });

  if (!result) return;

  const emoji =
    result === "Gnosia" ? ROLE_EMOJIS[roleNames.GNOSIA] : HUMAN_EMOJI;
  const reportType =
    claimedRole === roleNames.DOCTOR ? "Autopsie simulée" : "Analyse simulée";
  await channel
    .send(
      `${reportType} : **${target.displayName}** ${claimedRole === roleNames.DOCTOR ? "était" : "est"} ${emoji} **${result}**.`,
    )
    .catch(() => null);
}

// Starts the relevant actions for the living roles and waits for their private selections in parallel.
async function collectNightActions({
  alivePlayers,
  roles,
  privateChannels,
  gnosiaChannel,
  durationMs,
  roleNames,
  claimedRoles = new Map(),
  lastBiostasisId = null,
  isGnosia = (playerId) =>
    roles.get(playerId) === roleNames.GNOSIA ||
    roles.get(playerId) === roleNames.GNOSIA_SENDER,
  infected = new Set(),
  parasiteId = null,
  gnosiaSenderId = null,
  gnosiaConversionUsed = false,
  revolutionaryPaths = new Map(),
  signal = null,
}) {
  const actions = {
    engineerTargetId: null,
    guardianTargetId: null,
    gnosiaTargetId: null,
    gnosiaConversionTargetId: null,
    parasiteTargetId: null,
    doctorHealTargetId: null,
    revolutionaryChoice: null,
    revolutionaryTargetId: null,
  };

  const engineer = alivePlayers.find(
    (player) => roles.get(player.id) === roleNames.ENGINEER,
  );
  const guardian = alivePlayers.find(
    (player) => roles.get(player.id) === roleNames.GUARDIAN,
  );
  const gnosiaPlayers = alivePlayers.filter((player) => isGnosia(player.id));
  const gnosiaCandidates = alivePlayers.filter(
    (player) => !isGnosia(player.id) && roles.get(player.id) !== roleNames.BUG,
  );
  const conversionCandidates = gnosiaCandidates.filter(
    (player) =>
      roles.get(player.id) !== roleNames.PARASITE &&
      roles.get(player.id) !== roleNames.REVOLUTIONARY,
  );
  const promises = [];

  if (engineer) {
    promises.push(
      collectSingleAction({
        actor: engineer,
        candidates: alivePlayers.filter((player) => player.id !== engineer.id),
        channel: privateChannels.get(engineer.id),
        durationMs,
        actionName: "Analyse Ingénieur",
        signal,
      }).then((id) => {
        actions.engineerTargetId = id;
      }),
    );
  }

  if (guardian) {
    promises.push(
      collectSingleAction({
        actor: guardian,
        candidates: alivePlayers,
        channel: privateChannels.get(guardian.id),
        durationMs,
        actionName: "Protection Ange Gardien",
        excludeSelf: true,
        signal,
      }).then((id) => {
        actions.guardianTargetId = id;
      }),
    );
  }

  if (gnosiaPlayers.length > 0 && gnosiaCandidates.length > 0 && gnosiaChannel) {
    const chosenGnosia =
      gnosiaPlayers.find((player) => player.id === gnosiaSenderId) ??
      gnosiaPlayers[Math.floor(Math.random() * gnosiaPlayers.length)];
    const canConvert =
      chosenGnosia.id === gnosiaSenderId &&
      !gnosiaConversionUsed &&
      conversionCandidates.length > 0;

    promises.push(
      (async () => {
        const deadline = Date.now() + durationMs;
        const everyoneReady = await waitForGnosiaReady({
          gnosiaPlayers,
          channel: gnosiaChannel,
          durationMs,
          signal,
        });
        if (!everyoneReady) return;

        const targetId = await collectSingleAction({
          actor: chosenGnosia,
          candidates: gnosiaCandidates,
          channel: gnosiaChannel,
          durationMs: Math.max(0, deadline - Date.now()),
          actionName: "Attaque Gnosia",
          signal,
        });
        if (!targetId) return;

        const shouldConvert =
          canConvert &&
          conversionCandidates.some((player) => player.id === targetId) &&
          (await collectPrivateConfirmation({
            actor: chosenGnosia,
            channel: privateChannels.get(gnosiaSenderId),
            actionName: "Infection du Gnosia",
            prompt: `Les Gnosia ont choisi **${chosenGnosia.displayName}** comme cible. Veux-tu la convertir en Gnosia au lieu de l’attaquer ?`,
            yesLabel: "Confirmer l’infection",
            noLabel: "Non, attaquer",
            durationMs: Math.max(0, deadline - Date.now()),
            signal,
          }));

        if (shouldConvert) actions.gnosiaConversionTargetId = targetId;
        else actions.gnosiaTargetId = targetId;
      })(),
    );
  }

  const parasite = alivePlayers.find((player) => player.id === parasiteId);
  const infectionTargets = alivePlayers.filter(
    (player) => player.id !== parasiteId && !infected.has(player.id),
  );
  if (parasite && infectionTargets.length > 0) {
    promises.push(
      collectSingleAction({
        actor: parasite,
        candidates: infectionTargets,
        channel: privateChannels.get(parasite.id),
        durationMs,
        actionName: "Infection du Parasite",
        signal,
      }).then((id) => {
        actions.parasiteTargetId = id;
      }),
    );
  }

  const doctor = alivePlayers.find(
    (player) => roles.get(player.id) === roleNames.DOCTOR,
  );
  if (doctor && parasiteId) {
    const doctorOptions = alivePlayers.map((player) => ({
      label: player.displayName.slice(0, 100),
      value: player.id,
    }));
    doctorOptions.push({ label: "Ne pas soigner", value: "none" });
    promises.push(
      collectPrivateSelection({
        actor: doctor,
        channel: privateChannels.get(doctor.id),
        actionName: "Soin du Docteur",
        prompt: "Choisis un joueur a soigner, ou passe ton tour",
        options: doctorOptions,
        durationMs,
        signal,
      }).then((id) => {
        actions.doctorHealTargetId = id === "none" ? null : id;
      }),
    );
  }

  const revolutionary = alivePlayers.find(
    (player) => roles.get(player.id) === roleNames.REVOLUTIONARY,
  );
  const revolutionaryPath = revolutionaryPaths.get(revolutionary?.id);
  if (revolutionary && !revolutionaryPath) {
    promises.push(
      (async () => {
        const choice = await collectPrivateSelection({
          actor: revolutionary,
          channel: privateChannels.get(revolutionary.id),
          actionName: "Choix du Revolutionnaire",
          prompt:
            "Après cette première journée, choisis ton camp pour la suite de la partie",
          options: [
            { label: "Rester equipier, sans pouvoir", value: "crew" },
            {
              label: "Rester humain, devenir suspect et gagner un skill",
              value: "suspect",
            },
            {
              label: "Devenir ennemi et tenter de gagner seul",
              value: "enemy",
            },
          ],
          durationMs,
          signal,
        });
        actions.revolutionaryChoice = choice;
        if (choice !== "enemy") return;
        actions.revolutionaryTargetId = await collectSingleAction({
          actor: revolutionary,
          candidates: alivePlayers.filter(
            (player) =>
              player.id !== revolutionary.id &&
              roles.get(player.id) !== roleNames.BUG,
          ),
          channel: privateChannels.get(revolutionary.id),
          durationMs,
          actionName: "Attaque du Revolutionnaire",
          signal,
        });
      })(),
    );
  } else if (revolutionary && revolutionaryPath === "enemy") {
    promises.push(
      collectSingleAction({
        actor: revolutionary,
        candidates: alivePlayers.filter(
          (player) =>
            player.id !== revolutionary.id &&
            roles.get(player.id) !== roleNames.BUG,
        ),
        channel: privateChannels.get(revolutionary.id),
        durationMs,
        actionName: "Attaque du Revolutionnaire",
        signal,
      }).then((id) => {
        actions.revolutionaryTargetId = id;
      }),
    );
  }

  const liarRoles = new Set([
    roleNames.GNOSIA,
    roleNames.AC_FOLLOWER,
    roleNames.BUG,
  ]);
  const claimedRoleActors = (roleName) =>
    [...(claimedRoles.get(roleName) ?? [])]
      .map((playerId) => alivePlayers.find((player) => player.id === playerId))
      .filter(
        (player) =>
          player &&
          (isGnosia(player.id) || liarRoles.has(roles.get(player.id))),
      );

  for (const actor of claimedRoleActors(roleNames.ENGINEER)) {
    promises.push(
      collectClaimedRoleReport({
        actor,
        claimedRole: roleNames.ENGINEER,
        channel: privateChannels.get(actor.id),
        candidates: alivePlayers.filter((player) => player.id !== actor.id),
        targetId: null,
        roleNames,
        durationMs,
        signal,
      }),
    );
  }

  if (lastBiostasisId) {
    for (const actor of claimedRoleActors(roleNames.DOCTOR)) {
      promises.push(
        collectClaimedRoleReport({
          actor,
          claimedRole: roleNames.DOCTOR,
          channel: privateChannels.get(actor.id),
          candidates: alivePlayers,
          targetId: lastBiostasisId,
          roleNames,
          durationMs,
          signal,
        }),
      );
    }
  }

  await Promise.all(promises);
  return actions;
}

module.exports = {
  collectNightActions,
};
