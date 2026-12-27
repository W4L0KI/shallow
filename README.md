<p align="center">
  <img src="assets/icon.png" alt="Shallow icon" width="112">
</p>

<h1 align="center">Shallow</h1>

<p align="center">
  A game launcher for Windows: all your games in one place (your own folders, Steam, Epic Games, EA app, Ubisoft Connect, Riot, Battle.net, GOG, Xbox), with beautiful cover art, playtime tracking and a full-screen controller mode.
</p>

<p align="center">
  <a href="https://github.com/W4L0KI/shallow/releases/latest"><b>Download the latest version</b></a>
</p>

![The Shallow library](docs/screenshots/bibliotheque.jpg)

> [!NOTE]
> The app's interface is currently in French only. The French names of the menus are given below where you need them.

## Installation

1. Go to the **[Releases](https://github.com/W4L0KI/shallow/releases/latest)** page.
2. Download **`Shallow-Setup-x.x.x.exe`**.
3. Run it and follow the steps.

Windows may show "Windows protected your PC" because the installer isn't signed yet. Click **More info**, then **Run anyway**.

To update, download the latest version and install it over the old one: your library, favorites and history are kept.

## Features

- **Library**: finds the games in your folders and their executables
- **All your launchers**: Steam, Epic Games, EA app, Ubisoft Connect, Riot Games, Battle.net, GOG and Xbox. Installed games are imported automatically and start through their own launcher (sign-in, updates, anti-cheat). Each launcher can be turned on or off in the settings
- **Automatic artwork**: covers, backgrounds, logos and descriptions, downloaded again on their own if they go missing
- **History**: every session is recorded, even when the game is started from Steam, Epic or another launcher (playtime over 7 days, day streak, chart, top games of the month)
- **Recap**: your month or year in review (top game, ranking, playing habits)
- **Journal**: a note for each session
- **Notes and goal** for each game, with a progress bar towards your target playtime
- **Statuses** (To play, Started, Finished, Dropped) and custom **collections**
- **Quick search** with `Ctrl+K` to start a game from the keyboard
- **Controller mode** (`F11` or the Start/Options button): full-screen interface, Xbox and PlayStation controllers, one row per launcher
- **Backup and transfer**: export all your data to a `.shallow` file and import it on another PC
- Favorites, hidden games, manual adding, filters by status and one-click filters by source

## Screenshots

| Monthly recap | History |
| --- | --- |
| ![Recap: game of the month, ranking and playing habits](docs/screenshots/recap.jpg) | ![History: playtime over 30 days and recent sessions](docs/screenshots/historique.jpg) |

**Controller mode**, full screen, for playing from the couch:

![Full-screen controller mode](docs/screenshots/mode-manette.jpg)

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Quick search |
| `Ctrl+F` or `/` | Filter the library |
| `F11` | Controller mode |
| Arrow keys + `Enter` | Browse and start a game |

## Your data

Everything stays on your PC, in `%APPDATA%\Shallow`: library, images and history. Nothing is sent over the internet, apart from artwork lookups.

A backup is made every day in `%APPDATA%\Shallow\backups` (last 7 days). If your library file goes back to an older version or becomes unreadable, Shallow automatically restores the most recent backup.

## Moving to another PC

1. On the old PC: **Settings → Backup and transfer → Export my data** (*Paramètres → Sauvegarde et transfert → Exporter mes données*). You get a file named `Shallow-sauvegarde-YYYY-MM-DD.shallow`.
2. Copy this file to the new PC (USB drive, cloud, email…) and install Shallow.
3. On the new PC: **Settings → Backup and transfer → Import a backup** (*Paramètres → Sauvegarde et transfert → Importer une sauvegarde*).

The file contains your settings, favorites, statuses, notes, collections, goals, playtime, history and the images you picked yourself. Downloaded artwork isn't included: Shallow fetches it again on its own.

Games are matched even if they are installed in a different folder. A game that isn't installed on the new PC yet gets its data back as soon as it shows up in the library. You can import the same file several times: nothing is counted twice. Before each import, a copy of your library is kept in `%APPDATA%\Shallow\backups`.

## For developers

```bash
npm install
npm start          # run in development
npm run dist       # build the installer in dist/
```
