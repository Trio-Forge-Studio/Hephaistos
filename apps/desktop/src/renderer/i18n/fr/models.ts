import type { Messages } from "../en/index.ts";
export const models = {
  invalidModel: "Saisissez un identifiant de modèle valide, sans espaces.",
  duplicateModel: "Ce modèle figure déjà dans la liste.",
  modelId: "Identifiant du modèle",
  addModel: "Ajouter un modèle",
  add: "Ajouter",
  cancel: "Annuler",
  installing: "Installation…",
  install: (name: string) => "Installer " + name,
  installError: "Échec de l’installation. Vérifiez votre connexion et réessayez.",
  efforts: {
    none: "Aucun",
    minimal: "Minimal",
    low: "Faible",
    medium: "Moyen",
    high: "Élevé",
    xhigh: "Très élevé",
    max: "Max",
    ultra: "Ultra",
    persistent: "Persistant",
  },
  reasoning: "Effort de raisonnement",
  supervised: "Ce modèle fonctionne en mode supervisé car il ne prend pas en charge le mode Auto.",
  modes: {
    ask: {
      label: "Supervisé",
      description:
        "Demander votre autorisation avant chaque modification, commande ou appel d’outil.",
    },
    acceptEdits: {
      label: "Modifications autorisées",
      description:
        "Autoriser les modifications dans l’arbre de travail. Demander votre autorisation avant chaque commande ou appel d’outil.",
    },
    auto: {
      label: "Auto",
      description:
        "Laisser le fournisseur approuver les actions courantes. Demander votre autorisation si la vérification automatique est indisponible.",
    },
    full: {
      label: "Accès complet",
      description:
        "Exécuter les commandes, modifier les fichiers et utiliser les outils sans confirmation. La publication nécessite toujours votre autorisation.",
    },
  },
  permissionMode: "Mode d’autorisation",
  permissions: "Autorisations",
  unavailable: (name: string) => name + " · Indisponible",
  fastMode: "Mode rapide",
  fastBadge: "Rapide",
  fastUnavailable: "Mode rapide indisponible pour ce modèle",
  fast: "Rapide",
  composerEffort: "Effort de raisonnement pour la saisie",
  noProviders: "Aucun fournisseur activé",
  noMatches: "Aucun modèle correspondant",
  starHint: "Cliquez sur l’étoile d’un modèle pour l’ajouter ici.",
  clearSearch: "Effacer la recherche",
  browse: "Parcourir les modèles",
  signIn: (name: string) => "Connectez-vous à " + name + " dans Paramètres → Fournisseurs.",
  noVisible: (name: string) => "Aucun modèle visible pour " + name + ".",
  addCustom: "Ajouter un modèle personnalisé",
  picker: "Sélecteur de modèle",
  search: "Rechercher des modèles",
  searchPlaceholder: "Rechercher des modèles…",
  closePicker: "Fermer le sélecteur",
  escape: "Échap",
  favorites: "Favoris",
  customTitle: "Ajouter un modèle personnalisé",
  addTo: (name: string) => "Ajouter un modèle à " + name,
  effort: (name: string) => "Effort de raisonnement pour " + name,
  favorite: (name: string) => "Ajouter " + name + " aux favoris",
  scriptModel: "Modèle 3D",
  blender: "Préréglages de Blender",
  textModel: "Modèle de texte",
  automatic: "Automatique",
  cleanupModel: "Modèle de correction",
  sameAsText: "Identique au modèle de texte",
  defaultModel: "Modèle par défaut",
  providerDefault: "Choix du fournisseur",
  choose3d: "Choisissez un modèle 3D disponible.",
  cleanupFallback: "La correction utilisera le modèle de texte.",
  threadFallback: "Les nouvelles discussions utiliseront le modèle par défaut du fournisseur.",
  models: "Modèles",
  filter: "Filtrer les modèles",
  disableAll: "Tout désactiver",
  enableAll: "Tout activer",
  hidden: (count: number) => count.toLocaleString("fr-FR") + (count > 1 ? " masqués" : " masqué"),
  emptyFilter: "Aucun modèle correspondant.",
  emptyProvider: "Le fournisseur n’a encore indiqué aucun modèle.",
  allModels: "Tous les modèles",
  hiddenGroup: "Masqués dans le sélecteur",
  removeFavorite: "Retirer des favoris",
  addFavorite: "Ajouter aux favoris",
  removeModel: (name: string) => "Supprimer " + name,
  removeCustom: "Supprimer le modèle personnalisé",
  moveUp: "Monter",
  moveDown: "Descendre",
  moveModelUp: (name: string) => "Monter " + name,
  moveModelDown: (name: string) => "Descendre " + name,
  enable: (name: string) => "Activer " + name,
  keyDescription: {
    openai: "Miniatures, icônes et images",
    elevenlabs: "Effets sonores et musique",
  },
  replaceKey: "Remplacer",
  overrideKey: "Définir une clé pour ce projet",
  addKey: "Ajouter une clé",
  missingKey: "Aucune clé",
  projectKey: "Clé du projet",
  usingDefault: "Clé par défaut utilisée",
  defaultSaved: "Clé par défaut enregistrée",
  connectError:
    "Impossible de se connecter à ElevenLabs. Réessayez ou saisissez une clé manuellement.",
  invalidKey: "Saisissez une clé sans espaces.",
  keyError: "Impossible de mettre à jour la clé. Vérifiez le stockage sécurisé de cet appareil.",
  keyStatus: (name: string) => "État de la clé " + name,
  removeKey: (name: string) => "Supprimer la clé " + name,
  keyAction: (action: string, name: string) => action + " (" + name + ")",
  remove: "Supprimer",
  connect: "Se connecter avec ElevenLabs",
  verifyKey:
    "Terminez la connexion dans votre navigateur. Gardez cette page ouverte pendant qu’ElevenLabs vérifie votre clé.",
  approveKey: (project: boolean, saved: boolean) =>
    "Dans votre navigateur, approuvez une nouvelle clé " +
    (project ? "pour ce projet." : "par défaut.") +
    (saved ? " Une fois approuvée, elle remplacera la clé enregistrée." : "") +
    " L’interface en ligne de commande d’ElevenLabs utilise votre presse-papiers et un fichier temporaire. Rofoundry supprime ce fichier et enregistre la clé chiffrée sur cet appareil.",
  waiting: "En attente d’approbation…",
  continueBrowser: "Continuer dans le navigateur",
  apiKey: (name: string) => "Clé API " + name,
  pasteKey: (name: string) => "Collez la clé API " + name,
  removeOverride:
    "Supprimer la clé du projet ? Le projet utilisera la clé par défaut si elle existe.",
  removeDefault:
    "Supprimer cette clé par défaut ? Les projets qui ont leur propre clé continueront de l’utiliser.",
  saveKey: "Enregistrer la clé",
  confirmRemoval: "Confirmer la suppression",
  assetKeys: "Clés API pour les ressources",
  defaultKeys: "Clés API par défaut",
  projectKeysHint: "Les clés du projet remplacent les clés par défaut sur cet appareil.",
  defaultKeysHint:
    "Tous les projets de cet appareil utilisent ces clés chiffrées, sauf si vous définissez une clé propre au projet.",
  checkingKeys: "Vérification des clés…",
  readKeysError: "Impossible de lire les paramètres des clés API.",
  threshold: "Seuil de mémoire pour Studio",
  gib: "Gio",
  save: "Enregistrer",
  memoryHelp: (threshold: string) =>
    "Si la mémoire libre passe sous ce seuil, les lancements automatiques de Studio et les tests à deux joueurs sont suspendus. Vous pouvez toujours ouvrir Studio manuellement. Le seuil par défaut est de " +
    threshold +
    " Gio.",
  positiveNumber: "Saisissez un nombre supérieur à zéro.",
  thresholdError: "Impossible d’enregistrer le seuil. Réessayez.",
  switchError:
    "Impossible de changer d’environnement. Terminez les envois en cours et actualisez la liste.",
  environment: "Environnement des agents",
  refresh: "Actualiser",
  switchHint:
    "Rofoundry se recharge quand vous changez d’environnement. Chaque environnement conserve ses projets, ses discussions et ses connexions aux fournisseurs. Studio s’exécute toujours sous Windows.",
  current: "Actuel",
  switchTo: (name: string) => "Utiliser " + name,
  waitProject: "Attendez la fin de la création du projet avant de changer d’environnement.",
  stopAgents:
    "Arrêtez les agents actifs et fermez les sessions Studio avant de changer d’environnement.",
  starting: (name: string) => "Démarrage de " + name + "…",
  linux: "Configuration de Linux",
  installDebian: "Aucune distribution WSL2 détectée. Installez Debian avec",
  finishSetup: ", terminez la configuration dans un terminal et actualisez la liste.",
  distribution:
    "Choisissez une distribution x64 de confiance avec un compte Linux standard. Le serveur et les agents s’y exécutent et peuvent recevoir des clés pour les opérations demandées. Le premier démarrage peut prendre quelques minutes, le temps de télécharger les outils.",
  debian: "Pour Debian 13, installez les prérequis sous Linux.",
  states: {
    current: "À jour",
    missing: "Non installée",
    update: "Mise à jour disponible",
    repair:
      "Autorisez l’écriture dans le dossier de contenu de Studio avant de réparer les icônes.",
    newer: "Mettez Rofoundry à jour pour utiliser cette version plus récente de l’extension.",
    conflict:
      "Déplacez le fichier non reconnu hors du dossier Plugins, puis relancez la vérification.",
  },
  actions: {
    missing: "Installer l’extension",
    update: "Mettre à jour l’extension",
    repair: "Réparer les icônes",
  },
  pluginError: "Impossible de mettre à jour l’extension Studio.",
  installation: "Installation",
  checkAgain: "Vérifier à nouveau",
  pluginReadError: "Impossible de lire les informations d’installation de l’extension Studio.",
  checkingInstallation: "Vérification de l’installation…",
  pluginFile: "Fichier de l’extension",
  copied: "Copié",
  copyPath: "Copier le chemin",
  studioSessions: "Sessions Studio",
  connected: (count: number) =>
    count.toLocaleString("fr-FR") + (count > 1 ? " connectées" : " connectée"),
  openPanel: "Ouvrir le panneau à la connexion",
  usage: "Utilisation",
  enableUsage:
    "Pour voir l’activité d’un fournisseur, activez l’accès à ses données d’utilisation.",
  filterProvider: "Filtrer par fournisseur",
  allProviders: "Tous les fournisseurs",
  period: "Période",
  days: (count: number) => (count === 1 ? "24 h" : count + " j"),
  metric: "Indicateur",
  metrics: {
    Cost: "Coût",
    Tokens: "Jetons",
    Limits: "Limites",
  },
  groups: {
    Model: "Modèle",
    Day: "Jour",
  },
  refreshUsage: "Actualiser les données d’utilisation",
  checkingLimits: "Vérification des limites du forfait…",
  readingUsage: "Lecture des données d’utilisation locales…",
  usageError: "Impossible de charger les données d’utilisation. Actualisez la page pour réessayer.",
  loginLimits: "Connectez-vous dans les Paramètres pour voir les limites du forfait.",
  installLimits: "Installez ce fournisseur dans les Paramètres pour voir les limites du forfait.",
  noLimits: "Ce compte n’a fourni aucune limite de forfait.",
  unreachable: "Impossible de joindre ce fournisseur.",
  window: (label: string) => {
    if (label === "Current window") return "Période en cours";
    return label
      .replace(/^Weekly(?= · |$)/, "Par semaine")
      .replace(/^(\d+)-hour$/, "$1 h")
      .replace(/^(\d+) minutes$/, "$1 min");
  },
  remaining: (name: string, label: string) => "Quota restant pour " + name + " · " + label,
  percent: (value: string) => value + " %",
  left: (amount: number) => (amount > 1 ? "restants" : "restant"),
  resets: (date: string) => "Réinitialisation le " + date,
  skipped: (count: number) =>
    "Impossible de lire " +
    count.toLocaleString("fr-FR") +
    (count > 1 ? " fichiers locaux." : " fichier local."),
  emptyUsage: "Aucune utilisation locale enregistrée pour cette période.",
  sessions: (count: number) =>
    count.toLocaleString("fr-FR") + (count > 1 ? " sessions" : " session"),
  estimate: "Estimation API",
  estimateHint:
    "Estimation en USD d’après les sessions locales aux tarifs standard de l’API, hors suppléments liés à la vitesse et à la taille du contexte.",
  excluded: (count: string, single: boolean) =>
    count + (single ? " jeton exclu, tarif inconnu." : " jetons exclus, tarif inconnu."),
  shareOf: (percent: string, cost: boolean) => percent + (cost ? " du coût" : " des jetons"),
  tokens: (formatted: string, count: number) => formatted + (count > 1 ? " jetons" : " jeton"),
  unpriced: "Tarif inconnu",
  chartTitle: (hourly: boolean, cost: boolean) =>
    (cost ? "Coût" : "Jetons traités") + (hourly ? " par heure" : " par jour"),
  chartLabel: (hourly: boolean, cost: boolean) =>
    (cost ? "Coût" : "Jetons") + " par fournisseur et " + (hourly ? "par heure" : "par jour"),
  totals: "Totaux",
  processed: "Jetons traités",
  parts: {
    Input: "Entrée",
    "Cache read": "Lecture du cache",
    "Cache write": "Écriture dans le cache",
    Output: "Sortie",
  },
  byType: (cost: boolean) => (cost ? "Coût par type" : "Jetons par type"),
  breakdown: "Répartition",
  groupBy: "Regrouper par",
  hour: "Heure",
  share: "Part",
} satisfies Messages["models"];
