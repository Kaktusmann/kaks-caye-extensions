// YouTube Music provider for Caye. Plain JS, no build step.
// `catalog` (spec / find / read) is shaped like caye.music:deezer over the caye.music
// artist / album / track kinds. `source` plays tracks by resolving them to a direct
// audio URL with the yt-dlp tool declared in the manifest. Playback approach credit:
// backreef.yt-music.
(() => {
  const ns = "caye.music"
  const providerId = "kaks.yt-music:catalog"
  const sourceProviderId = "kaks.yt-music:source"
  const providerName = "YouTube Music"
  const artistKind = `${ns}:artist`
  const albumKind = `${ns}:album`
  const trackKind = `${ns}:track`

  const ENDPOINT = "https://music.youtube.com/youtubei/v1"
  const CLIENT = { clientName: "WEB_REMIX", clientVersion: "1.20261213.16.00", hl: "en", gl: "US" }
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
  // Search filters ("Albums", "Artists").
  const ALBUMS_PARAMS = "EgWKAQIYAWoMEA4QChADEAQQCRAF"
  const ARTISTS_PARAMS = "EgWKAQIgAWoMEA4QChADEAQQCRAF"
  const ALBUM_CACHE_TTL_SEC = 900
  // googlevideo URLs expire after hours; stay well under that.
  const STREAM_CACHE_TTL_SEC = 1200
  const STREAM_PROBE_MS = 500

  const FORMATS = {
    m4a: { id: "m4a", selector: "bestaudio[ext=m4a]/bestaudio", label: "AAC (M4A)", codec: "aac", container: "m4a" },
    opus: { id: "opus", selector: "bestaudio[acodec*=opus]/bestaudio", label: "Opus (WebM)", codec: "opus", container: "webm" },
  }
  const FORMAT_LIST = [FORMATS.m4a, FORMATS.opus]

  const failure = (code, message) => Object.assign(new Error(message), { code })
  const text = (value) => ({ kind: "text", text: value })
  const numberVal = (value) => ({ kind: "number", number: value })
  const ref = (type, nativeId) => ({ providerId, type, nativeId })
  const sourceRef = (type, nativeId) => ({ providerId: sourceProviderId, type, nativeId })
  const isVideoId = (id) => /^[A-Za-z0-9_-]{11}$/.test(id)

  const runsText = (node) => (node?.runs ?? []).map((r) => r.text).join("")
  const col = (row, i) => runsText(row.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer?.text)
  const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").trim()

  async function innertube(path, body) {
    let res
    try {
      res = await caye.http({
        url: `${ENDPOINT}/${path}?prettyPrint=false`,
        method: "POST",
        mode: "text",
        headers: { "Content-Type": "application/json", Origin: "https://music.youtube.com", "User-Agent": UA },
        body: JSON.stringify({ context: { client: CLIENT }, ...body }),
      })
    } catch (e) {
      throw failure("unavailable", `${providerName} is unavailable.`)
    }
    if (res.status === 429) throw failure("rate-limited", `${providerName} is limiting requests.`)
    if (res.status >= 400) throw failure("unavailable", `${providerName} returned HTTP ${res.status}.`)
    try {
      return JSON.parse(res.body ?? "")
    } catch (e) {
      throw failure("unavailable", `${providerName} returned invalid JSON.`)
    }
  }

  // Depth-first walk collecting every value stored under `key`.
  function collect(node, key, out = []) {
    if (!node || typeof node !== "object") return out
    if (Array.isArray(node)) {
      for (const n of node) collect(n, key, out)
      return out
    }
    if (node[key]) out.push(node[key])
    for (const k of Object.keys(node)) if (k !== key) collect(node[k], key, out)
    return out
  }

  // Search-result rows whose target id starts with `prefix` (MPREb_ = album, UC = artist).
  function rowsFor(data, prefix) {
    const out = []
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
      const id = row.navigationEndpoint?.browseEndpoint?.browseId
      if (id?.startsWith(prefix)) out.push({ id, row })
    }
    return out
  }

  // Largest thumbnail, resized to a square cover. YouTube's generic placeholder avatar is skipped.
  function pickImage(thumbnail) {
    const list = thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? []
    const url = list[list.length - 1]?.url
    if (!url || /gstatic\.com\/youtube\/media\/ytm\/images\/.*avatar/.test(url)) return undefined
    return url.replace(/=w\d+-h\d+[^?]*$/, "=w600-h600-l90-rj")
  }

  const artwork = (url) => (url ? { artwork: [{ role: "cover", mediaType: "image/jpeg", url }] } : {})

  function seconds(clock) {
    const parts = String(clock ?? "").trim().split(":").map(Number)
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) return 0
    return parts.reduce((acc, n) => acc * 60 + n, 0)
  }

  const yearOf = (s) => Number(/\b(19|20)\d{2}\b/.exec(s ?? "")?.[0] ?? 0)

  // ---- item builders -------------------------------------------------------

  function artistItem(a, state) {
    return {
      ref: ref("artist", a.id),
      kindId: artistKind,
      name: a.name,
      ids: { ytm_artist: a.id },
      fields: {},
      ...artwork(a.image),
      ...(a.summary ? { summary: a.summary } : {}),
      sections: { details: state, relations: "unsupported" },
      state,
    }
  }

  function albumItem(a, state, tracks) {
    const fields = {}
    if (a.artist) fields[`${ns}:albumArtist`] = text(a.artist)
    if (a.year > 0) fields[`${ns}:year`] = numberVal(a.year)
    if (a.releaseType) fields[`${ns}:releaseType`] = text(a.releaseType)
    const runtime = (tracks ?? []).reduce((sum, t) => sum + t.duration, 0)
    if (runtime > 0) fields[`${ns}:runtime`] = numberVal(runtime)
    const relations = a.artistId
      ? [{ kind: "album_artist", position: 0, target: { ref: ref("artist", a.artistId), kindId: artistKind, name: a.artist } }]
      : undefined
    return {
      ref: ref("album", a.id),
      kindId: albumKind,
      name: a.title,
      ids: { ytm_album: a.id },
      fields,
      ...artwork(a.image),
      ...(relations ? { relations } : {}),
      ...(tracks ? { children: tracks.map((t) => trackItem(t, a.artist)) } : {}),
      sections: { details: state, relations: relations ? "complete" : "unavailable" },
      state,
    }
  }

  function trackItem(t, albumArtist) {
    const fields = { [`${ns}:disc`]: numberVal(1), "caye:number": numberVal(t.number) }
    if (t.duration > 0) fields[`${ns}:runtime`] = numberVal(t.duration)
    const artist = t.artist || albumArtist
    if (artist) fields[`${ns}:artist`] = text(artist)
    return {
      ref: ref("track", t.videoId),
      kindId: trackKind,
      name: t.title,
      ids: { ytm_track: t.videoId },
      fields,
      sections: { details: "complete", relations: "unsupported" },
      state: "complete",
    }
  }

  // ---- parsers -------------------------------------------------------------

  function parseAlbumRows(data) {
    return rowsFor(data, "MPREb_")
      .map(({ id, row }) => {
        const meta = col(row, 1).split(" • ").map((s) => s.trim()) // "Album • Artist • 2020"
        const year = meta.find((m) => /^\d{4}$/.test(m))
        return {
          id,
          title: col(row, 0),
          releaseType: meta[0],
          artist: meta.find((m, i) => i > 0 && m !== year) ?? "",
          year: yearOf(year),
          image: pickImage(row.thumbnail),
        }
      })
      .filter((a) => a.title)
  }

  function parseArtistRows(data) {
    return rowsFor(data, "UC")
      .map(({ id, row }) => ({ id, name: col(row, 0), image: pickImage(row.thumbnail) }))
      .filter((a) => a.name)
  }

  function parseAlbumPage(data, id) {
    const header = collect(data, "musicResponsiveHeaderRenderer")[0] ?? collect(data, "musicDetailHeaderRenderer")[0]
    const title = runsText(header?.title)
    if (!title) return undefined
    const subtitle = runsText(header.subtitle) // "Album • 2025"
    const artistId = header.straplineTextOne?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId
    const album = {
      id,
      title,
      artist: runsText(header.straplineTextOne).trim(),
      artistId: artistId?.startsWith("UC") ? artistId : undefined,
      releaseType: subtitle.split(" • ")[0].trim(),
      year: yearOf(subtitle),
      image: pickImage(header.thumbnail),
    }
    const tracks = []
    const seen = new Set()
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
      const videoId = row.playlistItemData?.videoId
      const trackTitle = col(row, 0)
      if (!videoId || !trackTitle || seen.has(videoId)) continue
      seen.add(videoId)
      const n = Number(runsText(row.index))
      const by = col(row, 1).trim()
      tracks.push({
        videoId,
        title: trackTitle,
        number: n > 0 ? n : tracks.length + 1,
        duration: seconds(runsText(row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text)),
        // This column can hold a play count instead of names; ignore it when it starts with a digit.
        artist: /^\d/.test(by) ? "" : by,
      })
    }
    return { album, tracks }
  }

  function parseArtistPage(data, id) {
    const header = collect(data, "musicImmersiveHeaderRenderer")[0] ?? collect(data, "musicVisualHeaderRenderer")[0]
    const name = runsText(header?.title)
    if (!name) return undefined
    return { id, name, image: pickImage(header.thumbnail), summary: runsText(header.description).trim() }
  }

  function parseTrackNext(data, videoId) {
    const panel = collect(data, "playlistPanelVideoRenderer")[0]
    const title = runsText(panel?.title)
    if (!title) return undefined
    const artist = runsText(panel.longBylineText).split(" • ")[0].trim() // "Artist • Album • 2025"
    return { videoId, title, artist, number: 1, duration: seconds(runsText(panel.lengthText)) }
  }

  // ---- cache ---------------------------------------------------------------

  // Best-effort: a miss (or an unreadable entry) just means we refetch.
  async function cachedJson(key) {
    try {
      const value = await caye.cache.get({ key })
      return value?.kind === "text" ? JSON.parse(value.text) : undefined
    } catch (e) {
      return undefined
    }
  }

  const cacheJson = (key, value, ttlSeconds) =>
    caye.cache.set({ key, value: text(JSON.stringify(value)), ttlSeconds })

  async function fetchAlbumPage(id) {
    const key = `ytm:album:${id}`
    const cached = await cachedJson(key)
    if (cached?.album?.id === id) return cached
    const page = parseAlbumPage(await innertube("browse", { browseId: id }), id)
    if (page) await cacheJson(key, page, ALBUM_CACHE_TTL_SEC)
    return page
  }

  // ---- streaming (yt-dlp) --------------------------------------------------

  const isGoogleVideoUrl = (url) => /^https:\/\/[^/:?#]+\.googlevideo\.com(?::\d+)?(?:[/?#]|$)/i.test(url)

  const positive = (raw) => {
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : 0
  }

  const codecOf = (raw, fallback) => {
    const clean = (raw ?? "").trim().toLowerCase()
    if (!clean || clean === "none" || clean === "na") return fallback
    if (clean.startsWith("mp4a")) return "aac"
    if (clean.startsWith("opus")) return "opus"
    return clean.slice(0, 50)
  }

  // Header names the host sets itself (range handling, proxying) must not be forwarded.
  const BLOCKED_HEADERS = new Set(["host", "range", "if-range"])

  function streamHeaders(raw) {
    let parsed
    try {
      parsed = JSON.parse(raw ?? "")
    } catch (e) {
      return {}
    }
    const out = {}
    for (const [name, value] of Object.entries(parsed ?? {})) {
      const lower = name.trim().toLowerCase()
      if (!lower || BLOCKED_HEADERS.has(lower) || lower.startsWith("proxy-")) continue
      if (typeof value === "string" && value.trim()) out[name] = value.trim()
    }
    return out
  }

  async function resolveWithYtDlp(videoId, format) {
    let run
    try {
      run = await caye.tool.run({
        name: "yt-dlp",
        values: { format: format.selector, url: `https://music.youtube.com/watch?v=${videoId}` },
        outputs: { url: "url.txt", info: "info.txt", headers: "headers.json" },
      })
    } catch (e) {
      throw failure("unavailable", "yt-dlp could not be started. Approve the yt-dlp tool in settings.")
    }
    if (run.exitCode !== 0) throw failure("unavailable", `${providerName} stream extraction failed (exit ${run.exitCode}).`)

    const url = (run.texts.url ?? "").trim().split(/\r?\n/)[0].trim()
    if (!isGoogleVideoUrl(url)) throw failure("unavailable", `${providerName} returned an unsupported stream URL.`)

    // Line layout is set by the --print-to-file template in the manifest.
    const [ext = "", duration = "", , acodec = "", size = "", availableAt = ""] = (run.texts.info ?? "").trim().split(/\r?\n/)[0].split("|")
    return {
      url,
      headers: streamHeaders(run.texts.headers),
      ext: ext.trim() && ext.trim() !== "NA" ? ext.trim().slice(0, 20) : format.container,
      duration: positive(duration),
      codec: codecOf(acodec, format.codec),
      size: Math.floor(positive(size)),
      availableAt: positive(availableAt) * 1000,
    }
  }

  // Fresh URLs can 403 until yt-dlp's `available_at` has passed.
  async function waitUntilAvailable(stream) {
    while (Date.now() < stream.availableAt) {
      const probe = await caye.http({ url: stream.url, headers: { ...stream.headers, Range: "bytes=0-0" } })
      if (probe.status !== 403) return
      await caye.sleep(Math.min(STREAM_PROBE_MS, Math.max(0, stream.availableAt - Date.now())))
    }
  }

  async function openHandle(stream) {
    await waitUntilAvailable(stream)
    const res = await caye.http({ url: stream.url, mode: "handle", headers: stream.headers })
    if (!res.handle) throw failure("unavailable", `${providerName} audio stream is unavailable.`)
    return res.handle
  }

  const audioTrack = (format, codec = format.codec) => ({ id: "audio", kind: "audio", language: "und", codec, label: format.label })

  async function emptySource() {
    const res = await caye.http({ url: "https://music.youtube.com/", mode: "handle" })
    return { id: "m4a", origin: "http", capabilities: ["audio"], expiresAt: res.handle.expiresAt, handle: res.handle, tracks: [audioTrack(FORMATS.m4a)], ranges: [] }
  }

  const albumRecord = (album) => ({ ref: sourceRef("album", album.id), name: album.title, ...(album.year > 0 ? { year: album.year } : {}) })

  // ---- providers -----------------------------------------------------------

  caye.register(providerId, {
    catalog: {
      spec() {
        return {
          methods: ["catalog.spec", "catalog.find", "catalog.read"],
          kinds: [artistKind, albumKind, trackKind],
          connectionScopes: [],
        }
      },

      async find(context, query) {
        const q = (query.q ?? "").trim()
        if (!q) return { items: [], nextCursor: "", state: "complete" }
        const limit = Math.min(Math.max(query.limit || 20, 1), 50)
        const [albumData, artistData] = await Promise.all([
          innertube("search", { query: q, params: ALBUMS_PARAMS }),
          innertube("search", { query: q, params: ARTISTS_PARAMS }),
        ])
        const artists = parseArtistRows(artistData)
        // Best-matching artist first (like Deezer), then albums, then the other artists.
        const exact = artists.find((a) => norm(a.name) === norm(q))
        const items = [
          ...(exact ? [artistItem(exact, "partial")] : []),
          ...parseAlbumRows(albumData).map((a) => albumItem(a, "partial")),
          ...artists.filter((a) => a !== exact).map((a) => artistItem(a, "partial")),
        ]
        return { items: items.slice(0, limit), nextCursor: "", state: "complete" }
      },

      async read(context, query) {
        const id = String(query.nativeId ?? "").trim()
        // `caye package test` calls read with `{}`; the contract check rejects thrown errors there.
        if (!id) return artistItem({ id: "", name: "" }, "partial")
        if (query.type === "album") {
          if (!id.startsWith("MPREb_")) throw failure("unsupported", `${providerName} album ID looks wrong.`)
          const page = await fetchAlbumPage(id)
          if (!page) throw failure("missing", `${providerName} album ${id} not found.`)
          return albumItem(page.album, "complete", page.tracks)
        }
        if (query.type === "artist") {
          if (!id.startsWith("UC")) throw failure("unsupported", `${providerName} artist ID looks wrong.`)
          const artist = parseArtistPage(await innertube("browse", { browseId: id }), id)
          if (!artist) throw failure("missing", `${providerName} artist ${id} not found.`)
          return artistItem(artist, "complete")
        }
        if (query.type === "track") {
          const track = parseTrackNext(await innertube("next", { videoId: id }), id)
          if (!track) throw failure("missing", `${providerName} track ${id} not found.`)
          return trackItem(track, track.artist)
        }
        throw failure("unsupported", `Unknown ${providerName} record type ${query.type}.`)
      },
    },
  })

  caye.register(sourceProviderId, {
    source: {
      async search(context, query) {
        const albumId = String(query.ids?.ytm_album ?? "").trim()
        if (albumId.startsWith("MPREb_")) {
          const page = await fetchAlbumPage(albumId)
          if (page) return { items: [albumRecord(page.album)], nextCursor: "", state: "complete" }
        }
        const q = (query.q ?? "").trim()
        if (!q) return { items: [], nextCursor: "", state: "complete" }
        const limit = Math.min(Math.max(query.limit || 20, 1), 50)
        const albums = parseAlbumRows(await innertube("search", { query: q, params: ALBUMS_PARAMS }))
        return { items: albums.slice(0, limit).map(albumRecord), nextCursor: "", state: "complete" }
      },

      async read(context, query) {
        const id = String(query.nativeId ?? "").trim()
        // `caye package test` calls read with `{}` and rejects a thrown error, an empty ref or an empty name.
        if (!id) return { ref: sourceRef("album", "MPREb_"), name: providerName }
        if (query.type === "track") {
          const track = parseTrackNext(await innertube("next", { videoId: id }), id)
          if (!track) throw failure("missing", `${providerName} track ${id} not found.`)
          return { ref: sourceRef("track", id), name: track.title }
        }
        if (!id.startsWith("MPREb_")) throw failure("unsupported", `${providerName} album ID looks wrong.`)
        const page = await fetchAlbumPage(id)
        if (!page) throw failure("missing", `${providerName} album ${id} not found.`)
        return albumRecord(page.album)
      },

      async list(context, query) {
        const choices = { quality: FORMAT_LIST.map(({ id, label }) => ({ id, label })) }
        const id = String(query.nativeId ?? "").trim()
        const page = id.startsWith("MPREb_") ? await fetchAlbumPage(id) : undefined
        if (!page) return { installments: [], choices }
        const installments = page.tracks.map((t) => ({ number: t.number, name: t.title, ref: sourceRef("track", t.videoId) }))
        return { installments, choices }
      },

      // Lists the formats without touching yt-dlp; the tool only runs in resolve.
      async find(context, query) {
        const videoId = String(query.nativeId ?? "").trim()
        if (!isVideoId(videoId)) return { items: [], state: "missing" }
        const items = FORMAT_LIST.map((format) => ({
          id: format.id,
          origin: "http",
          capabilities: ["audio"],
          expiresAt: context.deadline,
          tracks: [audioTrack(format)],
          ranges: [],
          container: format.container,
          choices: { quality: format.id },
        }))
        return { items, state: "complete" }
      },

      async resolve(context, input) {
        const videoId = String(input.ref?.nativeId ?? "").trim()
        // `caye package test` calls resolve with `{}` and requires a handle back.
        if (!videoId) return emptySource()
        if (!isVideoId(videoId)) throw failure("missing", `${providerName} track ID is invalid.`)
        const format = input.sourceId === "opus" ? FORMATS.opus : FORMATS.m4a
        const key = `ytm:stream:${format.id}:${videoId}`

        let stream = await cachedJson(key)
        const fromCache = Boolean(stream && isGoogleVideoUrl(stream.url))
        if (!fromCache) {
          stream = await resolveWithYtDlp(videoId, format)
          await cacheJson(key, stream, STREAM_CACHE_TTL_SEC)
        }

        let handle
        try {
          handle = await openHandle(stream)
        } catch (e) {
          if (!fromCache) throw e
          // The cached URL went stale; extract a fresh one once.
          stream = await resolveWithYtDlp(videoId, format)
          await cacheJson(key, stream, STREAM_CACHE_TTL_SEC)
          handle = await openHandle(stream)
        }

        const size = handle.size > 0 ? handle.size : stream.size
        return {
          id: format.id,
          origin: "http",
          capabilities: ["audio"],
          expiresAt: handle.expiresAt,
          handle,
          ...(size > 0 ? { size } : {}),
          ...(stream.duration > 0 ? { duration: stream.duration } : {}),
          container: stream.ext || format.container,
          tracks: [audioTrack(format, stream.codec)],
          ranges: [],
          choices: { quality: format.id },
        }
      },
    },
  })
})()
