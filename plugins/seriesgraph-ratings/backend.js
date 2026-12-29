const pluginId = "kaks.seriesgraph-ratings"
const apiUrl = "https://api.seriesgraph.com/v1"
// This plugin's Series Graph app. A public OAuth client, so there is no secret.
const clientId = "sgc_SsiprWDqQdj70z9oggCPaSsO"

// The longest Series Graph's API terms allow.
const communityCacheSeconds = 12 * 60 * 60
// Caye keeps badges this long too.
const ownCacheSeconds = 10 * 60
// Caye runs at most 8 host calls at once and rejects ones that wait too long.
const parallelReads = 8
const pageSize = 100
// Keeps an upload step well inside the 30 seconds a call may take.
const showsPerCall = 20
// Series Graph allows 600 rating writes an hour, 200 for new accounts. This leaves room for normal syncing.
const uploadsPerHour = 100

// Films Graph is Series Graph's sister site for movies, on the same account.
const media = {
  show: { list: "/me/ratings", one: "/me/ratings/shows", key: "show" },
  movie: { list: "/me/ratings/films", one: "/me/ratings/films", key: "film" },
}
const emptyPull = { entries: [], fields: ["rating"], ratingStep: 0.1, ratingMax: 10 }
// Caye runs badge and surface actions without a connection, so the link surface looks it up and it is remembered here.
const connectionRecord = { key: "connection", scope: "personal" }

// Caye values and storage

const toValue = (fields) => ({ kind: "object", object: Object.fromEntries(Object.entries(fields).map(([name, text]) => [name, { kind: "text", text: String(text) }])) })

const fromValue = (value) => Object.fromEntries(Object.entries(value?.object ?? {}).map(([name, field]) => [name, field.text]))

async function readRecord(address) {
  return caye.records.get(address).catch((error) => {
    if (error.code !== "not_found") throw error
  })
}

const cacheJson = (key, value, ttlSeconds) => caye.cache.set({ key, value: { kind: "text", text: JSON.stringify(value) }, ttlSeconds })

async function cached(key, ttlSeconds, load) {
  const hit = await caye.cache.get({ key }).catch(() => null)
  if (hit?.kind === "text") return JSON.parse(hit.text)

  const value = await load()
  await cacheJson(key, value, ttlSeconds)
  return value
}

// Sign-in

// Off unless asked for, so people who only want the episode badges never have their account read or changed.
const syncsRatings = (context) => context.config?.syncRatings === "true"

const isApiKey = (secret) => secret.startsWith("sg_live_")

