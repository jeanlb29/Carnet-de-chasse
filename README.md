# Carnet de chasse sous-marine

App web personnelle, installable sur l'écran d'accueil (PWA), utilisable hors ligne.

- Saisie des prises et des sorties (même bredouilles), mode sortie en cours
- Conditions automatiques (Open-Meteo) : vent, houle, eau, marée, coefficient estimé, indice de clarté
- Carte marine (OpenStreetMap + OpenSeaMap), fiches spots, traces GPX
- Statistiques, records, bilan de saison, rappel réglementaire

Aucune donnée personnelle dans ce dépôt : les spots et l'historique sont importés depuis un fichier privé
et restent sur l'appareil (IndexedDB).

Code sans étape de build : HTML, CSS et JavaScript. Leaflet 1.9.4 est inclus dans `vendor/`.

## Synchro Supabase

Les projets Supabase gratuits sont mis en pause après environ 7 jours de faible activité.
La tâche GitHub `.github/workflows/supabase-actif.yml` interroge la base quatre fois par jour pour l'éviter
(fonction `keepalive()` de `supabase.sql`, qui ne lit aucune donnée).

Si le projet est quand même mis en pause, les données sont conservées : sur https://supabase.com/dashboard,
ouvrir le projet puis cliquer sur « Resume project ». L'app continue de marcher hors ligne en attendant.
