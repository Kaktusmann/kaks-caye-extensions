# YouTube Music

Metadata and playback provider for Caye. Finds artists, albums and tracks on YouTube Music, fills in covers, years and track lists, and streams audio through yt-dlp.

- **Search:** artists and albums, with the best exact artist match first.
- **Details:** albums (ordered tracks, durations, album artist), artists (bio, picture) and tracks.
- **Identifiers:** `ytm_artist` and `ytm_album`, plus `ytm_track` on tracks.
- **Network:** public data from `music.youtube.com` and its image hosts. No login or cookies.
- **Playback:** the `source` provider resolves a track to a direct audio URL with the `yt-dlp` tool (AAC/M4A or Opus). `yt-dlp` must be installed and approved in Caye's settings. Approach based on Backreef's YouTube Music plugin.
