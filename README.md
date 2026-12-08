# Carnet de chasse sous-marine

App web personnelle, installable sur l'écran d'accueil (PWA), utilisable hors ligne.

- Saisie des prises et des sorties (même bredouilles), mode sortie en cours
- Conditions automatiques (Open-Meteo) : vent, houle, eau, marée, coefficient estimé, indice de clarté
- Carte marine (OpenStreetMap + OpenSeaMap), fiches spots, traces GPX
- Statistiques, records, bilan de saison, rappel réglementaire

Aucune donnée personnelle dans ce dépôt : les spots et l'historique sont importés depuis un fichier privé
et restent sur l'appareil (IndexedDB).

Code sans étape de build : HTML, CSS et JavaScript. Leaflet 1.9.4 est inclus dans `vendor/`.
