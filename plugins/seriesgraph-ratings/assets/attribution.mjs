const icon = "data:image/png;base64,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"

const pill = {
  display: "inline-flex",
  alignSelf: "flex-start",
  width: "fit-content",
  alignItems: "center",
  gap: "0.5rem",
  padding: "0.375rem 0.875rem 0.375rem 0.5rem",
  borderRadius: "9999px",
  background: "rgba(128,128,128,0.15)",
  color: "inherit",
  fontSize: "0.875rem",
  textDecoration: "none",
}

// Series Graph requires its unaltered icon and its name, linked to the show, wherever its ratings show.
// Caye draws badge icons in one colour and badges can't link out, so both are added to the badges in the
// page, along with score colours that Caye's badge tones don't offer.
const ratingColors = [[9, "#22c55e"], [8, "#84cc16"], [7, "#eab308"], [6, "#f97316"], [0, "#ef4444"]]

// Puts a score given this session into a badge Caye drew before it, in the format the backend uses.
function showOwnScore(badge) {
  const episodeId = badge.closest("[data-item-id]")?.getAttribute("data-item-id")
  if (!window.seriesGraphScores?.has(episodeId)) return
  const label = [...badge.childNodes].find((node) => node.nodeType === 3 && node.data.includes("Series Graph"))
  if (!label) return

  const score = window.seriesGraphScores.get(episodeId)
  const community = label.data.match(/^(\d+(?:\.\d)?) · Series Graph/)?.[1]
  const text = community ? `${community} · Series Graph${score ? ` ★${score}` : ""}` : `★${score} · Series Graph`
  // A badge that only held your score has nothing left to say once it is removed.
  badge.style.display = community || score ? "" : "none"
  if ((community || score) && label.data !== text) label.data = text
}

function decorateRatingBadges(showUrl) {
  const logos = new Map() // badge -> the icon added to it

  function createLogo() {
    const logo = document.createElement("img")
    logo.src = icon
    logo.alt = ""
    logo.style.cssText = "width:14px;height:14px;border-radius:3px"
    return logo
  }

  function paint() {
    // A badge with a tooltip loses its "badge" data-slot to the tooltip, but keeps its variant.
    for (const badge of document.querySelectorAll("[data-variant]")) {
      showOwnScore(badge)
      // "8.7 · Series Graph", with "★9" after it for your score, or "★9 · Series Graph" when nobody else has voted.
      const rating = badge.textContent.match(/^★?(\d+(?:\.\d)?) · Series Graph(?: ★\d+(?:\.\d)?)?$/)?.[1]
      if (!rating) continue
      const [, color] = ratingColors.find(([minimum]) => Number(rating) >= minimum)
      badge.style.color = color
      badge.style.backgroundColor = `${color}26`

      const logo = logos.get(badge) ?? createLogo()
      logos.set(badge, logo)
      if (logo.parentElement !== badge) badge.prepend(logo)
      const star = badge.querySelector("svg")
      if (star) star.style.display = "none"

      if (!showUrl) continue
      badge.style.cursor = "pointer"
      badge.onclick = (event) => {
        event.stopPropagation()
        window.open(showUrl, "_blank", "noopener,noreferrer")
      }
    }
  }

  paint()
  // Badges arrive after the episode rows, and rows are reused when the season changes.
  const observer = new MutationObserver(paint)
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  window.addEventListener("seriesgraph:rated", paint)

  return () => {
    observer.disconnect()
    window.removeEventListener("seriesgraph:rated", paint)
    for (const [badge, logo] of logos) {
      logo.remove()
      const star = badge.querySelector("svg")
      if (star) star.style.display = ""
      badge.style.color = badge.style.backgroundColor = badge.style.cursor = ""
      badge.onclick = null
    }
  }
}

export default function surface({ React, bridge }) {
  const h = React.createElement

  async function findShowUrl(itemId) {
    const { items } = await bridge.query("/connections", { providerId: "kaks.seriesgraph-ratings:tools" })
    const enabled = items.filter((connection) => connection.enabled)
    const connection = enabled.find((candidate) => candidate.scope === "personal") ?? enabled[0]
    if (!connection) throw new Error("sign in to Series Graph on the plugin's page")
    // Read by the episode menu, so its rating row is there as the menu opens.
    const sync = connection.settings?.object?.syncRatings
    localStorage.setItem("seriesgraph:can-rate", String(sync?.boolean === true || sync?.text === "true"))

    const text = (value) => ({ kind: "text", text: value })
    const input = { kind: "object", object: { itemId: text(itemId), connectionId: text(connection.id) } }
    return JSON.parse((await bridge.action("kaks.seriesgraph-ratings:show-url", input)).value.text)
  }

  function Attribution({ itemId }) {
    const [show, setShow] = React.useState(null)
    const [error, setError] = React.useState("")

    React.useEffect(() => {
      findShowUrl(itemId)
        .then(setShow)
        .catch((failure) => setError(failure.message))
    }, [])

    React.useEffect(() => decorateRatingBadges(show?.url), [show?.url])

    if (error) return h("p", { style: { fontSize: "0.875rem", opacity: 0.6 } }, `Series Graph: ${error}`)
    if (!show?.url) return null
    return h(
      "a",
      { href: show.url, target: "_blank", rel: "noopener noreferrer", style: pill },
      h("img", { src: icon, alt: "", width: 20, height: 20, style: { borderRadius: "5px" } }),
      h("span", { style: { fontWeight: 600 } }, "Series Graph"),
      h("span", { style: { opacity: 0.6 } }, `${show.rated} episodes rated ↗`),
    )
  }

  // Keyed by item so state doesn't carry over when navigating between titles.
  return function AttributionSection({ context }) {
    return context.itemId ? h(Attribution, { key: context.itemId, itemId: context.itemId }) : null
  }
}
