// Defines all role names used in the game.
const ROLE_NAMES = {
  GNOSIA: "Gnosia",
  GNOSIA_SENDER: "Envoyé du Gnos",
  CREW: "Membre d'équipage",
  ENGINEER: "Ingénieur",
  DOCTOR: "Docteur",
  GUARDIAN: "Ange Gardien",
  AC_FOLLOWER: "Fidèle AC",
  BUG: "Bug",
  GUARD_DUTY: "Chargé de Garde",
  PARASITE: "Parasite",
  REVOLUTIONARY: "Révolutionnaire",
};

// Maps each role to its corresponding Discord emoji.
const ROLE_EMOJIS = {
  [ROLE_NAMES.GNOSIA]: "<:gnosia:1500171673989808238>",
  [ROLE_NAMES.CREW]: "<:crew:1500171711604326440>",
  [ROLE_NAMES.ENGINEER]: "<:engineer:1500171750690783425>",
  [ROLE_NAMES.DOCTOR]: "<:doctor:1500171790834470912>",
  [ROLE_NAMES.GUARDIAN]: "<:guardian:1500171847327682662>",
  [ROLE_NAMES.AC_FOLLOWER]: "<:ac_follower:1500171934678257775>",
  [ROLE_NAMES.BUG]: "<:abug:1500171986931028068>",
  [ROLE_NAMES.GUARD_DUTY]: "<:guard_duty:1500172043415584920>",
  [ROLE_NAMES.REVOLUTIONARY]: "<:revolutionary:1568587905792737300>",
  [ROLE_NAMES.PARASITE]: "<:parasite:1568584359433343076>",
  [ROLE_NAMES.GNOSIA_SENDER]: "<:gnosian_harbinger:1568587851929751612>",
};

// Emoji used for the "Human" scan/autopsy status. Not a role emoji per se,
// since several different roles all read as "Human" (only Gnosia doesn't).
const HUMAN_EMOJI = "<:human:1523419594390507651>";

// Fixed configuration used when TEST_MODE is enabled.
const TEST_ROLE_CONFIG = {
  gnosiaCount: 1,
  options: {
    engineer: false,
    doctor: true,
    guardian: false,
    acFollower: false,
    bug: false,
    guardDuty: false,
  },
  customRoles: {
    parasite: true,
    revolutionary: false,
    sendGnos: false,
  },
};

const PREFERRED_GNOSIA_GROUPS = [
  ["PLAYER_ID_1", "PLAYER_ID_2"],
  ["PLAYER_ID_1", "PLAYER_ID_6"],
  ["PLAYER_ID_1", "PLAYER_ID_2", "PLAYER_ID_6"],
  ["PLAYER_ID_1", "PLAYER_ID_3"],
  ["PLAYER_ID_5", "PLAYER_ID_10"],
  ["PLAYER_ID_5", "PLAYER_ID_8"],
  ["PLAYER_ID_10", "PLAYER_ID_8"],
  ["PLAYER_ID_2", "PLAYER_ID_6"],
  ["PLAYER_ID_5", "PLAYER_ID_10", "PLAYER_ID_8"],
  ["PLAYER_ID_13", "PLAYER_ID_1"],
  ["PLAYER_ID_13", "PLAYER_ID_11"],
  ["PLAYER_ID_6", "PLAYER_ID_12"],
  ["PLAYER_ID_7", "PLAYER_ID_13"],
];

const MAX_GNOSIA_GROUP_BONUS = 0.05;

