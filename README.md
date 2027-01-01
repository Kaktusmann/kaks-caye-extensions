# Kak's Caye Extensions

Extensions for Caye.

## Install

Add this source in Caye:

```
https://raw.githubusercontent.com/Kaktusmann/kaks-caye-extensions/main/index.json
```

## Plugins

| Plugin | Description |
| --- | --- |
| [r/anime Discussion](plugins/ranime-discussion) | Button on the Now playing card that opens the r/anime discussion for the tracked episode |
| [Anime Watch Order](plugins/watch-order) | Graph of an anime's related seasons, movies and OVAs from AniList or MyAnimeList, with your list statuses |
| [Series Graph](plugins/seriesgraph-ratings) | Series Graph ratings on each episode of the TV shows in your library, episode rating from its menu, and optional show and movie rating sync |
| [LiveChart Schedule](plugins/livechart-schedule) | Japan broadcast, simulcast and dub release times for anime, for Caye's Release times setting |

For **YouTube Music**, use [Backreef's plugin](https://github.com/backreef/extensions) instead of the copy in this repository.
The copy is not listed in this source.

## Development

Each plugin lives in `plugins/<name>/` with a `manifest.json`, `backend.js`, `LICENSE` and optional `assets/`.

```sh
caye package test --dir plugins/<name> --verbose
```

## Releasing

Bump `version` in `manifest.json` and `package.json`, then:

```sh
node scripts/release.mjs <name> Kaktusmann/kaks-caye-extensions
git add index.json zips icons && git commit && git push
```

The script packs the plugin into `zips/`, copies its icon to `icons/` and updates `index.json`.
