const apiUrl = "https://api.seriesgraph.com/v1"
// The longest Series Graph's API terms allow.
const cacheSeconds = 12 * 60 * 60
// Caye runs at most 8 host calls at once and rejects ones that wait too long.
const parallelReads = 8

const getItem = (itemId) => caye.request("getItem", { path: { itemId } })

function tmdbId(show) {
  return show.links?.find((link) => link.ref.providerId === "caye.movies-shows:tmdb" && link.ref.type === "tv")?.ref.nativeId
}

// Runs through `runAction` so it gets a connection, which is what gives access to the encrypted key.
async function fetchRatings(context, id) {
  const apiKey = await caye.secret(context.config.apiKey)
  const response = await caye.http({ url: `${apiUrl}/shows/${encodeURIComponent(id)}/episodes`, headers: { "X-API-Key": apiKey } })

  if (response.status === 404) return { url: null, episodes: [] }
  if (response.status === 401) throw { code: "needs-auth", message: "Series Graph rejected the API key." }
  if (response.status !== 200) throw new Error(`Series Graph request failed with status ${response.status}`)

  const { show, episodes } = JSON.parse(response.body)
  return { url: show.url, episodes }
}

// Caye runs badge and surface actions without a connection, so the link surface looks it up and it is remembered here.
const connectionRecord = { key: "connection", scope: "personal" }

async function readConnection() {
  return caye.records.get(connectionRecord).catch((error) => {
    if (error.code !== "not_found") throw error
  })
}

async function rememberConnection(connectionId) {
  const record = await readConnection()
  if (record?.value.object.id.text === connectionId) return
  await caye.records.set({ ...connectionRecord, expectedRevision: record?.revision, value: { kind: "object", object: { id: { kind: "text", text: connectionId } } } })
}

async function showRatings(show) {
  const id = tmdbId(show)
  if (!id) return { url: null, episodes: [] }

  const key = `seriesgraph:${id}`
  const hit = await caye.cache.get({ key }).catch(() => null)
  if (hit?.kind === "text") return JSON.parse(hit.text)

  const connectionId = (await readConnection())?.value.object.id.text
  if (!connectionId) throw new Error("No Series Graph connection yet. Add one, then reload the show's episodes.")
  const { value } = await caye.request("runAction", {
    path: { actionId: "kaks.seriesgraph-ratings:fetch" },
    body: { targetIds: [], connectionId, input: { kind: "object", object: { tmdbId: { kind: "text", text: id } } } },
  })
  await caye.cache.set({ key, value, ttlSeconds: cacheSeconds })
  return JSON.parse(value.text)
}

async function readEpisodes(targets) {
  const episodes = []
  for (let start = 0; start < targets.length; start += parallelReads) {
    const batch = targets.slice(start, start + parallelReads)
    episodes.push(...(await Promise.all(batch.map(async ({ targetId, itemId }) => ({ targetId, item: await getItem(itemId) })))))
  }
  return episodes
}

// Series Graph requires its name next to every rating. Badge icons are drawn in one colour, which turns
// its own icon into a blank square, so the real one is shown on the link instead.
function toBadge(targetId, { rating, votes }) {
  const count = String(votes).replace(/\B(?=(\d{3})+$)/g, ",")
  return { targetId, text: `${rating.toFixed(1)} · Series Graph`, tooltip: `${count} votes`, icon: "star", kind: "meta" }
}

async function episodeBadges(targets) {
  const episodes = await readEpisodes(targets.filter((target) => target.itemId))
  const showIds = [...new Set(episodes.map(({ item }) => item.parentId).filter(Boolean))]
  const badges = []

  // One show at a time keeps well under Series Graph's 5 requests per second.
  for (const showId of showIds) {
    const ratings = await showRatings(await getItem(showId))
    const byNumber = new Map(ratings.episodes.map((episode) => [`${episode.season}:${episode.episode}`, episode]))

    for (const { targetId, item } of episodes) {
      if (item.parentId !== showId) continue
      const number = (name) => item.fields?.find((field) => field.field === name)?.value.number
      const rated = byNumber.get(`${number("caye:season")}:${number("caye:number")}`)
      if (rated) badges.push(toBadge(targetId, rated))
    }
  }

  return { badges }
}

async function showSummary(itemId, connectionId) {
  await rememberConnection(connectionId)
  const { url, episodes } = await showRatings(await getItem(itemId))
  return { url, rated: episodes.length }
}

const asText = (result) => ({ kind: "text", text: JSON.stringify(result) })

caye.register("kaks.seriesgraph-ratings:tools", {
  action: {
    async run(context, request) {
      const input = (name) => request?.input?.object?.[name]?.text

      if (request?.actionId === "kaks.seriesgraph-ratings:fetch" && input("tmdbId")) {
        return asText(await fetchRatings(context, input("tmdbId")))
      }
      if (request?.actionId === "kaks.seriesgraph-ratings:show-url" && input("itemId")) {
        return asText(await showSummary(input("itemId"), input("connectionId")))
      }
      // `caye package test` sends no targets and only accepts a plain value back.
      if (!request?.targets?.length) return { kind: "empty" }
      return episodeBadges(request.targets)
    },
  },
})
