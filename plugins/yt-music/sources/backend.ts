import type {
    API,
    Context,
    Handle,
    Item,
    Page,
    ProviderRelation,
    Query,
    ReadQuery,
    Ref,
    Source,
    SourceListResult,
    SourcePage,
    SourceRecord,
    SourceRecords,
    SourceResolveInput,
    Value,
} from "../../../../packages/plugin-sdk/src/index"
import { getCachedJson, setCachedJson } from "../../../../packages/plugin-std/src/cache.ts"

declare const caye: API

const ns = "caye.music"
const catalogProviderId = "kaks.yt-music:catalog"
const sourceProviderId = "kaks.yt-music:source"
const providerName = "YouTube Music"
const artistKind = `${ns}:artist`
const albumKind = `${ns}:album`
const trackKind = `${ns}:track`

const ENDPOINT = "https://music.youtube.com/youtubei/v1"
const CLIENT = {
    clientName: "WEB_REMIX",
    clientVersion: "1.20261213.16.00",
    hl: "en",
    gl: "US",
}
const UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
const ALBUMS_PARAMS = "EgWKAQIYAWoMEA4QChADEAQQCRAF"
const ARTISTS_PARAMS = "EgWKAQIgAWoMEA4QChADEAQQCRAF"
const ALBUM_CACHE_TTL_SEC = 900
const STREAM_CACHE_TTL_SEC = 1200
const STREAM_PROBE_MS = 500

type FormatKey = "m4a" | "opus"

type FormatSpec = {
    id: FormatKey
    selector: string
    label: string
    codec: string
    container: string
}

const FORMATS: Record<FormatKey, FormatSpec> = {
    m4a: {
        id: "m4a",
        selector: "bestaudio[ext=m4a]/bestaudio",
        label: "AAC (M4A)",
        codec: "aac",
        container: "m4a",
    },
    opus: {
        id: "opus",
        selector: "bestaudio[acodec*=opus]/bestaudio",
        label: "Opus (WebM)",
        codec: "opus",
        container: "webm",
    },
}

const FORMAT_LIST: FormatSpec[] = [FORMATS.m4a, FORMATS.opus]

type ParsedTrack = {
    videoId: string
    title: string
    number: number
    duration: number
    artist: string
}

type ParsedAlbum = {
    id: string
    title: string
    artist: string
    artistId?: string
    releaseType?: string
    year: number
    image?: string
}

type ParsedAlbumPage = {
    album: ParsedAlbum
    tracks: ParsedTrack[]
}

type ParsedArtist = {
    id: string
    name: string
    image?: string
    summary?: string
}

type ResolvedToolStream = {
    url: string
    headers: Record<string, string>
    ext: string
    duration: number
    acodec: string
    size: number
    availableAt: number
}

type AnyRecord = Record<string, any>

function failure(code: string, message: string): Error & { code: string } {
    return Object.assign(new Error(message), { code })
}

function textVal(value: string): Value {
    return { kind: "text", text: value }
}

function numberVal(value: number): Value {
    return { kind: "number", number: value }
}

function catalogRef(type: string, nativeId: string): Ref {
    return { providerId: catalogProviderId, type, nativeId }
}

function sourceRef(type: string, nativeId: string): Ref {
    return { providerId: sourceProviderId, type, nativeId }
}

function runsText(node: AnyRecord | undefined): string {
    const runs = Array.isArray(node?.runs) ? node.runs : []
    return runs.map((r: AnyRecord) => String(r?.text ?? "")).join("")
}

function col(row: AnyRecord, index: number): string {
    return runsText(row?.flexColumns?.[index]?.musicResponsiveListItemFlexColumnRenderer?.text)
}

function norm(s: string): string {
    return s.toLowerCase().replace(/\s+/g, " ").trim()
}

function isValidVideoId(id: string): boolean {
    return /^[A-Za-z0-9_-]{11}$/.test(id)
}

