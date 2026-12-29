// A menu entry can't ask for a score, so the episode menu gets the scores themselves.
const scores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
// The same colours as the episode badges.
const scoreColor = (score) => (score >= 9 ? "#22c55e" : score >= 8 ? "#84cc16" : score >= 7 ? "#eab308" : score >= 6 ? "#f97316" : "#ef4444")

// Caye keeps badges for 10 minutes, so the badge script is told about a new score and rewrites it in place.
function announce(episodeId, score) {
  window.seriesGraphScores ??= new Map()
  window.seriesGraphScores.set(episodeId, score)
  window.dispatchEvent(new Event("seriesgraph:rated"))
}

export default function surface({ React, bridge }) {
  const h = React.createElement
  const text = (value) => ({ kind: "text", text: value })

  // Rating needs the access that only Sync my ratings asks for.
  async function canRate() {
    const { items } = await bridge.query("/connections", { providerId: "kaks.seriesgraph-ratings:tools" })
    const enabled = items.filter((connection) => connection.enabled)
    const connection = enabled.find((candidate) => candidate.scope === "personal") ?? enabled[0]
    const sync = connection?.settings?.object?.syncRatings
    return sync?.boolean === true || sync?.text === "true"
  }

  function Rate({ episodeId }) {
    const [score, setScore] = React.useState(null)
    const [message, setMessage] = React.useState("Loading your rating…")
    const [busy, setBusy] = React.useState(true)

    function run(chosen) {
      const object = { episodeId: text(episodeId) }
      if (chosen !== undefined) object.score = { kind: "number", number: chosen }
      setBusy(true)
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

    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.5rem 0.75rem", width: "15rem", fontSize: "0.875rem" } },
      h(
        "div",
        { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", opacity: 0.7, fontSize: "0.75rem" } },
        h("span", null, score ? `Your Series Graph rating: ${score}` : "Rate on Series Graph"),
        score ? button(0, "Remove", { background: "none", padding: 0, textDecoration: "underline" }) : null,
      ),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "0.375rem" } }, scores.map(scoreButton)),
      message ? h("span", { style: { fontSize: "0.75rem", opacity: 0.7 } }, message) : null,
    )
  }

  return function RateEpisode({ context }) {
    const [allowed, setAllowed] = React.useState(false)

    React.useEffect(() => {
      canRate()
        .then(setAllowed)
        .catch((error) => console.error("[seriesgraph] connection lookup failed:", error))
    }, [])

    return allowed && context.episodeId ? h(Rate, { key: context.episodeId, episodeId: context.episodeId }) : null
  }
}
