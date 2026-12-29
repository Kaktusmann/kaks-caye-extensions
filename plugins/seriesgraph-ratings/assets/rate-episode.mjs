// A menu entry can't ask for a score, so the episode menu gets a submenu of scores.
const scores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
// The same colours as the episode badges.
const scoreColor = (score) => (score >= 9 ? "#22c55e" : score >= 8 ? "#84cc16" : score >= 7 ? "#eab308" : score >= 6 ? "#f97316" : "#ef4444")

// Caye keeps badges for 10 minutes, so the badge script is told about a new score and rewrites it in place.
function announce(episodeId, score) {
  window.seriesGraphScores ??= new Map()
  window.seriesGraphScores.set(episodeId, score)
  window.dispatchEvent(new Event("seriesgraph:rated"))
}

// Whether the menu row shows, remembered so it is there as the menu opens and nothing moves afterwards.
// The script on the episodes page records it too, before any menu has been opened.
const canRateKey = "seriesgraph:can-rate"

export default function surface({ React, ui, bridge }) {
  const h = React.createElement
  const text = (value) => ({ kind: "text", text: value })

  // Rating needs the access that only Sync my ratings asks for.
  async function canRate() {
    const { items } = await bridge.query("/connections", { providerId: "kaks.seriesgraph-ratings:tools" })
    const enabled = items.filter((connection) => connection.enabled)
    const connection = enabled.find((candidate) => candidate.scope === "personal") ?? enabled[0]
    const sync = connection?.settings?.object?.syncRatings
    const allowed = sync?.boolean === true || sync?.text === "true"
    localStorage.setItem(canRateKey, String(allowed))
    return allowed
  }

  function Rate({ episodeId }) {
    const [score, setScore] = React.useState(null)
    const [message, setMessage] = React.useState("")
    const [busy, setBusy] = React.useState(true)

    function run(chosen) {
      const object = { episodeId: text(episodeId) }
      if (chosen !== undefined) object.score = { kind: "number", number: chosen }
      setBusy(true)
      setMessage("")
      bridge
        .action("kaks.seriesgraph-ratings:rate", { kind: "object", object })
        .then((result) => {
          const rated = JSON.parse(result.value.text)
          if (rated.score !== undefined) setScore(rated.score)
          if (rated.score !== undefined && chosen !== undefined) announce(episodeId, rated.score)
          setMessage(rated.message ?? "")
        })
        .catch((error) => setMessage(error.message))
        .finally(() => setBusy(false))
    }

    React.useEffect(() => run(), [])

    const button = (value, label, style) =>
      h(
        "button",
        {
          key: value,
          type: "button",
          disabled: busy,
          "aria-pressed": value === score,
          onClick: (event) => {
            event.stopPropagation()
            run(value)
          },
          style: { border: "none", cursor: "pointer", color: "inherit", font: "inherit", opacity: busy ? 0.5 : 1, ...style },
        },
        label,
      )

    const scoreButton = (value) =>
      button(value, value, {
        height: "2rem",
        borderRadius: "0.625rem",
        fontWeight: 600,
        ...(value === score ? { background: scoreColor(value), color: "#111" } : { background: "rgba(128,128,128,0.15)" }),
      })

    // The status line is always there, so messages don't change the height.
    const status = message || (score ? `Your rating: ${score}` : busy ? "Loading your rating…" : "Not rated yet")
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.5rem", width: "14rem" } },
      h(
        "div",
        { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "0.5rem", opacity: 0.7, fontSize: "0.75rem" } },
        h("span", { title: status, style: { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } }, status),
        score ? button(0, "Remove", { background: "none", padding: 0, textDecoration: "underline" }) : null,
      ),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "0.375rem" } }, scores.map(scoreButton)),
    )
  }

  const star = h(
    "svg",
    { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinejoin: "round", "aria-hidden": true },
    h("path", { d: "m12 3 2.8 5.7 6.2.9-4.500 4.400 1.100 6.200-5.600-2.900-5.600 2.900 1.100-6.200L3 9.600l6.200-.9z" }),
  )

  // Caye's own submenu parts, so it looks and behaves like Manage. The scores mount, and so load, only when it opens.
  function Submenu({ episodeId }) {
    return h(
      ui.DropdownMenuSub,
      null,
      h(ui.DropdownMenuSubTrigger, null, star, "Rate on Series Graph"),
      h(ui.DropdownMenuSubContent, null, h(Rate, { episodeId })),
    )
  }

  return function RateEpisode({ context }) {
    const [allowed, setAllowed] = React.useState(() => localStorage.getItem(canRateKey) === "true")

    React.useEffect(() => {
      canRate()
        .then(setAllowed)
        .catch((error) => console.error("[seriesgraph] connection lookup failed:", error))
    }, [])

    return allowed && context.episodeId ? h(Submenu, { key: context.episodeId, episodeId: context.episodeId }) : null
  }
}