async function innertube(path: string, body: Record<string, unknown>): Promise<AnyRecord> {
    let res
    try {
        res = await caye.http({
            url: `${ENDPOINT}/${path}?prettyPrint=false`,
            method: "POST",
            mode: "text",
            headers: {
                "Content-Type": "application/json",
                Origin: "https://music.youtube.com",
                "User-Agent": UA,
            },
            body: JSON.stringify({ context: { client: CLIENT }, ...body }),
        })
    } catch {
        throw failure("unavailable", `${providerName} is unavailable.`)
    }
    if (res.status === 429) {
        throw failure("rate-limited", `${providerName} is limiting requests.`)
    }
    if (res.status >= 400) {
        throw failure("unavailable", `${providerName} returned HTTP ${res.status}.`)
    }
    try {
        return JSON.parse(res.body ?? "") as AnyRecord
    } catch {
        throw failure("unavailable", `${providerName} returned invalid JSON.`)
    }
}

function collect(node: unknown, key: string, out: AnyRecord[] = []): AnyRecord[] {
    if (!node || typeof node !== "object") return out
    if (Array.isArray(node)) {
        for (const item of node) collect(item, key, out)
        return out
    }
    const obj = node as AnyRecord
    if (obj[key]) out.push(obj[key] as AnyRecord)
    for (const k of Object.keys(obj)) {
        if (k !== key) collect(obj[k], key, out)
    }
    return out
}

function rowsFor(data: AnyRecord, prefix: string): Array<{ id: string; row: AnyRecord }> {
    const out: Array<{ id: string; row: AnyRecord }> = []
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
        const id = row?.navigationEndpoint?.browseEndpoint?.browseId
        if (typeof id === "string" && id.indexOf(prefix) === 0) {
            out.push({ id, row })
        }
    }
    return out
}

function pickImage(thumbnail: AnyRecord | undefined): string | undefined {
    const list = thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
    if (!Array.isArray(list) || list.length === 0) return undefined
    const url = list[list.length - 1]?.url
    if (typeof url !== "string" || !url) return undefined
    if (/gstatic\.com\/youtube\/media\/ytm\/images\/.*avatar/.test(url)) return undefined
    return url.replace(/=w\d+-h\d+[^?]*$/, "=w600-h600-l90-rj")
}

function seconds(clock: unknown): number {
    const parts = String(clock ?? "")
        .trim()
        .split(":")
        .map(Number)
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) {
        return 0
    }
    return parts.reduce((acc, n) => acc * 60 + n, 0)
}

function yearOf(s: string | undefined): number {
    return Number(/\b(19|20)\d{2}\b/.exec(s ?? "")?.[0] ?? 0)
}

function artistItem(a: ParsedArtist, state: "complete" | "partial"): Item {
    const item: Item = {
        ref: catalogRef("artist", a.id),
        kindId: artistKind,
        name: a.name,
        ids: { ytm_artist: a.id },
        fields: {},
        sections: { details: state, relations: "unsupported" },
        state,
    }
    if (a.image) {
        item.artwork = [{ role: "cover", mediaType: "image/jpeg", url: a.image }]
    }
    if (a.summary) {
        item.summary = a.summary
    }
    return item
}

function trackItem(t: ParsedTrack, albumArtist?: string): Item {
    const fields: Record<string, Value> = {
        [`${ns}:disc`]: numberVal(1),
        "caye:number": numberVal(t.number),
    }
    if (t.duration > 0) fields[`${ns}:runtime`] = numberVal(t.duration)
    const artist = t.artist || albumArtist
    if (artist) fields[`${ns}:artist`] = textVal(artist)
    return {
        ref: catalogRef("track", t.videoId),
        kindId: trackKind,
        name: t.title,
        ids: { ytm_track: t.videoId },
        fields,
        sections: { details: "complete", relations: "unsupported" },
        state: "complete",
    }
}