// Randomizes assignments without changing the configured role counts.
// Fisher-Yates shuffle algorithm to randomize an array.
function shuffle(array) {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

// Returns the maximum allowed number of Gnosia based on player count.
function getMaxGnosia(playerCount) {
  return Math.floor((playerCount - 3) / 2);
}

function canAssignGnosiaConverter(playerCount, gnosiaCount) {
  return gnosiaCount < getMaxGnosia(playerCount);
}

// Counts how many special roles are enabled in the configuration.
function countSpecialRoles(options) {
  let total = 0;

  if (options.engineer) total += 1;
  if (options.doctor) total += 1;
  if (options.guardian) total += 1;
  if (options.acFollower) total += 1;
  if (options.bug) total += 1;

  // Guard Duty counts as 2 players (pair role).
  if (options.guardDuty) total += 2;

  return total;
}

function getPreferredGnosiaGroups(players, gnosiaCount) {
  const availablePlayerIds = new Set(players.map((player) => player.id));

  return PREFERRED_GNOSIA_GROUPS.filter(
    (group) =>
      group.length <= gnosiaCount && group.every((key) => process.env[key]),
  )
    .map((group) => group.map((key) => process.env[key]))
    .filter((group) => new Set(group).size === group.length)
    .filter((group) =>
      group.every((playerId) => availablePlayerIds.has(playerId)),
    );
}

// Configured player groups only receive a small probability bonus; they are never guaranteed.
function getGnosiaGroupWeight(candidateIds, preferredGroups) {
  const candidateIdSet = new Set(candidateIds);
  const bonus = preferredGroups.reduce(
    (total, group) =>
      group.every((playerId) => candidateIdSet.has(playerId))
        ? total + (group.length === 2 ? 0.01 : 0.015)
        : total,
    0,
  );

  return 1 + Math.min(MAX_GNOSIA_GROUP_BONUS, bonus);
}

function getCombinations(
  values,
  count,
  start = 0,
  selected = [],
  combinations = [],
) {
  if (selected.length === count) {
    combinations.push([...selected]);
    return combinations;
  }

  for (
    let index = start;
    index <= values.length - (count - selected.length);
    index++
  ) {
    selected.push(values[index]);
    getCombinations(values, count, index + 1, selected, combinations);
    selected.pop();
  }

  return combinations;
}

function selectGnosiaPlayers(players, gnosiaCount, random = Math.random) {
  const preferredGroups = getPreferredGnosiaGroups(players, gnosiaCount);
  if (preferredGroups.length === 0)
    return shuffle(players).slice(0, gnosiaCount);

  const combinations = getCombinations(players, gnosiaCount);
  const weights = combinations.map((combination) =>
    getGnosiaGroupWeight(
      combination.map((player) => player.id),
      preferredGroups,
    ),
  );
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  let roll = random() * totalWeight;

  for (let index = 0; index < combinations.length; index++) {
    roll -= weights[index];
    if (roll < 0) return combinations[index];
  }

  return combinations[combinations.length - 1];
}

// Validates whether a role configuration is allowed.
function validateConfig(players, gnosiaCount, options, customRoles = {}) {
  const TEST_MODE = process.env.TEST_MODE === "true";
  const n = players.length;

  const minimumPlayers = TEST_MODE ? 2 : 5;
  if (n < minimumPlayers)
    return [false, `Minimum ${minimumPlayers} joueurs requis.`];
  if (n > 15) return [false, "Maximum 15 joueurs."];

  const maxGnosia = TEST_MODE && n < 5 ? 1 : getMaxGnosia(n);

  if (gnosiaCount < 1) return [false, "Il faut au moins 1 Gnosia."];
  if (gnosiaCount > maxGnosia) {
    return [false, `Trop de Gnosia. Maximum autorisé : ${maxGnosia}.`];
  }

  if (!TEST_MODE && options.guardDuty && n <= 6) {
    return [false, "Les Chargés de Garde sont interdits à 6 joueurs ou moins."];
  }

  const customRoleCount =
    Number(Boolean(customRoles.parasite)) +
    Number(Boolean(customRoles.revolutionary));
  const totalRoles =
    gnosiaCount + countSpecialRoles(options) + customRoleCount;

  if (totalRoles >= n) {
    return [false, "Il doit rester au moins 1 Membre d'équipage simple."];
  }

  return [true, "Configuration valide."];
}

// Generates a valid role configuration based on player count.
function generateRoleConfig(playerCount, random = Math.random) {
  const TEST_MODE = process.env.TEST_MODE === "true";

  // Use fixed config in test mode.
  if (TEST_MODE) {
    const fakePlayers = Array.from({ length: playerCount }, (_, i) => `P${i}`);
    const config =
      playerCount < 5
        ? {
            gnosiaCount: 1,
            options: {
              engineer: false,
              doctor: false,
              guardian: false,
              acFollower: false,
              bug: false,
              guardDuty: false,
            },
            customRoles: {
              parasite: false,
              revolutionary: false,
              sendGnos: false,
            },
          }
        : TEST_ROLE_CONFIG;

    const [valid, reason] = validateConfig(
      fakePlayers,
      config.gnosiaCount,
      config.options,
      config.customRoles,
    );

    if (!valid) {
      throw new Error(`Configuration TEST_ROLE_CONFIG invalide : ${reason}`);
    }

    return config;
  }

  const fakePlayers = Array.from({ length: playerCount }, (_, i) => `P${i}`);
  const maxGnosia = getMaxGnosia(playerCount);

  const possibleConfigs = [];

  // Generate all combinations of role options.
  for (let gnosiaCount = 1; gnosiaCount <= maxGnosia; gnosiaCount++) {
    const possibleOptions = [];

    for (const engineer of [false, true]) {
      for (const doctor of [false, true]) {
        for (const guardian of [false, true]) {
          for (const acFollower of [false, true]) {
            for (const bug of [false, true]) {
              for (const guardDuty of [false, true]) {
                const options = {
                  engineer,
                  doctor,
                  guardian,
                  acFollower,
                  bug,
                  guardDuty,
                };

                // Keep only valid configurations.
                const [valid] = validateConfig(
                  fakePlayers,
                  gnosiaCount,
                  options,
                );

                if (valid) {
                  possibleOptions.push(options);
                }
              }
            }
          }
        }
      }
    }

    // Combine each valid option set with the current Gnosia count.
    for (const options of possibleOptions) {
      possibleConfigs.push({
        gnosiaCount,
        options,
      });
    }
  }

  // Safety check: ensure at least one valid config exists.
  if (possibleConfigs.length === 0) {
    throw new Error("Aucune configuration de rôles valide trouvée.");
  }

  const weights = possibleConfigs.map((config) =>
    playerCount <= 6 && config.options.bug ? 0.5 : 1,
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = random() * totalWeight;

  for (let index = 0; index < possibleConfigs.length; index++) {
    roll -= weights[index];
    if (roll < 0) return possibleConfigs[index];
  }

  return possibleConfigs[possibleConfigs.length - 1];
}

// Assigns roles to players based on a generated configuration.
function assignRoles(players, { mode = "normal" } = {}) {
  const generatedConfig = generateRoleConfig(players.length);
  const { gnosiaCount, options } = generatedConfig;

  const roles = [];

  // Add Gnosia roles.
  for (let i = 0; i < gnosiaCount; i++) {
    roles.push(ROLE_NAMES.GNOSIA);
  }

  // Add optional roles.
  if (options.engineer) roles.push(ROLE_NAMES.ENGINEER);
  if (options.doctor) roles.push(ROLE_NAMES.DOCTOR);
  if (options.guardian) roles.push(ROLE_NAMES.GUARDIAN);
  if (options.acFollower) roles.push(ROLE_NAMES.AC_FOLLOWER);
  if (options.bug) roles.push(ROLE_NAMES.BUG);

  // Guard Duty adds two players with the same role.
  if (options.guardDuty) {
    roles.push(ROLE_NAMES.GUARD_DUTY);
    roles.push(ROLE_NAMES.GUARD_DUTY);
  }

  // Fill remaining slots with basic Crew members.
  while (roles.length < players.length) {
    roles.push(ROLE_NAMES.CREW);
  }

  const gnosiaPlayers = selectGnosiaPlayers(players, gnosiaCount);
  const gnosiaIds = new Set(gnosiaPlayers.map((player) => player.id));
  const remainingPlayers = players.filter(
    (player) => !gnosiaIds.has(player.id),
  );
  const remainingRoles = shuffle(
    roles.filter((roleName) => roleName !== ROLE_NAMES.GNOSIA),
  );
  const result = new Map(
    gnosiaPlayers.map((player) => [player.id, ROLE_NAMES.GNOSIA]),
  );

  remainingPlayers.forEach((player, index) => {
    result.set(player.id, remainingRoles[index]);
  });

  const customRoles = {
    parasite: false,
    revolutionary: false,
    sendGnos: false,
  };
  const simpleCrew = shuffle(
    players.filter((player) => result.get(player.id) === ROLE_NAMES.CREW),
  );

  if (process.env.TEST_MODE === "true") {
    for (const roleName of Object.keys(customRoles)) {
      customRoles[roleName] = Boolean(
        generatedConfig.customRoles?.[roleName],
      );
    }
  } else if (mode === "custom") {
    // Custom roles replace simple crew slots; sendGnos changes a Gnosia's identity instead.
    const candidates = [];

    if (simpleCrew.length > 1) {
      candidates.push("parasite", "revolutionary");
    }
    if (canAssignGnosiaConverter(players.length, gnosiaCount)) {
      candidates.push("sendGnos");
    }

    const validSelections = [];
    for (let mask = 0; mask < 1 << candidates.length; mask++) {
      const selected = candidates.filter((_, index) => mask & (1 << index));
      const playerRoles = selected.filter((role) => role !== "sendGnos").length;
      if (playerRoles <= simpleCrew.length - 1) {
        validSelections.push(selected);
      }
    }

    const selected = validSelections[
      Math.floor(Math.random() * validSelections.length)
    ];
    for (const customRole of selected) {
      customRoles[customRole] = true;
    }
  }

  let nextCrew = 0;
  for (const customRole of ["parasite", "revolutionary"]) {
    if (!customRoles[customRole]) continue;
    const roleName =
      customRole === "parasite" ? ROLE_NAMES.PARASITE : ROLE_NAMES.REVOLUTIONARY;
    result.set(simpleCrew[nextCrew++].id, roleName);
  }

  return {
    roles: result,
    config: { mode, gnosiaCount, options, customRoles },
  };
}

// Determines if a role appears as "Human" when scanned by the Engineer.
// (Only Gnosia are detected as Gnosia.)
function isHumanForScan(role) {
  return role !== ROLE_NAMES.GNOSIA && role !== ROLE_NAMES.GNOSIA_SENDER;
}

function isGnosiaPlayer(game, playerId) {
  return (
    game.roles.get(playerId) === ROLE_NAMES.GNOSIA ||
    game.roles.get(playerId) === ROLE_NAMES.GNOSIA_SENDER ||
    game.gnosiaConverted?.has(playerId) === true
  );
}

// The suspect-path Revolutionary is still human, but information roles detect them as Gnosia.
function appearsAsGnosiaToInformationRoles(game, playerId) {
  return (
    isGnosiaPlayer(game, playerId) ||
    game.revolutionaryPaths?.get(playerId) === "suspect"
  );
}

module.exports = {
  ROLE_NAMES,
  ROLE_EMOJIS,
  HUMAN_EMOJI,
  TEST_ROLE_CONFIG,
  getMaxGnosia,
  canAssignGnosiaConverter,
  countSpecialRoles,
  getPreferredGnosiaGroups,
  getGnosiaGroupWeight,
  selectGnosiaPlayers,
  validateConfig,
  generateRoleConfig,
  assignRoles,
  isHumanForScan,
  isGnosiaPlayer,
  appearsAsGnosiaToInformationRoles,
};
