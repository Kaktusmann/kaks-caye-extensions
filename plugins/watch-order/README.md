# Anime Watch Order

Adds a "Watch order" button to anime title pages. It lists the related seasons, movies, OVAs and spin-offs
from AniList or MyAnimeList (your choice), as a graph of how they relate or as a list in release order. Clicking a title opens its page in your library,
or searches for it in Caye; a toggle picks which.

It starts from the entry Caye has linked to the title, so the title needs a match on the chosen tracker.
MyAnimeList data comes from a [Jikan instance](https://jikanfortheweebs.midnightignite.me/), one anime per request,
so a large franchise fills in gradually the first time.

Inspired by [Anilist Watch Order](https://github.com/nnotwen/n-seanime-extensions) for Seanime.

Entries that Caye's connection for the selected source has linked to a title in your library show your status; completed ones
are faded. Entries for titles you don't have show none, because Caye doesn't expose the rest of your list to plugins.

The list is shown by a trusted surface, so Caye asks the owner to trust the plugin on install.
