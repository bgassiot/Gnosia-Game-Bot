// Defines all role names used in the game.
const ROLE_NAMES = {
  GNOSIA: 'Gnosia',
  CREW: "Membre d'équipage",
  ENGINEER: 'Ingénieur',
  DOCTOR: 'Docteur',
  GUARDIAN: 'Ange Gardien',
  AC_FOLLOWER: 'Fidèle AC',
  BUG: 'Bug',
  GUARD_DUTY: 'Chargé de Garde',
};

// Maps each role to its corresponding Discord emoji.
const ROLE_EMOJIS = {
  [ROLE_NAMES.GNOSIA]: '<:gnosia:1500171673989808238>',
  [ROLE_NAMES.CREW]: '<:crew:1500171711604326440>',
  [ROLE_NAMES.ENGINEER]: '<:engineer:1500171750690783425>',
  [ROLE_NAMES.DOCTOR]: '<:doctor:1500171790834470912>',
  [ROLE_NAMES.GUARDIAN]: '<:guardian:1500171847327682662>',
  [ROLE_NAMES.AC_FOLLOWER]: '<:ac_follower:1500171934678257775>',
  [ROLE_NAMES.BUG]: '<:abug:1500171986931028068>',
  [ROLE_NAMES.GUARD_DUTY]: '<:guard_duty:1500172043415584920>',
};

// Fixed configuration used when TEST_MODE is enabled.
const TEST_ROLE_CONFIG = {
  gnosiaCount: 1,
  options: {
    engineer: false,
    doctor: true,
    guardian: false,
    acFollower: true,
    bug: false,
    guardDuty: false,
  },
};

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

// Validates whether a role configuration is allowed.
function validateConfig(players, gnosiaCount, options) {
  const n = players.length;

  // Player count limits.
  if (n < 5) return [false, 'Minimum 5 joueurs requis.'];
  if (n > 15) return [false, 'Maximum 15 joueurs.'];

  const maxGnosia = getMaxGnosia(n);

  // Validate Gnosia count.
  if (gnosiaCount < 1) return [false, 'Il faut au moins 1 Gnosia.'];
  if (gnosiaCount > maxGnosia) {
    return [false, `Trop de Gnosia. Maximum autorisé : ${maxGnosia}.`];
  }

  // Guard Duty restriction for small games.
  if (options.guardDuty && n <= 5) {
    return [false, 'Les Chargés de Garde sont interdits à 5 joueurs ou moins.'];
  }

  // Ensure at least one basic Crew member exists.
  const totalRoles = gnosiaCount + countSpecialRoles(options);

  if (totalRoles >= n) {
    return [false, "Il doit rester au moins 1 Membre d'équipage simple."];
  }

  return [true, 'Configuration valide.'];
}

// Generates a valid role configuration based on player count.
function generateRoleConfig(playerCount) {
  const TEST_MODE = process.env.TEST_MODE === 'true';

  // Use fixed config in test mode.
  if (TEST_MODE) {
    const fakePlayers = Array.from({ length: playerCount }, (_, i) => `P${i}`);

    const [valid, reason] = validateConfig(
      fakePlayers,
      TEST_ROLE_CONFIG.gnosiaCount,
      TEST_ROLE_CONFIG.options,
    );

    if (!valid) {
      throw new Error(`Configuration TEST_ROLE_CONFIG invalide : ${reason}`);
    }

    return TEST_ROLE_CONFIG;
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
                const [valid] = validateConfig(fakePlayers, gnosiaCount, options);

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
    throw new Error('Aucune configuration de rôles valide trouvée.');
  }

  // Return a random valid configuration.
  return possibleConfigs[Math.floor(Math.random() * possibleConfigs.length)];
}

// Assigns roles to players based on a generated configuration.
function assignRoles(players) {
  const { gnosiaCount, options } = generateRoleConfig(players.length);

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

  // Shuffle roles to randomize assignment.
  const shuffledRoles = shuffle(roles);
  const result = new Map();

  // Assign roles to players.
  players.forEach((member, index) => {
    result.set(member.id, shuffledRoles[index]);
  });

  return {
    roles: result,
    config: { gnosiaCount, options },
  };
}

// Determines if a role appears as "Human" when scanned by the Engineer.
// (Only Gnosia are detected as Gnosia.)
function isHumanForScan(role) {
  return role !== ROLE_NAMES.GNOSIA;
}

module.exports = {
  ROLE_NAMES,
  ROLE_EMOJIS,
  getMaxGnosia,
  countSpecialRoles,
  validateConfig,
  generateRoleConfig,
  assignRoles,
  isHumanForScan,
};