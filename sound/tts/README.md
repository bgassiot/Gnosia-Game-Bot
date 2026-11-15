# Répliques audio de LeVi

Dépose ici les enregistrements à utiliser à la place du TTS. Formats acceptés :
`.ogg`, `.wav`, `.mp3` et `.flac`. LeVi utilise le clip personnalisé seulement
si tous les éléments d'une réplique sont présents ; sinon, il prononce la
réplique entière avec le TTS.

Les clips sont lus dans l'ordre indiqué par le code. Enregistre les fragments
sans silence au début ni à la fin, sauf pour `connectors/comma` et
`connectors/period`, qui doivent être de courts silences. `connectors/et` doit
contenir le mot « et ».

Les fichiers audio restent ignorés par Git comme les autres contenus de
`sound/`. Les fichiers `.gitkeep` servent uniquement à conserver les dossiers.

## Dossiers

- `phrases/` : annonces entières ou fragments de phrase.
- `names/` : noms de joueurs prononcés.
- `numbers/` : nombres prononcés seuls, nommés par leur valeur (`5.ogg`).
- `roles/` : noms de rôles prononcés.
- `connectors/` : liaisons et pauses pour assembler les éléments variables.

Les noms de fichiers sont en minuscules, sans accents, avec des tirets à la
place des espaces et des `_` des identifiants. Par exemple,
`discussion_start` devient `discussion-start.ogg` et `Fidèle AC` devient
`fidele-ac.ogg`.

## Fragments de phrase

Crée un fichier pour chaque identifiant ci-dessous dans `phrases/`. Les lignes
avec `+` sont assemblées à la lecture ; les noms, nombres et rôles sont lus
depuis leurs dossiers respectifs.

### Mise en place

- `welcome` — « Bienvenue à bord. »
- `crew_count_prefix` — « L'équipage compte »
- `crew_count_suffix` — « voyageurs. »
- `gnosia_count_prefix` — « Le vaisseau abrite »
- `gnosia_count_suffix` — « Gnosia. »
- `roles_prefix` — « Rôles accrédités : »
- `no_accredited_roles` — « Rôles accrédités : aucun. »

### Journée et vote

- `day_number_prefix` — « Nous entamons le jour » + nombre + connecteur `period`
- `discussion_start` — « La phase de discussion commence. Je vous invite à identifier les Gnosia et à les placer en biostase. »
- `discussion_30_seconds` — « Il vous reste trente secondes pour cette discussion. »
- `revote_discussion_30_seconds` — « Il vous reste trente secondes avant le revote. »
- `vote_who_is_gnosia` — « Phase de vote, qui est le Gnosia ? »
- `vote_who_are_gnosia` — « Phase de vote, qui sont les Gnosia ? »
- `tie_prefix` — « Le vote est à égalité entre » + noms séparés par les connecteurs + `period`
- `discussion_before_revote` — « Je vous invite à vous accorder avant le prochain vote. »
- `revote_start` — « Le revote commence. Je vous invite à faire votre choix. »
- `biostasis_prefix` — « La mise en biostase de »
- `biostasis_suffix` — « est confirmée. »

### Nuit et fin de partie

- `time_jump` — « Le saut temporel va commencer. Je vous prie de rester dans vos quartiers. »
- `no_disappearances` — « Aucune disparition n'a été détectée cette nuit. »
- `disappearance_prefix` — « Je vous informe que »
- `disappearance_singular_suffix` — « a disparu. »
- `disappearance_plural_suffix` — « ont disparu. »
- `gnosia_detected` — « Une nouvelle présence Gnosia a été détectée à bord. »
- `human_victory` — « La victoire revient à l'équipage humain. »
- `gnosia_victory` — « Les Gnosia remportent la partie. »
- `infected_victory` — « Tous les autres survivants sont infectés. Les infectés remportent également la partie. »
- `bug_victory_prefix` — « Le Bug, »
- `bug_victory_suffix` — « était une anomalie. Sa survie entraîne la destruction de l'univers. Il remporte la partie. »
- `ac_follower_victory_prefix` — « Le Fidèle AC, »
- `ac_follower_victory_suffix` — « remporte également la partie aux côtés des Gnosia. »

### Capacités

- `supplier_request_prefix` — « Une demande de grâce a été formulée par »
- `supplier_request_suffix` — « Je vous invite à décider collectivement de son sort. »
- `supplier_spared_prefix` — « La majorité a voté pour épargner »
- `supplier_biostasis_prefix` — « La majorité a choisi de maintenir »
- `supplier_biostasis_suffix` — « en biostase. »
- `human_confirmation_prefix` — « Une confirmation d'humanité a été lancée par »
- `human_confirmation_results` — « Les résultats de la confirmation d'humanité sont disponibles. Vous pouvez les consulter. »
- `priority_vote_proposal_prefix` — « Une proposition de vote prioritaire concernant »
- `priority_vote_proposal_middle` — « a été soumise par »
- `priority_vote_accepted_prefix` — « La majorité a validé le vote prioritaire. »
- `priority_vote_accepted_suffix` — « va être placé en biostase. »
- `priority_vote_rejected` — « La majorité a rejeté la proposition de vote prioritaire. »
- `no_vote_proposal_prefix` — « Une proposition visant à exclure »
- `no_vote_proposal_middle` — « du prochain vote a été soumise par »
- `no_vote_accepted_prefix` — « La majorité a décidé d'exclure »
- `no_vote_accepted_suffix` — « du prochain vote. »
- `no_vote_rejected` — « La majorité a rejeté la proposition de ne pas voter. »
- `suspect_biostasis_proposal_prefix` — « Une proposition de mise en biostase des joueurs revendiquant le rôle de »
- `suspect_biostasis_proposal_middle` — « a été soumise par »
- `suspect_biostasis_accepted_prefix` — « La majorité a validé la mise en biostase des suspects revendiquant le rôle de »
- `suspect_biostasis_rejected` — « La majorité a rejeté la proposition de biostase des suspects. »
- `guard_pair_confirmed` — « La déclaration du binôme Chargé de Garde est confirmée. »
- `guard_pair_rejected` — « La déclaration du binôme Chargé de Garde n'a pas été validée. »
- `forced_reveal_request_prefix` — « Une révélation forcée concernant le rôle »
- `forced_reveal_request_middle` — « a été déclenchée par »
- `forced_reveal_claims_prefix` — « À la suite de la révélation forcée, plusieurs membres de l'équipage revendiquent le rôle de »
- `forced_reveal_claim_prefix` — « À la suite de la révélation forcée, un membre de l'équipage revendique le rôle de »
- `forced_reveal_no_claim` — « Aucun membre de l'équipage ne s'est déclaré à la suite de la révélation forcée. »

## Noms, rôles et nombres

Ajoute un clip par nom réellement utilisé dans les parties, dans `names/`.
Le nom doit être prononcé seul. Les inconnus peuvent utiliser
`joueur-inconnu.ogg`.

Ajoute les rôles nécessaires dans `roles/`, prononcés seuls. Exemples :
`gnosia.ogg`, `ingenieur.ogg`, `docteur.ogg`, `ange-gardien.ogg`,
`fidele-ac.ogg`, `bug.ogg`, `charge-de-garde.ogg`, `parasite.ogg`,
`revolutionnaire.ogg`.

Ajoute les nombres utiles dans `numbers/` avec leur valeur comme nom de fichier,
par exemple `1.ogg`, `2.ogg`, jusqu'à `15.ogg`. Un nombre manquant fera revenir
au TTS pour toute la réplique qui le contient.
