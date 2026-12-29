# Series Graph

Two-way rating sync with [Series Graph](https://seriesgraph.com/) (movies go to its sister site Films Graph), and
each episode's community rating as a badge on TV show pages, coloured by score.

## Setup

**Episode ratings only:** add a Series Graph connection in Caye and choose **Sign in**. Such a sign-in can't see or
change your ratings.

**Rating sync too:** turn on **Sync my ratings** first, then choose **Sign in**.

An administrator who wants nobody else to set anything up can instead create an API key at
[seriesgraph.com/developers](https://seriesgraph.com/developers) and add it as a connection **For everyone**. It only
shows episode ratings.

## Sync

Only ratings sync, for whole shows and movies.

Caye doesn't send a show that you have scored only in Caye, so the plugin uploads those itself during a sync, preview
included, at most 100 an hour, whatever the sync direction. Uploaded ratings are public on your Series Graph profile
and count towards community scores, and one removed there is uploaded again while Caye still has the score.

Caye stores the sign-in encrypted. Series Graph replaces its token on every refresh, and the replacement is kept
unencrypted in the plugin's stored data.

## Episode ratings

With **Sync my ratings** on, an episode's menu has **Rate on Series Graph**, a submenu of score buttons, and its badge shows your score after a star, next to
the community one. These stay on Series Graph: Caye has no episode ratings of its own.

## Badges

Only shows in your library get ratings, and they need a TMDB match in Caye. Episodes are matched by season and
episode number, or by overall episode number for a season Series Graph has no ratings under, as when TMDB keeps an
anime in one long season. Other numbering differences can leave ratings missing or shifted. Ratings are cached for 12 hours.

The score colours, the Series Graph icon on each badge, the links and the score buttons come from trusted surfaces,
so Caye asks the owner to trust the plugin on install.
