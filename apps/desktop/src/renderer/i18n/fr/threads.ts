import type { Messages } from "../en/index.ts";
export const threads = {
  history: "Historique des discussions",
  discussions: "Discussions",
  memory: "Mémoire du projet",
  waiting: "En attente d’autorisation",
  working: "En cours",
  unresponsive: "Studio ne répond pas",
  opening: "Ouverture de Studio",
  active: "Studio actif",
  searchThreads: "Rechercher des discussions",
  findThread: "Rechercher une discussion",
  clearSearch: "Effacer la recherche",
  subagent: "Sous-agent",
  paused: "En pause",
  noMatches: "Aucune discussion trouvée",
  noThreads: "Aucune discussion pour le moment.",
  waitingCount: (n: number) => n.toLocaleString("fr-FR") + " en attente d’autorisation",
  worktree: (slug: string) => "Arbre de travail · " + slug,
  age: { now: "à l’instant", minute: " min", hour: " h", day: " j" },
  today: "Aujourd’hui",
  yesterday: "Hier",
  earlier: "Plus tôt",
  activity: {
    file: "fichier",
    files: "fichiers",
    commandFallback: "commande",
    areas: { ToolSearch: "les outils", Glob: "les fichiers", Grep: "le code" },
    changed: (file: string) => "Modification effectuée · " + file,
    command: (command: string, running: boolean) =>
      (running ? "Exécution en cours · " : "Commande exécutée · ") + command,
    read: (file: string, running: boolean) =>
      (running ? "Lecture en cours · " : "Lecture terminée · ") + file,
    edit: (file: string, running: boolean) =>
      (running ? "Modification en cours · " : "Modification demandée · ") + file,
    search: (area: string, detail: string, running: boolean) =>
      (running ? "Recherche en cours dans " : "Recherche terminée dans ") +
      area +
      (detail ? " · " + detail : ""),
    call: (name: string, running: boolean) =>
      (running ? "Appel en cours · " : "Appel terminé · ") + name,
    commands: (n: number) =>
      n.toLocaleString("fr-FR") + (n === 1 ? " commande exécutée" : " commandes exécutées"),
    changes: (n: number) =>
      n.toLocaleString("fr-FR") + (n === 1 ? " fichier modifié" : " fichiers modifiés"),
    reads: (n: number) => n.toLocaleString("fr-FR") + (n === 1 ? " fichier lu" : " fichiers lus"),
    searches: (n: number) =>
      n.toLocaleString("fr-FR") + (n === 1 ? " recherche effectuée" : " recherches effectuées"),
    actions: (n: number, other: boolean) =>
      n.toLocaleString("fr-FR") +
      (other ? (n === 1 ? " autre action" : " autres actions") : n === 1 ? " action" : " actions"),
  },
  tokens: (n: number) => n.toLocaleString("fr-FR") + (n > 1 ? " jetons" : " jeton"),
  gib: (size: string) => size + " Gio",
  memoryUsed: (size: string) => size + " utilisés",
  memoryFree: (size: string) => size + " disponibles",
  memoryThreshold: (gib: number) =>
    "La mémoire disponible est inférieure au seuil de " +
    gib.toLocaleString("fr-FR") +
    " Gio défini pour Studio.",
  reviewMap: (name: string) => "Examiner " + name,
  captureMap: (name: string) => "Capturer " + name,
  lowMemoryWarning: (memory: string) =>
    memory +
    ". Studio peut utiliser 3 Gio supplémentaires. Son ouverture risque de ralentir votre ordinateur.",
  target: { live: "Production", staging: "Préproduction" },
  destination: { live: "production", staging: "préproduction" },
  reviewTarget: {
    live: "Examiner la mise en production",
    staging: "Examiner la mise en préproduction",
  },
  lastPublished: (target: string, version: number) =>
    "Dernière publication en " + target + " · v" + version,
  publish: "Publier",
  closeStudio: "Fermer Studio",
  openingStudio: "Ouverture de Studio…",
  openStudio: "Ouvrir Studio",
  serverError: "Le serveur n’a pas répondu.",
  resumeThread: "Reprendre la discussion",
  pauseThread: "Mettre la discussion en pause",
  pauseHint: "Mettre la discussion en pause et fermer Studio et le compilateur associés",
  resume: "Reprendre",
  retryCleanup: "Réessayer le nettoyage",
  confirmCleanup: "Réessayer le nettoyage ?",
  confirmPause: "Mettre la discussion en pause ?",
  pauseEffect:
    "La mise en pause interrompt le travail dans cette discussion et ferme Studio et le compilateur associés.",
  pauseResume:
    "Votre discussion et votre arbre de travail restent accessibles. Reprenez la discussion pour envoyer le prochain message.",
  cancel: "Annuler",
  recover: "Studio ne répond pas. Fermez-le puis rouvrez-le pour reprendre le travail.",
  rojoReady: "Rojo et l’extension sont prêts",
  mapEdits: "Modifications de la carte",
  reviewBranch: "Examiner la branche",
  historyError: "Impossible de lire l’historique des publications du projet.",
  lowMemory: "Mémoire insuffisante",
  openAnyway: "Ouvrir quand même",
  saveEdits: "Enregistrez d’abord vos modifications dans Studio.",
  interrupted: "Un tour interrompu ne sera pas relancé.",
  rojoPort: "Port Rojo",
  companion: "Extension",
  acceptedBy: (name: string) => "Publication approuvée par " + name,
  location: (universe: string, place: string) => "Univers " + universe + " · Lieu " + place,
  promoteThread: (version: number) =>
    "Pour mettre la version " +
    version +
    " en production, ouvrez la discussion qui l’a publiée en préproduction.",
  reviewPublication: (dest: string) => "Examiner la publication en " + dest,
  published: (target: string, version: number, commit: string) =>
    target + " · v" + version + " publiée à partir du commit " + commit + ".",
  uploadError: (dest: string) =>
    "Impossible de confirmer l’envoi. Vérifiez la version en " + dest + " avant de réessayer.",
  promoting: (version: number | null) =>
    "Vous allez mettre en production la version " +
    version +
    " de préproduction. Les joueurs auront accès à cette même version dans le jeu.",
  universeId: (target: string) => target + " · ID de l’univers",
  placeId: (target: string) => target + " · ID du lieu",
  confirmPublication: (dest: string) => "Confirmer la mise en " + dest + "…",
  promoteOrStage: (version: number) =>
    "Mettez en production la version " +
    version +
    " de préproduction ou publiez le commit actuel de cette discussion en préproduction.",
  publicationHistory: "Historique des publications",
  projectPublications: "Publications du projet",
  noVersions: "Aucune version publiée pour le moment.",
  stageFirst:
    "Publiez d’abord en préproduction. La mise en production nécessite une seconde approbation.",
  alreadyLive:
    "La dernière version de préproduction est en ligne. Publiez une nouvelle version en préproduction pour continuer.",
  stageNew: "Publiez une nouvelle version en préproduction pour pouvoir la mettre en ligne.",
  publishRoblox: "Publier sur Roblox",
  cloudKey: "Clé Open Cloud du projet",
  reuseKey: "Laissez ce champ vide pour réutiliser la clé enregistrée",
  enterKey: "Saisissez votre clé Open Cloud",
  expired: "Cet examen a expiré. Revenez aux publications pour consulter l’état actuel.",
  decline: "Refuser",
  publications: "Publications",
  awaiting: "En attente de publication…",
  promote: "Mettre en production",
  keyBefore: "Utilisez une seule clé avec l’autorisation",
  keyAfter:
    "pour la préproduction et la production. Une fois l’envoi réussi, l’application chiffre la clé de ce projet sur cet ordinateur et remplace la clé précédente.",
  fastForward: "Approuvez la fusion pour avancer la branche locale du projet jusqu’à ce commit.",
  close: "Fermer",
  mergeFailed: "La fusion a échoué. Examinez à nouveau la branche.",
  merging: "Fusion en cours…",
  approveMerge: "Approuver et fusionner",
  merged: (branch: string, commit: string) =>
    "Fusion dans " + branch + " au commit " + commit + ".",
  screenshotError: "Capture d’écran indisponible. Relancez ce scénario.",
  loadingScreenshot: "Chargement de la capture d’écran…",
  filmError: "Vidéo indisponible. Relancez ce scénario.",
  loadingFilm: "Chargement de la vidéo…",
  filmUnplayable:
    "Impossible de lire la vidéo ici. Téléchargez-la pour la regarder dans un lecteur vidéo.",
  download: "Télécharger le MP4",
  commitDiff: "Modifications du commit",
  noChanges: "Aucune modification depuis le commit de référence.",
  evidence: "Résultats des tests en jeu",
  noEvidence:
    "Aucun verdict ni capture d’écran pour ce commit. Pour joindre des résultats, lancez un scénario sur la branche de la discussion sans modifications non validées.",
  twoPlayers: "2 joueurs",
  noScreenshots: "Aucune capture d’écran disponible.",
  film: "Vidéo",
  player: (player: string) => "Joueur " + player,
  filmLabel: (scenario: string, player: number) => "Vidéo de " + scenario + ", joueur " + player,
  frames: (n: number) =>
    n.toLocaleString("fr-FR") + (n > 1 ? " images capturées" : " image capturée") + " · Sans son",
  verdict: { PASS: "RÉUSSITE", FAIL: "ÉCHEC", INCONCLUSIVE: "NON CONCLUANT" },
  device: { phone: "téléphone", tablet: "tablette" },
  copyCode: "Copier le code",
  copyLink: "Copier le lien",
  copyMarkdown: "Copier le Markdown",
  copied: "Copié",
  copyFailed: "Échec de la copie",
  copy: "Copier",
  diagram: "Diagramme",
  source: "Source",
  diagramError: "Impossible d’afficher le diagramme. Le code source s’affiche à la place.",
  plainText: "texte",
  openSender: (id: string) => "Ouvrir la discussion d’origine · " + id,
  from: (name: string) => "De " + name,
  openThread: (id: string) => "Ouvrir la discussion · " + id,
  actionCount: (n: number) => n.toLocaleString("fr-FR") + (n > 1 ? " actions" : " action"),
  memoryUpdated: (title: string) => "Mémoire du projet mise à jour · " + title,
  studioSource: (hash: string) => "SHA-256 du code source de Studio · " + hash,
  playtest: (scenario: string) => "Test en jeu · " + scenario,
  buildPassed: "Compilation réussie.",
  runCommand: "Exécuter une commande",
  editFiles: "Modifier les fichiers",
  you: "Vous",
  turn: "Tour",
  turnCost: "Coût du tour",
  usage: "Utilisation du tour",
  error: "Erreur",
  hub: "Centre de contrôle",
  turnStopped: "Tour arrêté.",
  serverStopped: "Le serveur s’est arrêté avant la fin de ce tour.",
  running: "Ce tour est toujours en cours.",
  continuing: "Reprise après le redémarrage du serveur.",
  assetStaged: "Ressource prête à être examinée.",
  mp4Saved: "MP4 enregistré",
  loadingMessages: "Chargement des messages précédents…",
  retryMessages: "Réessayer de charger les messages précédents",
  showMessages: "Afficher tous les messages précédents",
  empty: "Sur quoi souhaitez-vous travailler ?",
  thinking: "Réflexion en cours",
} satisfies Messages["threads"];
