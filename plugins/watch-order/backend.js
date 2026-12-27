const relationTypes = ["SEQUEL", "PREQUEL", "SPIN_OFF", "PARENT", "SIDE_STORY", "ALTERNATIVE", "SUMMARY"]
// Big franchises keep linking outwards; this bounds the requests spent on one lookup.
const maxEntries = 100
const cacheSeconds = 24 * 60 * 60

// A Jikan instance, which serves MyAnimeList data without a key, one anime per request.
const jikanUrl = "https://jikanfortheweebs.midnightignite.me/v4/anime/"
// Keeps a call within its deadline and Jikan's rate limit; the caller asks again for the rest.
const jikanRequestsPerCall = 10
const malRelationTypes = {
  sequel: "SEQUEL",
  prequel: "PREQUEL",
  "side story": "SIDE_STORY",
  "parent story": "PARENT",
  "full story": "PARENT",
  "alternative version": "ALTERNATIVE",
  "alternative setting": "ALTERNATIVE",
  "spin-off": "SPIN_OFF",
  summary: "SUMMARY",
}
const malFormats = { TV: "TV", Movie: "MOVIE", OVA: "OVA", ONA: "ONA", Special: "SPECIAL", "TV Special": "SPECIAL", Music: "MUSIC", CM: "MUSIC", PV: "MUSIC" }
const malStatuses = { "Currently Airing": "RELEASING", "Not yet aired": "NOT_YET_RELEASED" }

const fields = "id idMal type format status siteUrl title { romaji english } startDate { year month day }"
// Two levels of relations per request halves the requests needed to walk a long chain.
const mediaQuery = `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${fields}
  relations { edges { relationType node { ${fields} relations { edges { relationType node { id type } } } } } } } } }`
const malQuery = "query ($id: Int) { Page(perPage: 1) { media(idMal: $id, type: ANIME) { id } } }"

async function anilist(query, variables) {
  const response = await caye.http({
    url: "https://graphql.anilist.co",
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  })
  if (response.status === 429) throw new Error("AniList rate limit reached, try again in a minute")
  if (response.status !== 200) throw new Error(`AniList request failed: ${errorMessage(response)}`)
  return JSON.parse(response.body).data
}

// AniList explains a failed query in the body.
function errorMessage(response) {
  try {
    return JSON.parse(response.body).errors[0].message
  } catch {
    return `status ${response.status}`
  }
}

async function cached(key, ttlSeconds, load) {
  const hit = await caye.cache.get({ key }).catch(() => null)
  if (hit?.kind === "text") return JSON.parse(hit.text)

  const value = await load()
  await caye.cache.set({ key, value: { kind: "text", text: JSON.stringify(value) }, ttlSeconds })
  return value
}

const relatedIds = (media) =>
  media.relations.edges.filter((edge) => edge.node.type === "ANIME" && relationTypes.includes(edge.relationType)).map((edge) => edge.node.id)

async function walkRelations(startId) {
  const known = new Map() // id -> media with its relations
  let pending = [startId]

  while (pending.length && known.size < maxEntries) {
    const requested = pending.slice(0, 50)
    const results = (await anilist(mediaQuery, { ids: requested })).Page.media
    for (const media of results) {
      known.set(media.id, media)
      for (const { node } of media.relations.edges) {
        if (node.relations && relatedIds(media).includes(node.id)) known.set(node.id, node)
      }
    }

    const referenced = [...known.values()].flatMap(relatedIds).concat(pending.slice(50))
    // A requested id that AniList didn't return must not be asked for again.
    pending = [...new Set(referenced)].filter((id) => !known.has(id) && !requested.includes(id))
  }

  return [...known.values()]
}

// Undated entries are announcements, so they go last.
const releaseKey = ({ startDate }) => (startDate.year ?? 9999) * 10000 + (startDate.month ?? 12) * 100 + (startDate.day ?? 31)

