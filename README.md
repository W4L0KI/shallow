<p align="center">
  <img src="assets/icon.png" alt="Icône de Shallow" width="112">
</p>

<h1 align="center">Shallow</h1>

<p align="center">
  Launcher de jeux pour Windows : tous tes jeux au même endroit (tes dossiers, Steam, Epic Games, EA app, Ubisoft Connect, Riot, Battle.net, GOG, Xbox), avec de belles jaquettes, ton temps de jeu et un mode manette plein écran.
</p>

<p align="center">
  <a href="https://github.com/W4L0KI/shallow/releases/latest"><b>Télécharger la dernière version</b></a>
</p>

![La bibliothèque de Shallow](docs/screenshots/bibliotheque.jpg)

## Installation

1. Va sur la page **[Releases](https://github.com/W4L0KI/shallow/releases/latest)**.
2. Télécharge **`Shallow-Setup-x.x.x.exe`**.
3. Lance-le et suis l'installation.

Windows peut afficher « Windows a protégé votre ordinateur » : l'installateur n'est pas encore signé. Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Pour mettre à jour, télécharge la dernière version et installe-la par-dessus : ta bibliothèque, tes favoris et ton historique sont conservés.

## Fonctionnalités

- **Bibliothèque** : détecte les jeux de tes dossiers et leur exécutable
- **Tous tes launchers** : Steam, Epic Games, EA app, Ubisoft Connect, Riot Games, Battle.net, GOG et Xbox. Les jeux installés sont importés automatiquement et se lancent via leur launcher (connexion, mises à jour, anti-triche). Un interrupteur par launcher dans les Paramètres
- **Jaquettes automatiques** : covers, fonds, logos et descriptions, re-téléchargés tout seuls s'ils manquent
- **Historique** : chaque session est enregistrée, même quand le jeu est lancé depuis Steam, Epic ou un autre launcher (temps sur 7 jours, série de jours, graphique, top du mois)
- **Récap** : bilan du mois ou de l'année (jeu phare, classement, habitudes de jeu)
- **Journal** : une note pour chaque session
- **Notes et objectif** par jeu, avec une barre de progression vers le temps visé
- **Statuts** (À faire, Commencé, Terminé, Abandonné) et **collections** personnalisées
- **Recherche rapide** `Ctrl+K` pour lancer un jeu au clavier
- **Mode manette** (`F11` ou bouton Start/Options) : interface plein écran, manettes Xbox et PlayStation, une rangée par launcher
- **Sauvegarde et transfert** : exporte toutes tes données dans un fichier `.shallow` et importe-les sur un autre PC
- Favoris, jeux masqués, ajout manuel, filtre par source en un clic et par statut

## Captures

| Récap du mois | Historique |
| --- | --- |
| ![Récap : jeu du mois, classement et habitudes de jeu](docs/screenshots/recap.jpg) | ![Historique : temps de jeu sur 30 jours et sessions récentes](docs/screenshots/historique.jpg) |

**Mode manette**, plein écran, pour jouer depuis le canapé :

![Mode manette plein écran](docs/screenshots/mode-manette.jpg)

## Raccourcis

| Raccourci | Action |
| --- | --- |
| `Ctrl+K` | Recherche rapide |
| `Ctrl+F` ou `/` | Filtrer la bibliothèque |
| `F11` | Mode manette |
| Flèches + `Entrée` | Naviguer et lancer un jeu |

## Données

Tout reste sur ton PC, dans `%APPDATA%\Shallow` : bibliothèque, images et historique. Rien n'est envoyé sur internet, à part la recherche des jaquettes.

Une copie de secours est faite chaque jour dans `%APPDATA%\Shallow\backups` (les 7 derniers jours). Si le fichier de ta bibliothèque revient à une ancienne version ou devient illisible, Shallow remet automatiquement la copie la plus récente.

## Changer de PC

1. Sur l'ancien PC : **Paramètres → Sauvegarde et transfert → Exporter mes données**. Tu obtiens un fichier `Shallow-sauvegarde-AAAA-MM-JJ.shallow`.
2. Copie ce fichier sur le nouveau PC (clé USB, cloud, e-mail…) et installe Shallow.
3. Sur le nouveau PC : **Paramètres → Sauvegarde et transfert → Importer une sauvegarde**.

Le fichier contient tes paramètres, favoris, statuts, notes, collections, objectifs, ton temps de jeu, ton historique et les images que tu as choisies toi-même. Les jaquettes téléchargées ne sont pas dedans : Shallow les récupère tout seul.

Les jeux sont retrouvés même s'ils sont installés dans un autre dossier. Un jeu pas encore installé sur le nouveau PC récupère ses données dès qu'il apparaît dans la bibliothèque. Tu peux importer le même fichier plusieurs fois : rien n'est compté en double. Avant chaque import, une copie de ta bibliothèque est gardée dans `%APPDATA%\Shallow\backups`.

## Pour les développeurs

```bash
npm install
npm start          # lancer en développement
npm run dist       # créer l'installateur dans dist/
```
