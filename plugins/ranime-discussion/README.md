# r/anime Discussion

Adds a button to the "Now playing" card that opens an r/anime search for the episode being tracked.
The search uses the series' romaji title and the episode number.

The card has no plugin placement, so the button is injected into its DOM through a trusted `page` surface.
Caye asks the owner to trust the plugin on install.

The item details page has no button placement either, so the same surface adds an r/anime button next to the play button.
It searches for the last episode you completed (`personal.completedThrough` from `GET /items/{itemId}`), like the Seanime addon.