// AniList lists every link from both ends, so keep one direction: PREQUEL mirrors SEQUEL,
// and PARENT mirrors the side story, spin-off or summary pointing the other way.
function toEdges(related) {
  const ids = new Set(related.map((media) => media.id))
  const edges = new Map()

  for (const media of related) {
    for (const { relationType, node } of media.relations.edges) {
      if (!ids.has(node.id) || relationType === "PARENT" || !relationTypes.includes(relationType)) continue
      const reversed = relationType === "PREQUEL" || (relationType === "ALTERNATIVE" && node.id < media.id)
      const [from, to] = reversed ? [node.id, media.id] : [media.id, node.id]
      const type = relationType === "PREQUEL" ? "SEQUEL" : relationType
      edges.set(`${from}:${to}`, { from, to, type })
    }
  }

  return [...edges.values()]
}

function toEntry(media) {
  return {
    id: media.id,
    malId: media.idMal,
    title: media.title.romaji,
    english: media.title.english,
    format: media.format,
    status: media.status,
    year: media.startDate.year,
    url: media.siteUrl,
  }
}

function toOrder(related) {
  const entries = related.filter((media) => media.format !== "MUSIC").sort((a, b) => releaseKey(a) - releaseKey(b))
  return { entries: entries.map(toEntry), edges: toEdges(entries) }
}

async function anilistOrder(anilistId, malId) {
  const startId = anilistId || (await anilist(malQuery, { id: malId })).Page.media[0]?.id
  return toOrder(startId ? await walkRelations(startId) : [])
}

// Shaped like AniList media, so both sources are ordered and linked the same way.
function toMalMedia(anime) {
  const edges = (anime.relations ?? []).flatMap(({ relation, entry }) => {
    // Jikan sometimes leaves the page's colon on the name.
    const relationType = malRelationTypes[relation.toLowerCase().replace(":", "").trim()]
    return entry.filter((other) => other.type === "anime").map((other) => ({ relationType, node: { id: other.mal_id, type: "ANIME" } }))
  })
  return {
    id: anime.mal_id,
    idMal: anime.mal_id,
    format: malFormats[anime.type],
    status: malStatuses[anime.status],
    siteUrl: anime.url,
    title: { romaji: anime.title, english: anime.title_english },
    startDate: anime.aired.prop.from,
    relations: { edges },
  }
}

// Each anime is cached on its own, so a walk cut short resumes where it stopped.
async function walkMal(startId) {
  const known = new Map()
  const queue = [startId]
  let requests = 0
  let partial = false

  for (let index = 0; index < queue.length && known.size < maxEntries; index++) {
    const key = `watch-order:mal:${queue[index]}`
    const hit = await caye.cache.get({ key }).catch(() => null)
    let media = hit?.kind === "text" ? JSON.parse(hit.text) : null

    if (!media) {
      if (requests >= jikanRequestsPerCall) {
        partial = true
        continue
      }
      requests++
      const response = await caye.http({ url: `${jikanUrl}${queue[index]}/full` })
      if (response.status === 404) continue
      if (response.status === 429) {
        requests = jikanRequestsPerCall
        partial = true
        continue
      }
      if (response.status !== 200) throw new Error(`Jikan request failed with status ${response.status}`)
      media = toMalMedia(JSON.parse(response.body).data)
      await caye.cache.set({ key, value: { kind: "text", text: JSON.stringify(media) }, ttlSeconds: cacheSeconds })
    }

    known.set(media.id, media)
    for (const id of relatedIds(media)) {
      if (!queue.includes(id)) queue.push(id)
    }
  }

  return { ...toOrder([...known.values()]), partial }
}

caye.register("kaks.watch-order:tools", {
  action: {
    async run(context, request) {
      const text = (name) => request?.input?.object?.[name]?.text
      const anilistId = Number(text("anilistId")) || 0
      const malId = Number(text("malId")) || 0
      const result = await lookUp(text("source"), anilistId, malId)
      return { kind: "text", text: JSON.stringify(result) }
    },
  },
})

async function lookUp(source, anilistId, malId) {
  const nothing = { entries: [], edges: [] }
  if (source === "mal") return malId ? walkMal(malId) : nothing
  if (!anilistId && !malId) return nothing
  return cached(`watch-order:v2:${anilistId || `mal-${malId}`}`, cacheSeconds, () => anilistOrder(anilistId, malId))
}
