// Shows come from TMDB/TVDB without an AniList link, so anime is recognised by its "Anime" genre or tag,
// or by being animated with a Japanese original title.
function isAnime(series) {
  const texts = (name) => series.fields?.find((field) => field.field === `caye.movies-shows:${name}`)?.value.list?.map((entry) => entry.text.toLowerCase()) ?? []
  if (texts("genres").includes("anime") || texts("tags").includes("anime")) return true

  const original = series.fields?.find((field) => field.field === "caye.movies-shows:original")?.value.text ?? ""
  return texts("genres").includes("animation") && /\p{Script=Hiragana}|\p{Script=Katakana}/u.test(original)
}

// The "Now playing" card has no placement of its own, so a page surface adds the link to its DOM.
// Returns undefined when there is no session, null when the session has no r/anime episode.
async function findEpisodeSearchUrl(bridge) {
  const { items } = await bridge.query("/active-sessions")
  const session = items[0]
  if (!session) return undefined

  const episode = await bridge.query(`/items/${encodeURIComponent(session.itemId)}`)
  const numberField = (name) => episode.fields?.find((field) => field.field === name)?.value.number
  const number = numberField("caye:number")
  if (!number) return null

  // The episode's parent is only a summary; the genres are on the full series item.
  const series = episode.parent ? await bridge.query(`/items/${encodeURIComponent(episode.parent.id)}`) : episode
  if (!isAnime(series)) return null
  return episodeSearchUrl(series, number, numberField("caye:season"))
}

// Episode numbers restart each season, so later seasons need it in the query to find the right thread.
function episodeSearchUrl(series, number, season) {
  const title = series.titles?.romaji || series.titles?.english || series.name
  const seasonPart = season > 1 ? ` season ${season}` : ""
  const q = encodeURIComponent(`${title}${seasonPart} episode ${number}`)
  return `https://www.reddit.com/r/anime/search/?q=${q}&restrict_sr=1`
}

// Closing the player ends the session but the card stays, so remember the episode from while it played.
let lastUrl = null

// Anchors don't get button defaults, so these are set on top of the copied classes.
const anchorStyle = "display:inline-flex;align-items:center;justify-content:center;text-decoration:none;white-space:nowrap;flex-shrink:0"

// Button labels differ between versions and platforms ("Stop tracking", "Stop player", "Resume",
// "Play here instead"), so match loosely, in order of preference.
const actionLabels = [/stop/i, /resume/i, /play here/i]

function findActionButton(details) {
  const buttons = [...details.querySelectorAll("button")]
  for (const label of actionLabels) {
    const match = buttons.find((button) => label.test(button.textContent))
    if (match) return match
  }
  return null
}