async function postForm(path, fields) {
  const body = Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")
  const response = await caye.http({ url: `${apiUrl}/oauth/${path}`, method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-store" }, body })
  return { status: response.status, ...JSON.parse(response.body || "{}") }
}

// Device sign-in, so no redirect address has to be registered for each Caye server.
async function startSignIn(context, { state }) {
  // `caye package test` passes no state.
  if (!state) return { code: "TEST", url: "https://seriesgraph.com/link" }
  // Without rating access, the public community ratings are all the sign-in can do.
  const scope = syncsRatings(context) ? "profile ratings:read ratings:write" : "profile"
  const device = await postForm("device", { client_id: clientId, scope })
  if (device.status !== 200) throw new Error(`Series Graph refused to start sign-in: ${device.error ?? device.status}`)
  return {
    code: device.user_code,
    url: device.verification_uri_complete,
    interval: device.interval,
    expiresIn: device.expires_in,
    data: JSON.stringify({ clientId, deviceCode: device.device_code }),
  }
}

async function completeSignIn({ data }) {
  if (!data) return { pending: true }
  const { clientId, deviceCode } = JSON.parse(data)
  const tokens = await postForm("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: clientId, device_code: deviceCode })
  if (tokens.error === "authorization_pending" || tokens.error === "slow_down") return { pending: true }
  if (tokens.status !== 200) throw new Error(`Series Graph sign-in failed: ${tokens.error ?? tokens.status}`)
  return { value: JSON.stringify({ clientId, refreshToken: tokens.refresh_token }) }
}

async function refresh(address, clientId, refreshToken) {
  const tokens = await postForm("token", { grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken })
  if (tokens.error === "invalid_grant") throw { code: "needs-auth", message: "Sign in to Series Graph again." }
  if (tokens.status !== 200) throw new Error(`Series Graph sign-in refresh failed with status ${tokens.status}`)

  const value = toValue({ refreshToken: tokens.refresh_token, accessToken: tokens.access_token, expiresAt: Date.now() + tokens.expires_in * 1000 })
  await caye.records.set({ ...address, value })
  return tokens.access_token
}

// Series Graph replaces the refresh token on every use and plugins can't rewrite a connection secret,
// so the newest tokens live in a record. It is keyed by the sign-in, not the connection: badges and sync can
// run under different connection ids, and using a replaced token again ends the whole sign-in.
async function accessToken(secret) {
  const { clientId, refreshToken } = JSON.parse(secret)
  const digest = await caye.crypto.hash({ algorithm: "sha256", data: refreshToken })
  const address = { key: `tokens:${digest.value}`, scope: "server" }

  // Badges and the link ask at the same moment. Two refreshes would each retire the other's tokens, so one
  // request claims the record and the rest wait for what it saves.
  for (let attempt = 0; attempt < 30; attempt++) {
    const record = await readRecord(address)
    const saved = fromValue(record?.value)
    if (Number(saved.expiresAt) > Date.now() + 60000) return saved.accessToken
    if (Number(saved.lockedUntil) > Date.now()) {
      await caye.sleep(500)
      continue
    }
    const lock = toValue({ ...saved, lockedUntil: Date.now() + 10000 })
    const claimed = await caye.records.set({ ...address, expectedRevision: record?.revision ?? "0", value: lock }).catch((error) => {
      if (error.code !== "host_denied") throw error
    })
    if (claimed) return refresh(address, clientId, saved.refreshToken ?? refreshToken)
  }
  throw new Error("Timed out waiting for the Series Graph sign-in to refresh.")
}

// The secret field holds either a pasted API key or what Sign in stored.
async function readToken(context) {
  const secret = (await caye.secret(context.config.apiKey)).trim()
  if (isApiKey(secret)) return secret
  if (!secret.startsWith("{")) throw { code: "needs-auth", message: "Use Sign in, or paste a Series Graph API key." }
  return accessToken(secret)
}

// Null unless the sign-in may read and change the member's ratings, which an API key can't.
async function memberToken(context) {
  if (!syncsRatings(context)) return null
  const token = await readToken(context)
  return isApiKey(token) ? null : token
}

// Series Graph API

// Null when Series Graph doesn't have the title or episode, or the episode hasn't aired.
async function seriesGraph(token, path, { method = "GET", body } = {}) {
  const headers = isApiKey(token) ? { "X-API-Key": token } : { Authorization: `Bearer ${token}` }
  if (body) headers["Content-Type"] = "application/json"
  // Caye reuses a GET for 30 seconds, which would hide a rating that was just changed.
  headers["Cache-Control"] = "no-cache"
  const response = await caye.http({ url: `${apiUrl}${path}`, method, headers, body: body && JSON.stringify(body) })

  if (response.status === 404 || response.status === 422) return null
  if (response.status === 401) throw { code: "needs-auth", message: "Series Graph rejected the sign-in or API key." }
  if (response.status === 403) throw { code: "needs-auth", message: "Sign in again to let Series Graph share and change your ratings." }
  if (response.status === 429) throw { code: "rate-limited", retry_after: Number(response.headers["retry-after"]) || 60 }
  if (response.status !== 200) throw new Error(`Series Graph request failed with status ${response.status}`)
  return JSON.parse(response.body)
}

const ratingPath = (type, tmdbId) => `${media[type].one}/${encodeURIComponent(tmdbId)}`

// Series Graph stores one decimal.
const toOneDecimal = (rating) => Math.round(rating * 10) / 10

// Operations of the `fetch` action. They run through `runAction` to get a connection, and so the sign-in.

async function communityRatings(context, id) {
  const found = await seriesGraph(await readToken(context), `/shows/${encodeURIComponent(id)}/episodes`)
  return found ? { url: found.show.url, episodes: found.episodes } : { url: null, episodes: [] }
}

async function ownRatings(context, id) {
  const token = await memberToken(context)
  const found = token && (await seriesGraph(token, ratingPath("show", id)))
  return { episodes: found?.episodes ?? [] }
}

async function writeEpisodeRating(context, id, season, episode, score) {
  const token = await memberToken(context)
  if (!token) return { allowed: false }
  const path = `${ratingPath("show", id)}/seasons/${season}/episodes/${episode}`
  const saved = await seriesGraph(token, path, score ? { method: "PUT", body: { rating: score } } : { method: "DELETE" })
  return { allowed: true, saved: Boolean(saved), episodes: saved?.episodes }
}

async function runFetch(context, input) {
  const id = input("tmdbId")
  if (input("op") === "mine") return ownRatings(context, id)
  if (input("op") === "rate") return writeEpisodeRating(context, id, input("season"), input("episode"), Number(input("score")))
  return communityRatings(context, id)
}

// Ratings of library shows

const getItem = (itemId) => caye.request("getItem", { path: { itemId } })

const tmdbId = (show) => show.links?.find((link) => link.ref.providerId === "caye.movies-shows:tmdb" && link.ref.type === "tv")?.ref.nativeId

const byNumber = (episodes) => new Map(episodes.map((episode) => [`${episode.season}:${episode.episode}`, episode]))

// Matching episodes to TMDB, whose numbering Series Graph follows. Libraries numbered by TVDB often split or
// group seasons differently, so season and number alone would show another episode's rating.

async function readPages(load) {
  const items = []
  let cursor
  do {
    const page = await load(cursor)
    items.push(...page.items)
    cursor = page.page?.nextCursor
  } while (cursor)
  return items
}

function toAiring(episode) {
  const field = (name) => episode.fields?.find((entry) => entry.field === name)?.value
  return {
    id: episode.id,
    title: episode.name ?? "",
    season: field("caye:season")?.number,
    number: field("caye:number")?.number,
    date: field("caye.movies-shows:airs")?.text?.slice(0, 10),
  }
}

const tmdbAirings = (id) =>
  cached(`tmdb-episodes:${id}`, communityCacheSeconds, async () => {
    const ref = { providerId: "caye.movies-shows:tmdb", type: "tv", nativeId: id }
    const episodes = await readPages((cursor) => caye.request("listProviderChildren", { body: { ref, limit: pageSize, ...(cursor && { cursor }) } }))
    return episodes.map(toAiring)
  })

const libraryAirings = async (showId) =>
  (await readPages((cursor) => caye.request("listChildren", { path: { itemId: showId }, query: { limit: 200, ...(cursor && { cursor }) } }))).map(toAiring)

const slot = (episode) => `${episode.season}:${episode.number}`
const dayMs = 24 * 60 * 60 * 1000
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / dayMs
const inOrder = (a, b) => a.season - b.season || a.number - b.number

function titleKey(episode) {
  const title = episode.title.toLowerCase().replace(/[\s!-\/:-@[-`{-~]/g, "")
  // Placeholder names say nothing about which episode it is.
  return /^(episode\d*|tba)?$/.test(title) ? null : title
}

// The episodes whose title no other episode in the list shares.
function uniqueTitles(episodes) {
  const titles = new Map()
  for (const episode of episodes) {
    const title = titleKey(episode)
    if (title) titles.set(title, titles.has(title) ? null : episode)
  }
  return titles
}

// Library item id -> "season:number" on TMDB. Episodes that can't be told apart get no entry.
function matchEpisodes(library, tmdb) {
  const matches = new Map()
  const taken = new Set()
  const unmatched = () => library.filter((episode) => !matches.has(episode.id))
  const free = () => tmdb.filter((episode) => !taken.has(slot(episode)))
  const match = (episode, found) => {
    matches.set(episode.id, slot(found))
    taken.add(slot(found))
  }

  const libraryTitles = uniqueTitles(library)
  const tmdbTitles = uniqueTitles(tmdb)
  for (const [title, episode] of libraryTitles) {
    if (episode && tmdbTitles.get(title)) match(episode, tmdbTitles.get(title))
  }

  const bySlot = new Map(tmdb.map((episode) => [slot(episode), episode]))
  for (const episode of unmatched()) {
    const found = bySlot.get(slot(episode))
    if (found && !taken.has(slot(found)) && daysApart(episode.date, found.date) <= 1) match(episode, found)
  }

  // Same air date, such as a TVDB season TMDB lists as specials. Several on one day pair up in order.
  for (const date of new Set(unmatched().map((episode) => episode.date).filter(Boolean))) {
    const aired = unmatched().filter((episode) => episode.date === date).sort(inOrder)
    const sameDay = free().filter((episode) => episode.date === date)
    const found = (sameDay.length ? sameDay : free().filter((episode) => daysApart(episode.date, date) <= 1)).sort(inOrder)
    if (found.length === aired.length) aired.forEach((episode, index) => match(episode, found[index]))
  }

  // No usable title or date: trust the number only where the whole season has the same length on both sides.
  const length = (episodes, season) => episodes.filter((episode) => episode.season === season).length
  for (const episode of unmatched()) {
    const found = bySlot.get(slot(episode))
    if (found && !taken.has(slot(found)) && episode.season > 0 && length(library, episode.season) === length(tmdb, episode.season)) match(episode, found)
  }

  return matches
}

const episodeKeys = async (showId, id) => matchEpisodes(await libraryAirings(showId), await tmdbAirings(id))

async function savedConnectionId() {
  const connectionId = (await readRecord(connectionRecord))?.value.object.id.text
  if (!connectionId) throw new Error("No Series Graph connection yet. Add one, then reload the show's episodes.")
  return connectionId
}

async function rememberConnection(connectionId) {
  const record = await readRecord(connectionRecord)
  if (record?.value.object.id.text === connectionId) return
  await caye.records.set({ ...connectionRecord, expectedRevision: record?.revision, value: toValue({ id: connectionId }) })
}

async function withConnection(connectionId, fields) {
  const { value } = await caye.request("runAction", {
    path: { actionId: `${pluginId}:fetch` },
    body: { targetIds: [], connectionId, input: toValue(fields) },
  })
  return JSON.parse(value.text)
}

async function showRatings(show) {
  const id = tmdbId(show)
  if (!id) return { url: null, episodes: [] }
  return cached(`seriesgraph:${id}`, communityCacheSeconds, async () => withConnection(await savedConnectionId(), { tmdbId: id }))
}

const ownKey = (connectionId, id) => `mine:${connectionId}:${id}`

// The community ratings still show if the member's own can't be read.
async function memberRatings(show) {
  const id = tmdbId(show)
  if (!id) return []
  try {
    const connectionId = await savedConnectionId()
    const own = await cached(ownKey(connectionId, id), ownCacheSeconds, () => withConnection(connectionId, { op: "mine", tmdbId: id }))
    return own.episodes
  } catch (error) {
    await caye.log(`Own Series Graph ratings unavailable: ${error.message}`.slice(0, 1000))
    return []
  }
}

// Badges

// A stored episode's target id is its item id; provider targets contain "~".
const episodeIds = (request) => (request?.targetIds ?? []).filter((id) => !id.includes("~"))

async function readEpisodes(ids) {
  const episodes = []
  for (let start = 0; start < ids.length; start += parallelReads) {
    const batch = ids.slice(start, start + parallelReads)
    episodes.push(...(await Promise.all(batch.map(async (id) => ({ targetId: id, item: await getItem(id) })))))
  }
  return episodes
}

// Series Graph requires its name next to every rating. Badge icons are drawn in one colour, which turns
// its own icon into a blank square, so the real one is added by the link surface.
function toBadge(targetId, community, own) {
  // Caye drops a badge whose text is over 24 characters, so your own score is just a star and a number.
  const yours = own ? `★${own.rating}` : ""
  const text = community ? `${community.rating.toFixed(1)} · Series Graph ${yours}`.trim() : `${yours} · Series Graph`
  const votes = community && `${String(community.votes).replace(/\B(?=(\d{3})+$)/g, ",")} votes`
  const tooltip = [votes, own && `Your rating: ${own.rating}`].filter(Boolean).join(", ")
  return { targetId, text, tooltip, icon: "star", kind: "meta" }
}

async function episodeBadges(ids) {
  const episodes = await readEpisodes(ids)
  const showIds = [...new Set(episodes.map(({ item }) => item.parentId).filter(Boolean))]
  const badges = []

  // One show at a time keeps well under Series Graph's 5 requests per second.
  for (const showId of showIds) {
    const show = await getItem(showId)
    const id = tmdbId(show)
    if (!id) continue
    const communityByKey = byNumber((await showRatings(show)).episodes)
    const ownByKey = byNumber(await memberRatings(show))
    const keys = await episodeKeys(showId, id)

    for (const { targetId, item } of episodes) {
      if (item.parentId !== showId) continue
      const key = keys.get(item.id)
      if (communityByKey.has(key) || ownByKey.has(key)) badges.push(toBadge(targetId, communityByKey.get(key), ownByKey.get(key)))
    }
  }

  return { badges }
}

// The link above the episodes, and the score buttons in an episode's menu

async function showSummary(itemId, connectionId) {
  await rememberConnection(connectionId)
  const { url, episodes } = await showRatings(await getItem(itemId))
  return { url, rated: episodes.length }
}

// Without a score this only reports the current one.
async function rateEpisode(itemId, score) {
  const item = await getItem(itemId)
  const show = await getItem(item.parentId)
  const id = tmdbId(show)
  if (!id) return { message: "This show has no TMDB match." }

  const key = (await episodeKeys(item.parentId, id)).get(item.id)
  if (!key) return { message: "This episode couldn't be matched to one on TMDB." }
  const ownScore = (episodes) => byNumber(episodes).get(key)?.rating ?? null
  if (score === undefined) return { score: ownScore(await memberRatings(show)) }

  const connectionId = await savedConnectionId()
  const [season, episode] = key.split(":")
  const result = await withConnection(connectionId, { op: "rate", tmdbId: id, season, episode, score })
  if (!result.allowed) return { message: "Turn on Sync my ratings on your Series Graph connection, then sign in again." }
  if (!result.saved) return { message: "Series Graph has no such episode, or it hasn't aired yet." }

  await cacheJson(ownKey(connectionId, id), { episodes: result.episodes }, ownCacheSeconds)
  return { score: ownScore(result.episodes), message: score ? `Rated ${score} on Series Graph.` : "Removed your rating." }
}

// Rating sync

function toEntry(type, row) {
  const title = row[media[type].key]
  return {
    ref: { providerId: `${pluginId}:tracker`, type, nativeId: String(title.tmdb_id) },
    revision: row.rated_at ?? "none",
    rating: row.rating,
    title: title.name ?? title.title ?? undefined,
    year: title.year ?? undefined,
    url: title.url,
    ids: { tmdbid: String(title.tmdb_id) },
  }
}

const listRatings = (token, type, page) => seriesGraph(token, `${media[type].list}?page=${page}&limit=${pageSize}`)

async function ratedShowIds(token) {
  const ids = new Set()
  for (let page = 1, more = true; more; page++) {
    const { data, pagination } = await listRatings(token, "show", page)
    for (const row of data) if (row.rating !== null) ids.add(String(row.show.tmdb_id))
    more = pagination.has_more
  }
  return ids
}

// Caye doesn't link a show that is only scored in the library to Series Graph, so it would never push it.
// Uploading it here lets the pull that follows link it, after which Caye syncs it as usual.
async function sendShowRatings(context, token, offset, libraryCursor) {
  const query = { kindId: "caye.movies-shows:show", topLevel: true, limit: pageSize }
  if (libraryCursor) query.cursor = libraryCursor
  const library = await caye.request("listItems", { query })
  const scored = library.items.filter((item) => item.personal?.rating >= 1 && item.personal.syncTrackers !== false)
  const batch = scored.slice(offset, offset + showsPerCall)

  if (batch.length) {
    // Caye syncs on title opens too, so the limit is per clock hour rather than per sync.
    const key = `uploads:${context.connectionId}:${Math.floor(Date.now() / 3600000)}`
    let sent = Number((await caye.cache.get({ key }).catch(() => null))?.text ?? 0)
    const rated = await ratedShowIds(token)
    for (const item of batch) {
      // The rest goes in a later sync, which skips what is already there.
      if (sent >= uploadsPerHour) return "show:1"
      const id = tmdbId(await getItem(item.id))
      if (!id || rated.has(id)) continue
      await seriesGraph(token, ratingPath("show", id), { method: "PUT", body: { rating: toOneDecimal(item.personal.rating) } })
      await caye.cache.set({ key, value: { kind: "text", text: String(++sent) }, ttlSeconds: 3600 })
      // Series Graph allows 5 requests a second.
      await caye.sleep(220)
    }
  }

  const nextOffset = offset + batch.length
  if (nextOffset < scored.length) return `send|${nextOffset}|${libraryCursor}`
  const nextPage = library.page?.nextCursor
  return nextPage ? `send|0|${nextPage}` : "show:1"
}

// The cursor walks through uploading missing show ratings, then listing shows, then movies.
async function pull(context, input) {
  if (!context.config?.apiKey) return emptyPull
  const token = await memberToken(context)
  if (!token) return { ...emptyPull, skipped: ["show", "movie"] }

  // Caye passes no input when it only checks the connection, which must not upload anything.
  const step = input?.cursor || (input ? "send|0|" : "show:1")
  if (step.startsWith("send|")) {
    const [, offset, ...libraryCursor] = step.split("|")
    return { ...emptyPull, cursor: await sendShowRatings(context, token, Number(offset), libraryCursor.join("|")) }
  }
  const [type, page] = step.split(":")
  const { data, pagination } = await listRatings(token, type, page)
  // A show is listed for rated episodes too; only a rating of the whole title maps to Caye's.
  const entries = data.filter((row) => row.rating !== null).map((row) => toEntry(type, row))
  const next = pagination.has_more ? `${type}:${Number(page) + 1}` : type === "show" ? "movie:1" : undefined
  return { ...emptyPull, entries, cursor: next }
}

async function pushEntry(token, { ref, baseRevision, fields }) {
  const unsupported = (reason) => ({ ref, outcome: "unsupported", reason })
  if (!("rating" in fields)) return { ref, outcome: "skipped" }

  const rating = fields.rating === null ? null : toOneDecimal(fields.rating)
  // Unrating a film on Films Graph also deletes its watch history.
  if (ref.type === "movie" && !rating) return unsupported("Removing a movie rating would delete its Films Graph watches.")
  if (rating && rating < 1) return unsupported("Series Graph ratings start at 1.")

  const path = ratingPath(ref.type, ref.nativeId)
  const remote = await seriesGraph(token, path)
  if (!remote) return unsupported("Series Graph doesn't know this title.")
  if (remote.rating !== null && remote.rating !== rating && baseRevision && remote.rated_at !== baseRevision) {
    return { ref, outcome: "conflict", remote: toEntry(ref.type, remote) }
  }

  // `keep_watches` stops a film rating from also logging a viewing dated today.
  const body = ref.type === "movie" ? { rating, keep_watches: true } : { rating }
  const saved = await seriesGraph(token, path, rating ? { method: "PUT", body } : { method: "DELETE" })
  if (!saved) return unsupported("Series Graph doesn't know this title.")
  return { ref, outcome: "applied", revision: saved.rated_at ?? "none" }
}

async function push(context, entries) {
  if (!entries.length) return { entries: [] }
  const token = await memberToken(context)
  if (!token) return { entries: entries.map(({ ref }) => ({ ref, outcome: "skipped" })) }

  const outcomes = []
  for (const entry of entries) outcomes.push(await pushEntry(token, entry))
  return { entries: outcomes }
}

// Registration

const asText = (result) => ({ kind: "text", text: JSON.stringify(result) })

caye.register(`${pluginId}:tracker`, {
  tracker: {
    pull,
    push: (context, input) => push(context, input?.entries ?? []),
  },
  connect: {
    start: (context, input) => startSignIn(context, input ?? {}),
    complete: (_context, input) => completeSignIn(input ?? {}),
  },
})

caye.register(`${pluginId}:tools`, {
  action: {
    async run(context, request) {
      const action = request?.actionId
      const input = (name) => request?.input?.object?.[name]?.text

      if (action === `${pluginId}:fetch` && input("tmdbId")) return asText(await runFetch(context, input))
      if (action === `${pluginId}:rate` && input("episodeId")) return asText(await rateEpisode(input("episodeId"), request.input.object.score?.number))
      if (action === `${pluginId}:show-url` && input("itemId")) return asText(await showSummary(input("itemId"), input("connectionId")))

      // `caye package test` sends no targets and only accepts a plain value back.
      const ids = episodeIds(request)
      return ids.length ? episodeBadges(ids) : { kind: "empty" }
    },
  },
})
