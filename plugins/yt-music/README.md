# YouTube Music

Metadata provider for Caye. Finds artists, albums and tracks on YouTube Music and fills in covers, years and track lists.

- **Search:** artists and albums, with the best exact artist match first.
- **Details:** albums (ordered tracks, durations, album artist), artists (bio, picture) and tracks.
- **Identifiers:** `ytm_artist` and `ytm_album`, plus `ytm_track` on tracks.
- **Network:** public data from `music.youtube.com` and its image hosts. No login or cookies.
