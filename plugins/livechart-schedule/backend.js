// LiveChart rejects requests without an app-like User-Agent.
const HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/graphql-response+json, application/json",
  "User-Agent": "me.livechart.android/7.7.2 (Linux; Android 16 SDK 36; Google Pixel 8 Pro)",
}

// More than 8 anime with 30 schedules each exceeds LiveChart's query complexity limit.
const BATCH_SIZE = 8

const QUERY = `query($ids: [BigInt!], $first: Int) {
  anime(anilistId_in: $ids, first: $first) {
    nodes {
      anilistUrl
      releaseSchedules(first: 30) {
        nodes {
          network { name }
          tracks { languageCode category }
          releaseState {
            previousRelease { date numberRange { minNumber size } }
            nextRelease { date numberRange { minNumber size } }
          }
        }
      }
    }
  }
}`

// AniList returns 25 episodes per list; the upcoming one covers long-running titles.
const AIRING_QUERY = `query($ids: [Int]) {
  Page(perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id
      first: airingSchedule { nodes { episode airingAt } }
      upcoming: airingSchedule(notYetAired: true) { nodes { episode airingAt } }
    }
  }
}`

// LiveChart lists schedules in no meaningful order, and regional pickups release at other times.
const NETWORKS = ["Crunchyroll", "Netflix", "HIDIVE", "Disney+"]

async function fetchSchedules(anilistIds) {
  const res = await caye.http({
    url: "https://www.livechart.me/graphql",
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ query: QUERY, variables: { ids: anilistIds.map(Number), first: anilistIds.length } }),
  })
  if (res.status !== 200) throw new Error(`LiveChart request failed (${res.status})`)

  const { data, errors } = JSON.parse(res.body)
  if (errors) throw new Error(`LiveChart: ${errors[0].message}`)

  const schedules = {}
  for (const anime of data.anime.nodes) {
    const match = /anilist\.co\/anime\/(\d+)/.exec(anime.anilistUrl)
    if (match) schedules[match[1]] = anime.releaseSchedules.nodes
  }
  return schedules
}

// [episode, Japan air time] pairs for each AniList id.
async function fetchAirings(anilistIds) {
  const res = await caye.http({
    url: "https://graphql.anilist.co",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: AIRING_QUERY, variables: { ids: anilistIds.map(Number) } }),
  })
  if (res.status !== 200) throw new Error(`AniList request failed (${res.status})`)

  const airings = {}
  for (const media of JSON.parse(res.body).data.Page.media) {
    const nodes = media.first.nodes.concat(media.upcoming.nodes)
    airings[media.id] = nodes.map((n) => [n.episode, n.airingAt * 1000])
  }
  return airings
}

async function inBatches(ids, size, fetch) {
  const results = {}
  for (let i = 0; i < ids.length; i += size) Object.assign(results, await fetch(ids.slice(i, i + size)))
  return results
}

// Caye asks about a series and then about its AniList seasons in separate calls, often with the same ids.
async function fetchTitles(anilistIds) {
  const titles = {}
  const missing = []
  for (const id of anilistIds) {
    const hit = await caye.cache.get({ key: id })
    if (hit) titles[id] = JSON.parse(hit.text)
    else missing.push(id)
  }

  const schedules = await inBatches(missing, BATCH_SIZE, fetchSchedules)
  const upcoming = Object.keys(schedules).filter((id) => schedules[id].some((s) => s.releaseState.nextRelease))
  const airings = await inBatches(upcoming, 50, fetchAirings)

  for (const id of missing) {
    titles[id] = { schedules: schedules[id] || [], airings: airings[id] || [] }
    const value = { kind: "text", text: JSON.stringify(titles[id]) }
    await caye.cache.set({ key: id, value, ttlSeconds: 600 })
  }
  return titles
}

function hasTrack(schedule, category, language) {
  return schedule.tracks.some(
    (t) => t.category === category && (t.languageCode === language || t.languageCode.indexOf(`${language}-`) === 0),
  )
}

function networkRank(schedule) {
  const rank = NETWORKS.indexOf(schedule.network.name)
  return rank < 0 ? NETWORKS.length : rank
}

// The best streaming schedule with a track in the first of the languages that has one.
function pickStreaming(schedules, category, languages) {
  for (const language of languages) {
    const [best] = schedules
      .filter((s) => s.network && hasTrack(s, category, language))
      .sort((a, b) => !a.releaseState.nextRelease - !b.releaseState.nextRelease || networkRank(a) - networkRank(b))
    if (best) return { schedule: best, language }
  }
  return null
}

// LiveChart only dates the latest and the upcoming release (either can be a batch of episodes).
// Later episodes keep the upcoming one's delay behind the Japan air time, which also follows breaks.
function releasedEpisodes(schedule, season, airings) {
  const { previousRelease, nextRelease } = schedule.releaseState
  const episodes = []
  const add = (number, time) => {
    const releaseAt = new Date(time).toISOString()
    episodes.push(season === undefined ? { number, releaseAt } : { season, number, releaseAt })
  }

  for (const release of [previousRelease, nextRelease]) {
    if (!release || !release.date || !release.numberRange) continue
    const { minNumber, size } = release.numberRange
    for (let number = minNumber; number < minNumber + (size || 1); number++) {
      add(number, release.date)
    }
  }

  const next = nextRelease && nextRelease.numberRange
  const airTimes = new Map(airings)
  if (!next || next.size > 1 || !airTimes.has(next.minNumber)) return episodes
  const delay = Date.parse(nextRelease.date) - airTimes.get(next.minNumber)
  for (const [number, airedAt] of airTimes) {
    if (number > next.minNumber) add(number, airedAt + delay)
  }
  return episodes
}

function toTracks(schedules, language, season, airings) {
  const languages = [language, "en"]
  const japan = schedules.find((s) => !s.network)
  const simulcast = pickStreaming(schedules, "TEXTUAL", languages)
  const dub = pickStreaming(schedules, "AURAL", languages.filter((l) => l !== "ja"))

  return [
    japan && { track: "broadcast", schedule: japan },
    simulcast && { track: "simulcast", ...simulcast },
    dub && { track: "dub", ...dub },
  ]
    .filter(Boolean)
    .map(({ track, schedule, language }) => ({
      track,
      ...(language && { language, label: schedule.network.name }),
      episodes: releasedEpisodes(schedule, season, airings),
    }))
    .filter((t) => t.episodes.length)
}

async function read(context, request) {
  const entries = (request.entries || []).filter((e) => e.ids && e.ids.anilistid)
  const anilistIds = [...new Set(entries.map((e) => e.ids.anilistid))]

  const titles = await fetchTitles(anilistIds)

  const observations = {}
  for (const entry of entries) {
    const language = (entry.language || "en").toLowerCase().split("-")[0]
    // Covering entries are numbered per AniList entry; Caye maps those onto the series itself.
    const season = entry.covering ? undefined : entry.season || 1
    const { schedules, airings } = titles[entry.ids.anilistid]
    const tracks = toTracks(schedules, language, season, airings)
    if (tracks.length) observations[entry.targetKey] = { schedules: tracks }
  }
  return { observations }
}

caye.register("kaks.livechart-schedule:supplement", { supplement: { read } })