const detailsRoute = /^\/items\/([^/?#]+)/
// "Play from <source>" in the episode list toolbar is a source picker, and "Watching" is the status button.
const playButtonLabel = /^(resume|play|start|continue|watch(?!ing))(?! from)/i

// The details page has no placement for a button, so it is added next to the play button.
// Quick view shows the same hero, so every play button on screen gets its own link.
function findPlayButtons() {
  // The Now playing card has its own "Play" button.
  const isPlayButton = (button) => playButtonLabel.test(button.textContent.trim()) && !button.closest('[data-slot="now-playing-details"]')
  return [...document.querySelectorAll("button")].filter(isPlayButton)
}

// The play button is wrapped (split button with a chevron); climb to the row shared with the other actions.
function findActionRow(playButton) {
  let node = playButton
  while (node.parentElement && node.parentElement.querySelectorAll("button").length < 4) node = node.parentElement
  return node.parentElement ?? playButton.parentElement
}

async function findProgressSearchUrl(bridge, itemId) {
  const item = await bridge.query(`/items/${encodeURIComponent(itemId)}`)
  if (!isAnime(item)) return null

  // The episode after the last finished one is what Caye reports (with its season); step back one.
  // Without it (e.g. single-season shows), fall back to the plain completed count.
  const next = item.personal?.nextChild
  const watched = next ? next.number - 1 : item.personal?.completedThrough
  if (!watched) return null
  return episodeSearchUrl(item, watched, next?.season)
}

const detailsLinkStyle = anchorStyle + ";height:2.5rem;padding:0 1rem;border-radius:9999px;background:rgba(255,255,255,0.1);color:inherit;font-size:0.875rem;font-weight:500;flex:none;width:auto;align-self:center"

function createDetailsLink() {
  const link = document.createElement("a")
  link.textContent = "r/anime"
  link.target = "_blank"
  link.rel = "noopener noreferrer"
  // The play button's classes are a wide white pill, so the link is styled on its own to match "Watching".
  link.style.cssText = detailsLinkStyle
  link.hidden = true
  return link
}

function watchDetailsPage({ page, bridge }) {
  const mounted = new Map() // action row -> { link, key }

  // Quick view doesn't change the route, so prefer the item the play button sits in.
  function itemIdFor(playButton) {
    const fromDom = playButton.closest("[data-item-id]")?.getAttribute("data-item-id")
    const fromRoute = detailsRoute.exec(page.route)?.[1]
    return fromDom ?? (fromRoute && decodeURIComponent(fromRoute))
  }

  function scan() {
    for (const [row, entry] of mounted) {
      if (row.isConnected) continue
      entry.link.remove()
      mounted.delete(row)
    }

    for (const playButton of findPlayButtons()) {
      const row = findActionRow(playButton)
      const entry = mounted.get(row) ?? { link: createDetailsLink(), key: null }
      mounted.set(row, entry)
      if (entry.link.parentElement !== row) row.append(entry.link)

      // The label carries the episode, so a change means progress moved.
      const itemId = itemIdFor(playButton)
      const key = `${itemId}:${playButton.textContent.trim()}`
      if (!itemId || key === entry.key) continue
      entry.key = key
      findProgressSearchUrl(bridge, itemId)
        .then((url) => {
          if (entry.key !== key) return
          entry.link.hidden = !url
          if (url) entry.link.href = url
        })
        .catch((error) => console.error("[ranime-discussion] details lookup failed:", error))
    }
  }

  scan()
  const observer = new MutationObserver(scan)
  observer.observe(document.body, { childList: true, subtree: true })

  return () => {
    observer.disconnect()
    for (const { link } of mounted.values()) link.remove()
  }
}

// Each button is set up on its own so a failure in one doesn't take the other down.
function start(name, setup, host) {
  try {
    return setup(host)
  } catch (error) {
    console.error(`[ranime-discussion] ${name} setup failed:`, error)
    return () => {}
  }
}

export default function surface(host) {
  const stopNowPlaying = start("now playing", watchNowPlaying, host)
  const stopDetails = start("details", watchDetailsPage, host)
  return () => {
    stopNowPlaying()
    stopDetails()
  }
}

function watchNowPlaying({ page, bridge }) {
  // Watch the details element and re-place the link on every change: the card's buttons
  // render after the element does and are swapped as the player state changes.
  return page.watch('[data-slot="now-playing-details"]', (details) => {
    let removed = false
    let lookedUpFor

    const link = document.createElement("a")
    link.textContent = "r/anime"
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    link.style.cssText = anchorStyle
    link.hidden = true

    function lookUp() {
      findEpisodeSearchUrl(bridge)
        .then((found) => {
          const url = found === undefined ? lastUrl : found
          if (found !== undefined) lastUrl = found
          if (!url || removed) return
          link.href = url
          link.hidden = false
        })
        .catch((error) => console.error("[ranime-discussion] lookup failed:", error))
    }

    function place() {
      const button = findActionButton(details)
      // Share the action row when there is one, otherwise sit at the end of the card.
      const row = button ? button.parentElement : details
      if (button) link.className = button.className
      if (link.parentElement !== row) row.append(link)

      if (button === lookedUpFor) return
      lookedUpFor = button
      lookUp()
    }

    place()
    const observer = new MutationObserver(place)
    observer.observe(details, { childList: true, subtree: true })

    return () => {
      removed = true
      observer.disconnect()
      link.remove()
    }
  })
}