function albumItem(
    a: ParsedAlbum,
    state: "complete" | "partial",
    tracks?: ParsedTrack[],
): Item {
    const fields: Record<string, Value> = {}
    if (a.artist) fields[`${ns}:albumArtist`] = textVal(a.artist)
    if (a.year > 0) fields[`${ns}:year`] = numberVal(a.year)
    if (a.releaseType) fields[`${ns}:releaseType`] = textVal(a.releaseType)
    const runtime = (tracks ?? []).reduce((sum, t) => sum + t.duration, 0)
    if (runtime > 0) fields[`${ns}:runtime`] = numberVal(runtime)
    const relations: ProviderRelation[] | undefined = a.artistId
        ? [
              {
                  kind: "album_artist",
                  position: 0,
                  target: {
                      ref: catalogRef("artist", a.artistId),
                      kindId: artistKind,
                      name: a.artist,
                  },
              },
          ]
        : undefined
    const item: Item = {
        ref: catalogRef("album", a.id),
        kindId: albumKind,
        name: a.title,
        ids: { ytm_album: a.id },
        fields,
        sections: { details: state, relations: relations ? "complete" : "unavailable" },
        state,
    }
    if (a.image) {
        item.artwork = [{ role: "cover", mediaType: "image/jpeg", url: a.image }]
    }
    if (relations) {
        item.relations = relations
    }
    if (tracks) {
        item.children = tracks.map((t) => trackItem(t, a.artist))
    }
    return item
}

function parseAlbumRows(data: AnyRecord): ParsedAlbum[] {
    return rowsFor(data, "MPREb_")
        .map(({ id, row }) => {
            const meta = col(row, 1)
                .split(" • ")
                .map((s) => s.trim())
            const year = meta.find((m) => /^\d{4}$/.test(m))
            return {
                id,
                title: col(row, 0),
                releaseType: meta[0],
                artist: meta.find((m, i) => i > 0 && m !== year) ?? "",
                year: yearOf(year),
                image: pickImage(row.thumbnail as AnyRecord | undefined),
            }
        })
        .filter((a) => Boolean(a.title))
}

function parseArtistRows(data: AnyRecord): ParsedArtist[] {
    return rowsFor(data, "UC")
        .map(({ id, row }) => ({
            id,
            name: col(row, 0),
            image: pickImage(row.thumbnail as AnyRecord | undefined),
        }))
        .filter((a) => Boolean(a.name))
}

function parseAlbumPage(data: AnyRecord, id: string): ParsedAlbumPage | undefined {
    const header =
        collect(data, "musicResponsiveHeaderRenderer")[0] ??
        collect(data, "musicDetailHeaderRenderer")[0]
    const title = runsText(header?.title as AnyRecord | undefined)
    if (!title) return undefined
    const subtitle = runsText(header.subtitle as AnyRecord | undefined)
    const artistId = header.straplineTextOne?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId
    const album: ParsedAlbum = {
        id,
        title,
        artist: runsText(header.straplineTextOne as AnyRecord | undefined).trim(),
        artistId: typeof artistId === "string" && artistId.indexOf("UC") === 0 ? artistId : undefined,
        releaseType: subtitle.split(" • ")[0].trim(),
        year: yearOf(subtitle),
        image: pickImage(header.thumbnail as AnyRecord | undefined),
    }
    const tracks: ParsedTrack[] = []
    const seen = new Set<string>()
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
        const videoId = row.playlistItemData?.videoId
        const trackTitle = col(row, 0)
        if (typeof videoId !== "string" || !videoId || !trackTitle || seen.has(videoId)) {
            continue
        }
        seen.add(videoId)
        const n = Number(runsText(row.index as AnyRecord | undefined))
        const by = col(row, 1).trim()
        tracks.push({
            videoId,
            title: trackTitle,
            number: n > 0 ? n : tracks.length + 1,
            duration: seconds(
                runsText(
                    row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text as
                        | AnyRecord
                        | undefined,
                ),
            ),
            artist: /^\d/.test(by) ? "" : by,
        })
    }
    return { album, tracks }
}

function parseArtistPage(data: AnyRecord, id: string): ParsedArtist | undefined {
    const header =
        collect(data, "musicImmersiveHeaderRenderer")[0] ??
        collect(data, "musicVisualHeaderRenderer")[0]
    const name = runsText(header?.title as AnyRecord | undefined)
    if (!name) return undefined
    return {
        id,
        name,
        image: pickImage(header.thumbnail as AnyRecord | undefined),
        summary: runsText(header.description as AnyRecord | undefined).trim(),
    }
}

