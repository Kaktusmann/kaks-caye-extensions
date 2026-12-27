// Shows come from TMDB/TVDB without an AniList link, so anime is recognised by its "Anime" genre or tag,
// or by being animated with a Japanese original title.
function isAnime(item) {
  const texts = (name) => item.fields?.find((field) => field.field === `caye.movies-shows:${name}`)?.value.list?.map((entry) => entry.text.toLowerCase()) ?? []
  if (texts("genres").includes("anime") || texts("tags").includes("anime")) return true

  const original = item.fields?.find((field) => field.field === "caye.movies-shows:original")?.value.text ?? ""
  return texts("genres").includes("animation") && /\p{Script=Hiragana}|\p{Script=Katakana}/u.test(original)
}

const formatLabels = { TV: "TV", TV_SHORT: "TV short", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA" }
const statusLabels = { RELEASING: "Airing", NOT_YET_RELEASED: "Upcoming", CANCELLED: "Cancelled", HIATUS: "Hiatus" }

// Sequels are the main line, so they are the plainest and strongest; branches stand out by colour.
const relations = {
  SEQUEL: { label: "Sequel", color: "currentColor" },
  SIDE_STORY: { label: "Side story", color: "#38bdf8", dash: "6 4" },
  SPIN_OFF: { label: "Spin-off", color: "#fb923c", dash: "6 4" },
  SUMMARY: { label: "Recap", color: "#f472b6", dash: "2 4" },
  ALTERNATIVE: { label: "Alternative", color: "#a78bfa", dash: "2 4" },
}

// Caye's tracker statuses.
const listStatuses = {
  "in-progress": { label: "Watching", color: "#60a5fa" },
  completed: { label: "✓ Completed", color: "#4ade80" },
  paused: { label: "Paused", color: "#fbbf24" },
  dropped: { label: "Dropped", color: "#f87171" },
  planning: { label: "Planning", color: "#c084fc" },
}
// Finished entries fade, so what is left to watch stands out.
const finishedOpacity = 0.45

const node = { width: 210, height: 76 }
const rowGap = 16
// Where a branch turns, each parent gets its own vertical track.
const trackGap = 14

// Drawing every AniList link turns a big franchise into a hairball, so only keep what shows the story:
// no "alternative version" link unless it is all that places an entry, no sequel link that a longer chain
// already implies, and a single line into each side entry. A spin-off is drawn into the first entry of the
// series it starts.
function storyEdges(entries, edges) {
  let sequels = edges.filter((edge) => edge.type === "SEQUEL")
  const reaches = (from, to, links, seen = new Set()) =>
    links.some((link) => link.from === from && !seen.has(link.to) && (link.to === to || (seen.add(link.to), reaches(link.to, to, links, seen))))
  for (const edge of sequels) {
    const others = sequels.filter((other) => other !== edge)
    if (reaches(edge.from, edge.to, others)) sequels = others
  }

  // Hang it off the latest release that came before it, which is the best hint for when to watch it.
  const order = new Map(entries.map((entry, index) => [entry.id, index]))
  const rank = ({ from, to }) => (order.get(from) < order.get(to) ? order.get(from) : -order.get(from))
  const sides = new Map()
  const seriesStart = (id, seen = new Set([id])) => {
    const previous = sequels.find((sequel) => sequel.to === id && !seen.has(sequel.from))
    return previous ? seriesStart(previous.from, seen.add(previous.from)) : id
  }
  for (const link of edges) {
    if (link.type === "SEQUEL" || link.type === "ALTERNATIVE") continue
    // Sequels already lead there, so a spin-off line would only repeat it.
    if (reaches(link.from, link.to, sequels)) continue
    const edge = link.type === "SPIN_OFF" ? { ...link, to: seriesStart(link.to) } : link
    if (edge.from === edge.to || sequels.some((sequel) => sequel.to === edge.to)) continue
    const kept = sides.get(edge.to)
    if (!kept || rank(edge) > rank(kept)) sides.set(edge.to, edge)
  }

  const kept = [...sequels, ...sides.values()]
  const linked = new Set(kept.flatMap((edge) => [edge.from, edge.to]))
  for (const { id } of entries) {
    if (linked.has(id)) continue
    const [best] = edges
      .filter((edge) => edge.type === "ALTERNATIVE" && (edge.from === id || edge.to === id))
      .map((edge) => ({ from: edge.from === id ? edge.to : edge.from, to: id, type: edge.type }))
      .sort((a, b) => rank(b) - rank(a))
    if (!best) continue
    kept.push(best)
    linked.add(id).add(best.from)
  }
  return kept
}

// Unconnected entries are separate storylines, returned in order of their first release.
function storylines(entries, edges) {
  const groups = new Map(entries.map((entry) => [entry.id, new Set([entry.id])]))
  for (const { from, to } of edges) {
    const group = groups.get(from)
    for (const id of groups.get(to)) {
      group.add(id)
      groups.set(id, group)
    }
  }

  return [...new Set(groups.values())].map((ids) => ({
    entries: entries.filter((entry) => ids.has(entry.id)),
    edges: edges.filter((edge) => ids.has(edge.from)),
  }))
}

// Story flows to the right: each entry sits one column after the last entry leading to it, level with its
// parents where there is room, so a chain of sequels stays a straight line and branches go below.
function layout(entries, edges) {
  const parents = new Map(entries.map((entry) => [entry.id, []]))
  for (const edge of edges) parents.get(edge.to).push(edge)

  const columns = new Map()
  function columnOf(id) {
    if (columns.has(id)) return columns.get(id)
    columns.set(id, 0) // guards against cycles in the tracker's data
    const column = Math.max(0, ...parents.get(id).map((edge) => columnOf(edge.from) + 1))
    columns.set(id, column)
    return column
  }
  entries.forEach((entry) => columnOf(entry.id))
  // An entry nothing leads to sits right before what it leads into, so its line doesn't cross other boxes.
  for (const { id } of entries) {
    const next = edges.filter((edge) => edge.from === id).map((edge) => columns.get(edge.to))
    if (!parents.get(id).length && next.length) columns.set(id, Math.max(0, Math.min(...next) - 1))
  }

  const positions = new Map()
  for (let column = 0; column <= Math.max(...columns.values()); column++) {
    const placed = entries
      .filter((entry) => columns.get(entry.id) === column)
      .map((entry) => {
        const from = parents.get(entry.id).filter((edge) => positions.has(edge.from))
        const y = from.length ? Math.min(...from.map((edge) => positions.get(edge.from).y)) : 0
        return { id: entry.id, y, isSequel: from.some((edge) => edge.type === "SEQUEL") }
      })
      .sort((a, b) => a.y - b.y || b.isSequel - a.isSequel)

    let free = 0
    for (const { id, y } of placed) {
      const top = Math.max(y, free)
      positions.set(id, { column, y: top })
      free = top + node.height + rowGap
    }
  }
  return spread(positions, edges)
}

// Gaps between columns are only as wide as what runs through them: the longest label, plus a track
// for every extra parent that branches there.
function spread(positions, edges) {
  const isBent = (edge) => positions.get(edge.from).y !== positions.get(edge.to).y
  const lastColumn = Math.max(...[...positions.values()].map((position) => position.column))
  let x = 0
  for (let column = 0; column <= lastColumn; column++) {
    const inColumn = [...positions].filter(([, position]) => position.column === column)
    inColumn.forEach(([, position]) => (position.x = x))

    const branching = inColumn
      .filter(([id]) => edges.some((edge) => edge.from === id && isBent(edge)))
      .sort(([, a], [, b]) => b.y - a.y)
    // Upper parents turn furthest right, which keeps a lower parent's own line clear of them.
    branching.forEach(([, position], track) => (position.track = track))

    const labels = edges.filter((edge) => positions.get(edge.to).column === column + 1).map((edge) => relations[edge.type].label.length * 7)
    x += node.width + 30 + Math.max(0, ...labels) + Math.max(0, branching.length - 1) * trackGap
  }
  return positions
}

// Caye only exposes the list entries linked to one title at a time, one record per list entry.
// Returns each tracker's records by its own media id.
function linkedEntries(trackers) {
  const from = (site) =>
    new Map(trackers.filter((tracker) => !tracker.excluded && site.test(`${tracker.ref.providerId} ${tracker.url ?? ""}`)).map((tracker) => [Number(tracker.ref.nativeId), tracker]))
  return { anilist: from(/anilist/i), mal: from(/myanimelist|\bmal\b/i) }
}

// The first telling word of a title, such as "kizumonogatari" or "fate".
const titleKeys = (...titles) => titles.filter(Boolean).map((title) => title.toLowerCase().split(/[^\p{L}\p{N}]+/u).find((word) => word && !["the", "a", "an", "my"].includes(word)))

// A franchise is spread over several library titles, and trackers name its parts differently from the
// library ("Iron-Blooded" against "Tekketsu"), so any title starting like one of the entries is looked at.
// Statuses are matched by id, so an extra title only costs a request.
async function findRelatedItemIds(bridge, entries) {
  const wanted = new Set(entries.flatMap((entry) => titleKeys(entry.title, entry.english)))
  const isRelated = (item) => titleKeys(item.name, item.titles?.romaji, item.titles?.english).some((key) => wanted.has(key))

  const ids = []
  let cursor
  do {
    const { items, page } = await bridge.query("/items", { topLevel: true, limit: 200, ...(cursor && { cursor }) })
    ids.push(...items.filter(isRelated).map((item) => item.id))
    cursor = page.nextCursor
  } while (cursor)
  return ids
}

// For each source, every entry's status and the library title it is linked to.
async function findLinks(bridge, itemId, entries) {
  const itemIds = new Set([itemId, ...(await findRelatedItemIds(bridge, entries))])
  const trackers = await Promise.all(
    [...itemIds].map(async (id) => (await bridge.query(`/items/${encodeURIComponent(id)}/trackers`)).map((tracker) => ({ ...tracker, itemId: id }))),
  )
  const { anilist, mal } = linkedEntries(trackers.flat())
  const byEntry = (records, idOf) => {
    const pick = (field) => Object.fromEntries(entries.map((entry) => [entry.id, records.get(idOf(entry))?.[field]]))
    return { statuses: pick("status"), itemIds: pick("itemId") }
  }
  return { anilist: byEntry(anilist, (entry) => entry.id), mal: byEntry(mal, (entry) => entry.malId) }
}

const sources = { anilist: "AniList", mal: "MyAnimeList" }
const sourceKey = "kaks.watch-order:source"
const clickTargets = { page: "Page", search: "Search" }
const clickKey = "kaks.watch-order:click"
// MyAnimeList is read in batches; this bounds how long a large franchise keeps loading.
const maxBatches = 30

export default function surface({ React, ui, bridge }) {
  const h = React.createElement
  const describe = (entry) => [formatLabels[entry.format], entry.year, statusLabels[entry.status]].filter(Boolean).join(" · ")

  function Entry({ entry, position, listStatus, site, onOpen }) {
    const status = listStatuses[listStatus]
    const name = entry.english || entry.title
    return h(
      "li",
      { style: { display: "flex", gap: "0.75rem", alignItems: "baseline", opacity: listStatus === "completed" ? finishedOpacity : 1 } },
      h("span", { style: { width: "1.5rem", textAlign: "right", opacity: 0.5 } }, position),
      // The title opens its library page or a search, as chosen above the list.
      h(ui.Button, { variant: "link", style: { padding: 0, height: "auto", whiteSpace: "normal", textAlign: "left" }, onClick: () => onOpen(entry) }, name),
      h("span", { style: { fontSize: "0.875rem", opacity: 0.6 } }, describe(entry)),
      status && h("span", { style: { fontSize: "0.875rem", color: status.color } }, status.label),
      h("a", { href: entry.url, target: "_blank", rel: "noopener noreferrer", style: { fontSize: "0.75rem", opacity: 0.6 } }, site),
    )
  }

  function Storyline({ entries, edges, statuses, onOpen }) {
    const positions = layout(entries, edges)
    const width = Math.max(...[...positions.values()].map((position) => position.x)) + node.width
    const height = Math.max(...[...positions.values()].map((position) => position.y)) + node.height

    // Sequels are painted last, so they stay solid where a branch shares their path.
    const lines = [...edges].sort((a, b) => (a.type === "SEQUEL") - (b.type === "SEQUEL")).map((edge) => {
      const from = positions.get(edge.from)
      const to = positions.get(edge.to)
      const { label, color, dash } = relations[edge.type]
      const start = { x: from.x + node.width, y: from.y + node.height / 2 }
      const end = { x: to.x, y: to.y + node.height / 2 }
      const turn = start.x + 12 + (from.track ?? 0) * trackGap
      return h(
        "g",
        { key: `${edge.from}:${edge.to}` },
        h("path", { d: `M ${start.x} ${start.y} H ${turn} V ${end.y} H ${end.x - 8}`, fill: "none", stroke: color, strokeWidth: 2, strokeOpacity: 0.8, strokeDasharray: dash }),
        h("path", { d: `M ${end.x - 9} ${end.y - 5} L ${end.x} ${end.y} L ${end.x - 9} ${end.y + 5} z`, fill: color }),
        h("text", { x: end.x - 12, y: end.y - 6, fill: color, fontSize: 12, fontWeight: 600, textAnchor: "end", stroke: "var(--background)", strokeWidth: 4, paintOrder: "stroke" }, label),
      )
    })

    return h(
      "div",
      { style: { position: "relative", width, height } },
      h(
        "svg",
        { width, height, style: { position: "absolute", inset: 0, overflow: "visible" } },
        lines,
      ),
      entries.map((entry) => {
        const name = entry.english || entry.title
        const status = listStatuses[statuses[entry.id]]
        return h(
          "button",
          { key: entry.id, type: "button", title: name, onClick: () => onOpen(entry), style: { position: "absolute", left: positions.get(entry.id).x, top: positions.get(entry.id).y, width: node.width, height: node.height, display: "flex", flexDirection: "column", justifyContent: "center", gap: "0.25rem", padding: "0 0.75rem", border: `1px solid ${status?.color ?? "var(--border)"}`, borderRadius: "0.5rem", background: "var(--card)", color: "var(--card-foreground)", cursor: "pointer", textAlign: "center", overflow: "hidden", opacity: statuses[entry.id] === "completed" ? finishedOpacity : 1 } },
          h("span", { style: { fontSize: "0.8125rem", fontWeight: 600, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } }, name),
          h("span", { style: { fontSize: "0.75rem" } }, h("span", { style: { opacity: 0.6 } }, describe(entry)), status && h("span", { style: { color: status.color } }, ` · ${status.label}`)),
        )
      }),
    )
  }

  function Legend({ types }) {
    return h(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: "1rem", fontSize: "0.75rem" } },
      // Kept in the order they are declared, so the legend doesn't reshuffle between titles.
      Object.entries(relations).filter(([type]) => types.has(type)).map(([, { label, color, dash }]) =>
        h(
          "span",
          { key: label, style: { display: "flex", alignItems: "center", gap: "0.375rem" } },
          h("svg", { width: 24, height: 4 }, h("path", { d: "M 0 2 H 24", stroke: color, strokeWidth: 2, strokeDasharray: dash })),
          label,
        ),
      ),
    )
  }

  function Graph({ entries, edges, statuses, onOpen }) {
    const drawn = storyEdges(entries, edges)
    const groups = storylines(entries, drawn)
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "0.75rem", alignSelf: "stretch" } },
      h(Legend, { types: new Set(drawn.map((edge) => edge.type)) }),
      h(
        "div",
        { style: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "2.5rem 4rem", overflow: "auto", maxWidth: "100%", maxHeight: "70vh", paddingBottom: "0.5rem" } },
        groups.map((group) => h(Storyline, { key: group.entries[0].id, statuses, onOpen, ...group })),
      ),
    )
  }

  function WatchOrder({ itemId }) {
    const [anime, setAnime] = React.useState(false)
    const [open, setOpen] = React.useState(false)
    const [order, setOrder] = React.useState(null)
    const [error, setError] = React.useState(null)
    const [asList, setAsList] = React.useState(false)
    const [source, setSource] = React.useState(() => (localStorage.getItem(sourceKey) === "mal" ? "mal" : "anilist"))

    React.useEffect(() => {
      bridge
        .query(`/items/${encodeURIComponent(itemId)}`)
        .then((item) => {
          setAnime(isAnime(item))
        })
        .catch((error) => console.error("[watch-order] item lookup failed:", error))
    }, [])

    const [clickTarget, setClickTarget] = React.useState(() => (localStorage.getItem(clickKey) === "search" ? "search" : "page"))
    // Raised to abandon a load when the list is closed, the source changes or the title is left.
    const loadNumber = React.useRef(0)
    React.useEffect(() => () => loadNumber.current++, [])

    // Nothing is asked of AniList or Jikan until the list is opened, to stay within their rate limits.
    async function load(from) {
      const current = ++loadNumber.current
      setError(null)
      setOrder(null)
      try {
        const linked = linkedEntries(await bridge.query(`/items/${encodeURIComponent(itemId)}/trackers`))
        const firstId = (entries) => ({ kind: "text", text: String([...entries.keys()][0] ?? "") })
        const input = { source: { kind: "text", text: from }, anilistId: firstId(linked.anilist), malId: firstId(linked.mal) }

        let found
        for (let batch = 0; batch < maxBatches; batch++) {
          const result = await bridge.action("kaks.watch-order:list", { kind: "object", object: input })
          if (current !== loadNumber.current) return
          found = JSON.parse(result.value.text)
          if (!found.partial) break
          setOrder({ ...found, statuses: {}, itemIds: {} })
          await new Promise((resolve) => setTimeout(resolve, 2000))
          if (current !== loadNumber.current) return
        }

        const links = await findLinks(bridge, itemId, found.entries)
        // Still partial here means the batches ran out, so say so instead of showing it as loading.
        if (current === loadNumber.current) setOrder({ ...found, ...links[from], partial: false, incomplete: found.partial })
      } catch (error) {
        if (current !== loadNumber.current) return
        setError(error.message)
        setOpen(false)
      }
    }

    // Loaded on every opening so statuses are current; the relations are cached for a day.
    function toggle() {
      setOpen(!open)
      if (open) loadNumber.current++
      else load(source)
    }

    function selectSource(next) {
      if (next === source) return
      localStorage.setItem(sourceKey, next)
      setSource(next)
      load(next)
    }

    function selectClickTarget(next) {
      localStorage.setItem(clickKey, next)
      setClickTarget(next)
    }

    // Only titles linked to a tracker have a known page; anything else is searched for, which also
    // covers the providers.
    function openEntry(entry) {
      const linkedItem = clickTarget === "page" && order.itemIds[entry.id]
      bridge.navigate(linkedItem ? `/items/${encodeURIComponent(linkedItem)}` : `/search?q=${encodeURIComponent(entry.english || entry.title)}`)
    }

    const toggleRow = (label, options, selected, select) => [
      h("span", { key: label, style: { alignSelf: "center", marginLeft: "1rem", fontSize: "0.875rem", opacity: 0.6 } }, label),
      ...Object.entries(options).map(([id, text]) => h(ui.Button, { key: `${label}:${id}`, variant: selected === id ? "secondary" : "ghost", "aria-pressed": selected === id, onClick: () => select(id) }, text)),
    ]

    if (!anime) return null

    const loading = open && !order
    const found = order?.entries.length > 0
    return h(
      "section",
      { style: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.75rem" } },
      h(
        "div",
        { style: { display: "flex", flexWrap: "wrap", gap: "0.5rem" } },
        h(ui.Button, { variant: "secondary", disabled: loading, onClick: toggle }, loading ? "Loading watch order…" : open ? "Hide watch order" : "Watch order"),
        open && found && h(ui.Button, { variant: "ghost", onClick: () => setAsList(!asList) }, asList ? "Show relations" : "Show as list"),
        open && toggleRow("Source", sources, source, selectSource),
        open && found && toggleRow("Click opens", clickTargets, clickTarget, selectClickTarget),
      ),
      error && h("p", null, error),
      open && order?.partial && h("p", null, `Loading from ${sources[source]}, ${order.entries.length} so far…`),
      open && order?.incomplete && h("p", null, `${sources[source]} is limiting requests, so this list is incomplete. Open it again in a minute for the rest.`),
      open && order && !found && !order.partial && !order.incomplete && h("p", null, `No ${sources[source]} entry is linked to this title. Match one from the tracker buttons above.`),
      open && found && !asList && h(Graph, { ...order, onOpen: openEntry }),
      open && found && asList && h("ol", { style: { display: "flex", flexDirection: "column", gap: "0.5rem", listStyle: "none", padding: 0, margin: 0 } }, order.entries.map((entry, index) => h(Entry, { key: entry.id, entry, position: index + 1, listStatus: order.statuses[entry.id], site: sources[source], onOpen: openEntry }))),
    )
  }

  // Keyed by item so state doesn't carry over when navigating between titles.
  return function WatchOrderSection({ context }) {
    return context.itemId ? h(WatchOrder, { key: context.itemId, itemId: context.itemId }) : null
  }
}
