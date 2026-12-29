# Series Graph Episode Ratings

Shows each episode's [Series Graph](https://seriesgraph.com/) community rating as a badge on TV show pages,
coloured by score, with a link to the show on Series Graph. These are votes by Series Graph members, not IMDb or TMDB scores.

## Setup

1. Sign in at [seriesgraph.com/developers](https://seriesgraph.com/developers) and create an API key.
2. Add a connection for the plugin in Caye and paste the key. Caye stores it encrypted.
3. Open a show's episodes. The first time, reload once if the badges don't appear.

Only shows in your library get ratings, and they need a TMDB match in Caye. Episodes are matched by season and episode number, so a show whose seasons are
numbered differently on TMDB (common for anime) can have missing or shifted ratings. Ratings are cached for 12 hours.

The link is shown by a trusted surface, so Caye asks the owner to trust the plugin on install.