function parseTrackNext(data: AnyRecord, videoId: string): ParsedTrack | undefined {
    const panel = collect(data, "playlistPanelVideoRenderer")[0]
    const title = runsText(panel?.title as AnyRecord | undefined)
    if (!title) return undefined
    const artist = runsText(panel.longBylineText as AnyRecord | undefined)
        .split(" • ")[0]
        .trim()
    return {
        videoId,
        title,
        artist,
        number: 1,
        duration: seconds(runsText(panel.lengthText as AnyRecord | undefined)),
    }
}

async function fetchAlbumPage(id: string): Promise<ParsedAlbumPage | undefined> {
    const cacheKey = `ytm:album:${id}`
    const cached = await getCachedJson<ParsedAlbumPage>(caye, cacheKey)
    if (cached?.album?.id === id) return cached
    const page = parseAlbumPage(await innertube("browse", { browseId: id }), id)
    if (page) {
        await setCachedJson(caye, cacheKey, page, ALBUM_CACHE_TTL_SEC)
    }
    return page
}

function albumSourceRecord(album: ParsedAlbum): SourceRecord {
    return {
        ref: sourceRef("album", album.id),
        name: album.title,
        ...(album.year > 0 ? { year: album.year } : {}),
    }
}

function isAllowedGoogleVideoUrl(rawUrl: string): boolean {
    const match = /^https:\/\/([^/:?#]+)(?::\d+)?(?:\/|\?|#|$)/i.exec(rawUrl)
    if (!match) return false
    const host = match[1].toLowerCase()
    return host.length > ".googlevideo.com".length && host.slice(-".googlevideo.com".length) === ".googlevideo.com"
}

function parsePositiveNumber(raw: string | undefined): number {
    if (!raw || raw === "NA" || raw === "None") return 0
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function normalizeCodec(raw: string | undefined, fallback: string): string {
    const clean = (raw ?? "").trim().toLowerCase()
    if (!clean || clean === "none" || clean === "na") return fallback
    if (clean.indexOf("mp4a") === 0) return "aac"
    if (clean.indexOf("opus") === 0) return "opus"
    return clean.slice(0, 50)
}

function sanitizeHeaders(raw: string | undefined): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || !raw.trim()) return out
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return out
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out
    const entries = Object.entries(parsed as Record<string, unknown>)
    for (const [name, value] of entries) {
        if (Object.keys(out).length >= 32) break
        const lower = name.trim().toLowerCase()
        if (!lower || lower.length > 100) continue
        if (
            lower === "host" ||
            lower === "range" ||
            lower === "if-range" ||
            lower.indexOf("proxy-") === 0
        ) {
            continue
        }
        const text = typeof value === "string" ? value.trim() : ""
        if (!text || text.length > 4096) continue
        out[name] = text
    }
    return out
}

function sourceSkeleton(spec: FormatSpec, expiresAt: string): Source {
    return {
        id: spec.id,
        origin: "http",
        capabilities: ["audio"],
        expiresAt,
        tracks: [
            {
                id: "audio",
                kind: "audio",
                language: "und",
                codec: spec.codec,
                label: spec.label,
            },
        ],
        ranges: [],
        container: spec.container,
        choices: { quality: spec.id },
    }
}

async function resolveWithYtDlp(videoId: string, spec: FormatSpec): Promise<ResolvedToolStream> {
    let run
    try {
        run = await caye.tool.run({
            name: "yt-dlp",
            values: {
                format: spec.selector,
                url: `https://music.youtube.com/watch?v=${videoId}`,
            },
            outputs: {
                url: "url.txt",
                info: "info.txt",
                headers: "headers.json",
            },
        })
    } catch {
        throw failure("unavailable", "yt-dlp could not be started. Approve the yt-dlp tool in settings.")
    }
    if (run.exitCode !== 0) {
        throw failure("unavailable", `${providerName} stream extraction failed (exit ${run.exitCode}).`)
    }
    const url = (run.texts.url ?? "").trim().split(/\r?\n/)[0]?.trim() ?? ""
    if (!isAllowedGoogleVideoUrl(url)) {
        throw failure("unavailable", `${providerName} returned an unsupported stream URL.`)
    }
    const infoLine = (run.texts.info ?? "").trim().split(/\r?\n/)[0] ?? ""
    const [extRaw = "", durRaw = "", _abrRaw = "", acodecRaw = "", sizeRaw = "", availableRaw = ""] = infoLine.split("|")
    const ext = extRaw.trim() && extRaw.trim() !== "NA" ? extRaw.trim().slice(0, 20) : spec.container
    const duration = parsePositiveNumber(durRaw.trim())
    const size = Math.floor(parsePositiveNumber(sizeRaw.trim()))
    const acodec = normalizeCodec(acodecRaw, spec.codec)
    const headers = sanitizeHeaders(run.texts.headers)
    const availableAt = parsePositiveNumber(availableRaw.trim()) * 1000
    return { url, headers, ext, duration, acodec, size, availableAt }
}

async function waitUntilAvailable(stream: ResolvedToolStream): Promise<void> {
    while (Date.now() < stream.availableAt) {
        const probe = await caye.http({ url: stream.url, headers: { ...stream.headers, Range: "bytes=0-0" } })
        if (probe.status !== 403) return
        await caye.sleep(Math.min(STREAM_PROBE_MS, Math.max(0, stream.availableAt - Date.now())))
    }
}

async function openHandle(stream: ResolvedToolStream): Promise<Handle> {
    await waitUntilAvailable(stream)
    const response = await caye.http({
        url: stream.url,
        mode: "handle",
        headers: stream.headers,
    })
    if (!response.handle) {
        throw failure("unavailable", `${providerName} audio stream is unavailable.`)
    }
    return response.handle
}

caye.register(catalogProviderId, {
    catalog: {
        spec() {
            return {
                methods: ["catalog.spec", "catalog.find", "catalog.read"],
                kinds: [artistKind, albumKind, trackKind],
                connectionScopes: [],
            }
        },

        async find(_context: Context, query: Query): Promise<Page> {
            const q = (query.q ?? "").trim()
            if (!q) return { items: [], nextCursor: "", state: "complete" }
            const limit = Math.min(Math.max(query.limit || 20, 1), 50)
            const [albumData, artistData] = await Promise.all([
                innertube("search", { query: q, params: ALBUMS_PARAMS }),
                innertube("search", { query: q, params: ARTISTS_PARAMS }),
            ])
            const artists = parseArtistRows(artistData)
            const exact = artists.find((a) => norm(a.name) === norm(q))
            const items = [
                ...(exact ? [artistItem(exact, "partial")] : []),
                ...parseAlbumRows(albumData).map((a) => albumItem(a, "partial")),
                ...artists.filter((a) => a !== exact).map((a) => artistItem(a, "partial")),
            ]
            return { items: items.slice(0, limit), nextCursor: "", state: "complete" }
        },

        async read(_context: Context, query: ReadQuery): Promise<Item> {
            const id = String(query.nativeId ?? "").trim()
            if (!id) return artistItem({ id: "", name: "" }, "partial")
            if (query.type === "album") {
                if (id.indexOf("MPREb_") !== 0) {
                    throw failure("unsupported", `${providerName} album ID looks wrong.`)
                }
                const page = await fetchAlbumPage(id)
                if (!page) throw failure("missing", `${providerName} album ${id} not found.`)
                return albumItem(page.album, "complete", page.tracks)
            }
            if (query.type === "artist") {
                if (id.indexOf("UC") !== 0) {
                    throw failure("unsupported", `${providerName} artist ID looks wrong.`)
                }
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
        async search(_context: Context, query: Query): Promise<SourceRecords> {
            const ytmAlbumId = String(query.ids?.ytm_album ?? "").trim()
            if (ytmAlbumId.indexOf("MPREb_") === 0) {
                const page = await fetchAlbumPage(ytmAlbumId)
                if (page) {
                    return {
                        items: [albumSourceRecord(page.album)],
                        nextCursor: "",
                        state: "complete",
                    }
                }
            }
            const q = (query.q ?? "").trim()
            if (!q) return { items: [], nextCursor: "", state: "complete" }
            const limit = Math.min(Math.max(query.limit || 20, 1), 50)
            const albumData = await innertube("search", { query: q, params: ALBUMS_PARAMS })
            const albums = parseAlbumRows(albumData)
            return {
                items: albums.slice(0, limit).map(albumSourceRecord),
                nextCursor: "",
                state: "complete",
            }
        },

        async read(_context: Context, ref: Ref): Promise<SourceRecord> {
            const id = String(ref.nativeId ?? "").trim()
            if (!id) {
                return {
                    ref: sourceRef(ref.type || "album", ""),
                    name: "",
                }
            }
            if (ref.type === "track") {
                const track = parseTrackNext(await innertube("next", { videoId: id }), id)
                if (!track) throw failure("missing", `${providerName} track ${id} not found.`)
                return {
                    ref: sourceRef("track", track.videoId),
                    name: track.title,
                }
            }
            if (id.indexOf("MPREb_") !== 0) {
                throw failure("unsupported", `${providerName} album ID looks wrong.`)
            }
            const page = await fetchAlbumPage(id)
            if (!page) throw failure("missing", `${providerName} album ${id} not found.`)
            return albumSourceRecord(page.album)
        },

        async list(_context: Context, ref: Ref): Promise<SourceListResult> {
            const choices = {
                quality: FORMAT_LIST.map((spec) => ({ id: spec.id, label: spec.label })),
            }
            const id = String(ref.nativeId ?? "").trim()
            if (!id) {
                return { installments: [], choices }
            }
            if (id.indexOf("MPREb_") !== 0) {
                return { installments: [], choices }
            }
            const page = await fetchAlbumPage(id)
            if (!page) {
                return { installments: [], choices }
            }
            return {
                installments: page.tracks.map((track) => ({
                    number: track.number,
                    name: track.title,
                    ref: sourceRef("track", track.videoId),
                })),
                choices,
            }
        },

        async find(context: Context, ref: Ref): Promise<SourcePage> {
            const videoId = String(ref.nativeId ?? "").trim()
            if (!isValidVideoId(videoId)) {
                return { items: [], state: "missing" }
            }
            return {
                items: FORMAT_LIST.map((spec) => sourceSkeleton(spec, context.deadline)),
                state: "complete",
            }
        },

        async resolve(_context: Context, input: SourceResolveInput): Promise<Source> {
            const videoId = String(input.ref?.nativeId ?? "").trim()
            if (!isValidVideoId(videoId)) {
                throw failure("missing", `${providerName} track ID is invalid.`)
            }
            const formatKey: FormatKey = input.sourceId === "opus" ? "opus" : "m4a"
            const spec = FORMATS[formatKey]
            const cacheKey = `ytm:stream:${formatKey}:${videoId}`

            let resolved = await getCachedJson<ResolvedToolStream>(caye, cacheKey)
            let usedCache = Boolean(resolved && isAllowedGoogleVideoUrl(resolved.url))
            if (!usedCache || !resolved) {
                resolved = await resolveWithYtDlp(videoId, spec)
                await setCachedJson(caye, cacheKey, resolved, STREAM_CACHE_TTL_SEC)
                usedCache = false
            }

            let handle: Handle
            try {
                handle = await openHandle(resolved)
            } catch (err) {
                if (!usedCache) throw err
                resolved = await resolveWithYtDlp(videoId, spec)
                await setCachedJson(caye, cacheKey, resolved, STREAM_CACHE_TTL_SEC)
                handle = await openHandle(resolved)
            }

            const totalSize = handle.size > 0 ? handle.size : resolved.size
            return {
                id: formatKey,
                origin: "http",
                capabilities: ["audio"],
                expiresAt: handle.expiresAt,
                handle,
                ...(totalSize > 0 ? { size: totalSize } : {}),
                ...(resolved.duration > 0 ? { duration: resolved.duration } : {}),
                container: resolved.ext || spec.container,
                tracks: [
                    {
                        id: "audio",
                        kind: "audio",
                        language: "und",
                        codec: resolved.acodec || spec.codec,
                        label: spec.label,
                    },
                ],
                ranges: [],
                choices: { quality: formatKey },
            }
        },
    },
})
