// Anime episodes are linked to an AniList or MyAnimeList entry; other shows and movies are not.
function isAnime(item) {
  return item.links?.some((link) => /^caye\.(anilist|myanimelist)/.test(link.ref.providerId)) ?? false
}

// The "Now playing" card has no placement of its own, so a page surface adds the link to its DOM.
// Returns undefined when there is no session, null when the session has no r/anime episode.
async function findEpisodeSearchUrl(bridge) {
  const { items } = await bridge.query("/active-sessions")
  const session = items[0]
  if (!session) return undefined

  const episode = await bridge.query(`/items/${encodeURIComponent(session.itemId)}`)
  if (!isAnime(episode)) return null

  const number = episode.fields?.find((field) => field.field === "caye:number")?.value.number
  if (!number) return null

  const series = episode.parent ?? episode
  const title = series.titles?.romaji || series.titles?.english || series.name
  const q = encodeURIComponent(`${title} episode ${number}`)
  return `https://www.reddit.com/r/anime/search/?q=${q}&restrict_sr=1`
}

// Closing the player ends the session but the card stays, so remember the episode from while it played.
let lastUrl = null

// Anchors don't get button defaults, so these are set on top of the copied classes.
const anchorStyle = "display:inline-flex;align-items:center;justify-content:center;text-decoration:none;white-space:nowrap;flex-shrink:0"

export default function surface({ page, bridge }) {
  // Watch the button itself: the card's buttons render after the details element does.
  return page.watch('[data-slot="now-playing-details"] button', (stopButton) => {
    // After the player closes, the card swaps "Stop tracking" for "Resume".
    if (!["Stop tracking", "Resume"].includes(stopButton.textContent.trim())) return

    let removed = false
    const link = document.createElement("a")
    link.textContent = "r/anime"
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    link.className = stopButton.className
    link.style.cssText = anchorStyle
    link.hidden = true

    // Share the action row with "Stop tracking" and "Play here instead".
    stopButton.parentElement.append(link)

    findEpisodeSearchUrl(bridge)
      .then((found) => {
        if (found !== undefined) lastUrl = found
        const url = found === undefined ? lastUrl : found
        if (!url || removed) return
        link.href = url
        link.hidden = false
      })
      .catch((error) => console.error("[ranime-discussion] lookup failed:", error))

    return () => {
      removed = true
      link.remove()
    }
  })
}
