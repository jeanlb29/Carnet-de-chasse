// Valeurs de départ reprises de ton Google Sheet (onglets Saisie, Mailles et MesCoins).
// Modifiables ensuite dans l'onglet Réglages.
const DEFAULT_SPECIES = [
  ['Bar', 42], ['Daurade Royale', 23], ['Daurade Grise', 23], ['Daurade Rose', 40],
  ['Lieu Jaune', 42], ['Mulet', 30], ['Sar', 25], ['Rouget', 15], ['Vieille', null],
  ['Turbot', 30], ['Sole', 25], ['Araignée', 6], ['Homard', 9],
];

// Tes spots ne sont pas dans le code (dépôt public) : ils arrivent par l'import de ton fichier de données.
const DEFAULT_SPOTS = [];

// L'historique du Google Sheet est dans ton fichier de données privé (carnet-initial.json).
const SHEET_HISTORY = [];

// Identifiants fixes : les mêmes sur le PC et le téléphone, donc pas de doublons à la synchro.
const slugId = (prefix, name) => prefix + '-' + name.normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Relation taille-poids W(g) = a × L(cm)^b, valeurs moyennes publiées (FishBase).
// L'app affine "a" avec tes propres prises dès que tu en as 3 mesurées et pesées.
const LENGTH_WEIGHT = {
  'Bar': [0.0096, 3.04], 'Daurade Royale': [0.0137, 2.97], 'Daurade Grise': [0.0153, 2.98],
  'Daurade Rose': [0.0125, 3.0], 'Sar': [0.0145, 3.0], 'Mulet': [0.0089, 3.03], 'Lieu Jaune': [0.0076, 3.07],
  'Vieille': [0.0123, 3.07], 'Rouget': [0.0089, 3.15], 'Turbot': [0.0137, 3.1], 'Sole': [0.0068, 3.1],
};

// Réglementation pêche de loisir, Atlantique au sud du 48°N (Concarneau, Glénan). Vérifiée en décembre 2026.
// Les règles changent souvent : toujours vérifier auprès de la DIRM avant de partir.
const REGULATION = {
  updated: 'décembre 2026',
  zone: 'Atlantique au sud du 48°N (sud de la pointe de Lervily : Concarneau, Glénan)',
  species: {
    'Bar': { maille: 42, quota: 2, mark: true, watch: [['02-01', '03-31']],
      note: 'Pas de fermeture au sud du 48°N selon la FFESSM. Une source parle d\'une fermeture du 1er février au 31 mars : à vérifier.' },
    'Lieu Jaune': { maille: 42, quota: 2, mark: true, closed: [['01-01', '04-30']],
      note: 'Fermé du 1er janvier au 30 avril.' },
    'Daurade Royale': { maille: '23 à 25', mark: true, note: 'Les sources récentes ne donnent pas la même maille (23 ou 25 cm).' },
    'Sar': { maille: 23 },
    'Sole': { mark: true },
    'Daurade Rose': { note: 'Espèce « sensible » : déclaration RecFishing demandée en 2026, obligation levée en mai selon certaines sources.' },
  },
  sources: [
    ['FFESSM : réglementation bar 2026', 'https://peche.ffessm.fr/actualites/reglementation-bar-2026'],
    ['Pêche Plaisance 44 : tailles, quotas, marquage 2026', 'https://peche-plaisance44.fr/reglementation-peche-en-mer-2026-tailles-quotas-recfishing/'],
    ['Direct Matin : nouveaux quotas et RecFishing', 'https://www.directmag.com/agriculture-elevage-chasse-peche/info20367/peche-loisir-mer-nouveaux-quotas-abandon-recfishing.html'],
  ],
};
