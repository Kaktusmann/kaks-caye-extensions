(() => {
  var __defProp = Object.defineProperty;
  var __defProps = Object.defineProperties;
  var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
  var __getOwnPropSymbols = Object.getOwnPropertySymbols;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __propIsEnum = Object.prototype.propertyIsEnumerable;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __spreadValues = (a, b) => {
    for (var prop in b || (b = {}))
      if (__hasOwnProp.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    if (__getOwnPropSymbols)
      for (var prop of __getOwnPropSymbols(b)) {
        if (__propIsEnum.call(b, prop))
          __defNormalProp(a, prop, b[prop]);
      }
    return a;
  };
  var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
  var __async = (__this, __arguments, generator) => {
    return new Promise((resolve, reject) => {
      var fulfilled = (value) => {
        try {
          step(generator.next(value));
        } catch (e) {
          reject(e);
        }
      };
      var rejected = (value) => {
        try {
          step(generator.throw(value));
        } catch (e) {
          reject(e);
        }
      };
      var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
      step((generator = generator.apply(__this, __arguments)).next());
    });
  };

  // ../../../packages/plugin-std/src/cache.ts
  function getCachedJson(api, key) {
    return __async(this, null, function* () {
      try {
        const value = yield api.cache.get({ key });
        if ((value == null ? void 0 : value.kind) === "text") return JSON.parse(value.text);
      } catch (e) {
      }
      return void 0;
    });
  }
  function setCachedJson(api, key, value, ttlSeconds) {
    return __async(this, null, function* () {
      try {
        yield api.cache.set({
          key,
          value: { kind: "text", text: JSON.stringify(value) },
          ttlSeconds
        });
      } catch (e) {
      }
    });
  }

  // src/backend.ts
  var ns = "caye.music";
  var catalogProviderId = "kaks.yt-music:catalog";
  var sourceProviderId = "kaks.yt-music:source";
  var providerName = "YouTube Music";
  var artistKind = `${ns}:artist`;
  var albumKind = `${ns}:album`;
  var trackKind = `${ns}:track`;
  var ENDPOINT = "https://music.youtube.com/youtubei/v1";
  var CLIENT = {
    clientName: "WEB_REMIX",
    clientVersion: "1.20261213.16.00",
    hl: "en",
    gl: "US"
  };
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
  var ALBUMS_PARAMS = "EgWKAQIYAWoMEA4QChADEAQQCRAF";
  var ARTISTS_PARAMS = "EgWKAQIgAWoMEA4QChADEAQQCRAF";
  var ALBUM_CACHE_TTL_SEC = 900;
  var STREAM_CACHE_TTL_SEC = 1200;
  var STREAM_PROBE_MS = 500;
  var FORMATS = {
    m4a: {
      id: "m4a",
      selector: "bestaudio[ext=m4a]/bestaudio",
      label: "AAC (M4A)",
      codec: "aac",
      container: "m4a"
    },
    opus: {
      id: "opus",
      selector: "bestaudio[acodec*=opus]/bestaudio",
      label: "Opus (WebM)",
      codec: "opus",
      container: "webm"
    }
  };
  var FORMAT_LIST = [FORMATS.m4a, FORMATS.opus];
  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }
  function textVal(value) {
    return { kind: "text", text: value };
  }
  function numberVal(value) {
    return { kind: "number", number: value };
  }
  function catalogRef(type, nativeId) {
    return { providerId: catalogProviderId, type, nativeId };
  }
  function sourceRef(type, nativeId) {
    return { providerId: sourceProviderId, type, nativeId };
  }
  function runsText(node) {
    const runs = Array.isArray(node == null ? void 0 : node.runs) ? node.runs : [];
    return runs.map((r) => {
      var _a;
      return String((_a = r == null ? void 0 : r.text) != null ? _a : "");
    }).join("");
  }
  function col(row, index) {
    var _a, _b, _c;
    return runsText((_c = (_b = (_a = row == null ? void 0 : row.flexColumns) == null ? void 0 : _a[index]) == null ? void 0 : _b.musicResponsiveListItemFlexColumnRenderer) == null ? void 0 : _c.text);
  }
  function norm(s) {
    return s.toLowerCase().replace(/\s+/g, " ").trim();
  }
  function isValidVideoId(id) {
    return /^[A-Za-z0-9_-]{11}$/.test(id);
  }
  function innertube(path, body) {
    return __async(this, null, function* () {
      var _a;
      let res;
      try {
        res = yield caye.http({
          url: `${ENDPOINT}/${path}?prettyPrint=false`,
          method: "POST",
          mode: "text",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://music.youtube.com",
            "User-Agent": UA
          },
          body: JSON.stringify(__spreadValues({ context: { client: CLIENT } }, body))
        });
      } catch (e) {
        throw failure("unavailable", `${providerName} is unavailable.`);
      }
      if (res.status === 429) {
        throw failure("rate-limited", `${providerName} is limiting requests.`);
      }
      if (res.status >= 400) {
        throw failure("unavailable", `${providerName} returned HTTP ${res.status}.`);
      }
      try {
        return JSON.parse((_a = res.body) != null ? _a : "");
      } catch (e) {
        throw failure("unavailable", `${providerName} returned invalid JSON.`);
      }
    });
  }
  function collect(node, key, out = []) {
    if (!node || typeof node !== "object") return out;
    if (Array.isArray(node)) {
      for (const item of node) collect(item, key, out);
      return out;
    }
    const obj = node;
    if (obj[key]) out.push(obj[key]);
    for (const k of Object.keys(obj)) {
      if (k !== key) collect(obj[k], key, out);
    }
    return out;
  }
  function rowsFor(data, prefix) {
    var _a, _b;
    const out = [];
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
      const id = (_b = (_a = row == null ? void 0 : row.navigationEndpoint) == null ? void 0 : _a.browseEndpoint) == null ? void 0 : _b.browseId;
      if (typeof id === "string" && id.indexOf(prefix) === 0) {
        out.push({ id, row });
      }
    }
    return out;
  }
  function pickImage(thumbnail) {
    var _a, _b, _c;
    const list = (_b = (_a = thumbnail == null ? void 0 : thumbnail.musicThumbnailRenderer) == null ? void 0 : _a.thumbnail) == null ? void 0 : _b.thumbnails;
    if (!Array.isArray(list) || list.length === 0) return void 0;
    const url = (_c = list[list.length - 1]) == null ? void 0 : _c.url;
    if (typeof url !== "string" || !url) return void 0;
    if (/gstatic\.com\/youtube\/media\/ytm\/images\/.*avatar/.test(url)) return void 0;
    return url.replace(/=w\d+-h\d+[^?]*$/, "=w600-h600-l90-rj");
  }
  function seconds(clock) {
    const parts = String(clock != null ? clock : "").trim().split(":").map(Number);
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) {
      return 0;
    }
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }
  function yearOf(s) {
    var _a, _b;
    return Number((_b = (_a = /\b(19|20)\d{2}\b/.exec(s != null ? s : "")) == null ? void 0 : _a[0]) != null ? _b : 0);
  }
  function artistItem(a, state) {
    const item = {
      ref: catalogRef("artist", a.id),
      kindId: artistKind,
      name: a.name,
      ids: { ytm_artist: a.id },
      fields: {},
      sections: { details: state, relations: "unsupported" },
      state
    };
    if (a.image) {
      item.artwork = [{ role: "cover", mediaType: "image/jpeg", url: a.image }];
    }
    if (a.summary) {
      item.summary = a.summary;
    }
    return item;
  }
  function trackItem(t, albumArtist) {
    const fields = {
      [`${ns}:disc`]: numberVal(1),
      "caye:number": numberVal(t.number)
    };
    if (t.duration > 0) fields[`${ns}:runtime`] = numberVal(t.duration);
    const artist = t.artist || albumArtist;
    if (artist) fields[`${ns}:artist`] = textVal(artist);
    return {
      ref: catalogRef("track", t.videoId),
      kindId: trackKind,
      name: t.title,
      ids: { ytm_track: t.videoId },
      fields,
      sections: { details: "complete", relations: "unsupported" },
      state: "complete"
    };
  }
  function albumItem(a, state, tracks) {
    const fields = {};
    if (a.artist) fields[`${ns}:albumArtist`] = textVal(a.artist);
    if (a.year > 0) fields[`${ns}:year`] = numberVal(a.year);
    if (a.releaseType) fields[`${ns}:releaseType`] = textVal(a.releaseType);
    const runtime = (tracks != null ? tracks : []).reduce((sum, t) => sum + t.duration, 0);
    if (runtime > 0) fields[`${ns}:runtime`] = numberVal(runtime);
    const relations = a.artistId ? [
      {
        kind: "album_artist",
        position: 0,
        target: {
          ref: catalogRef("artist", a.artistId),
          kindId: artistKind,
          name: a.artist
        }
      }
    ] : void 0;
    const item = {
      ref: catalogRef("album", a.id),
      kindId: albumKind,
      name: a.title,
      ids: { ytm_album: a.id },
      fields,
      sections: { details: state, relations: relations ? "complete" : "unavailable" },
      state
    };
    if (a.image) {
      item.artwork = [{ role: "cover", mediaType: "image/jpeg", url: a.image }];
    }
    if (relations) {
      item.relations = relations;
    }
    if (tracks) {
      item.children = tracks.map((t) => trackItem(t, a.artist));
    }
    return item;
  }
  function parseAlbumRows(data) {
    return rowsFor(data, "MPREb_").map(({ id, row }) => {
      var _a;
      const meta = col(row, 1).split(" \u2022 ").map((s) => s.trim());
      const year = meta.find((m) => /^\d{4}$/.test(m));
      return {
        id,
        title: col(row, 0),
        releaseType: meta[0],
        artist: (_a = meta.find((m, i) => i > 0 && m !== year)) != null ? _a : "",
        year: yearOf(year),
        image: pickImage(row.thumbnail)
      };
    }).filter((a) => Boolean(a.title));
  }
  function parseArtistRows(data) {
    return rowsFor(data, "UC").map(({ id, row }) => ({
      id,
      name: col(row, 0),
      image: pickImage(row.thumbnail)
    })).filter((a) => Boolean(a.name));
  }
  function parseAlbumPage(data, id) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j;
    const header = (_a = collect(data, "musicResponsiveHeaderRenderer")[0]) != null ? _a : collect(data, "musicDetailHeaderRenderer")[0];
    const title = runsText(header == null ? void 0 : header.title);
    if (!title) return void 0;
    const subtitle = runsText(header.subtitle);
    const artistId = (_f = (_e = (_d = (_c = (_b = header.straplineTextOne) == null ? void 0 : _b.runs) == null ? void 0 : _c[0]) == null ? void 0 : _d.navigationEndpoint) == null ? void 0 : _e.browseEndpoint) == null ? void 0 : _f.browseId;
    const album = {
      id,
      title,
      artist: runsText(header.straplineTextOne).trim(),
      artistId: typeof artistId === "string" && artistId.indexOf("UC") === 0 ? artistId : void 0,
      releaseType: subtitle.split(" \u2022 ")[0].trim(),
      year: yearOf(subtitle),
      image: pickImage(header.thumbnail)
    };
    const tracks = [];
    const seen = /* @__PURE__ */ new Set();
    for (const row of collect(data, "musicResponsiveListItemRenderer")) {
      const videoId = (_g = row.playlistItemData) == null ? void 0 : _g.videoId;
      const trackTitle = col(row, 0);
      if (typeof videoId !== "string" || !videoId || !trackTitle || seen.has(videoId)) {
        continue;
      }
      seen.add(videoId);
      const n = Number(runsText(row.index));
      const by = col(row, 1).trim();
      tracks.push({
        videoId,
        title: trackTitle,
        number: n > 0 ? n : tracks.length + 1,
        duration: seconds(
          runsText(
            (_j = (_i = (_h = row.fixedColumns) == null ? void 0 : _h[0]) == null ? void 0 : _i.musicResponsiveListItemFixedColumnRenderer) == null ? void 0 : _j.text
          )
        ),
        artist: /^\d/.test(by) ? "" : by
      });
    }
    return { album, tracks };
  }
  function parseArtistPage(data, id) {
    var _a;
    const header = (_a = collect(data, "musicImmersiveHeaderRenderer")[0]) != null ? _a : collect(data, "musicVisualHeaderRenderer")[0];
    const name = runsText(header == null ? void 0 : header.title);
    if (!name) return void 0;
    return {
      id,
      name,
      image: pickImage(header.thumbnail),
      summary: runsText(header.description).trim()
    };
  }
  function parseTrackNext(data, videoId) {
    const panel = collect(data, "playlistPanelVideoRenderer")[0];
    const title = runsText(panel == null ? void 0 : panel.title);
    if (!title) return void 0;
    const artist = runsText(panel.longBylineText).split(" \u2022 ")[0].trim();
    return {
      videoId,
      title,
      artist,
      number: 1,
      duration: seconds(runsText(panel.lengthText))
    };
  }
  function fetchAlbumPage(id) {
    return __async(this, null, function* () {
      var _a;
      const cacheKey = `ytm:album:${id}`;
      const cached = yield getCachedJson(caye, cacheKey);
      if (((_a = cached == null ? void 0 : cached.album) == null ? void 0 : _a.id) === id) return cached;
      const page = parseAlbumPage(yield innertube("browse", { browseId: id }), id);
      if (page) {
        yield setCachedJson(caye, cacheKey, page, ALBUM_CACHE_TTL_SEC);
      }
      return page;
    });
  }
  function albumSourceRecord(album) {
    return __spreadValues({
      ref: sourceRef("album", album.id),
      name: album.title
    }, album.year > 0 ? { year: album.year } : {});
  }
  function isAllowedGoogleVideoUrl(rawUrl) {
    const match = /^https:\/\/([^/:?#]+)(?::\d+)?(?:\/|\?|#|$)/i.exec(rawUrl);
    if (!match) return false;
    const host = match[1].toLowerCase();
    return host.length > ".googlevideo.com".length && host.slice(-".googlevideo.com".length) === ".googlevideo.com";
  }
  function parsePositiveNumber(raw) {
    if (!raw || raw === "NA" || raw === "None") return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  function normalizeCodec(raw, fallback) {
    const clean = (raw != null ? raw : "").trim().toLowerCase();
    if (!clean || clean === "none" || clean === "na") return fallback;
    if (clean.indexOf("mp4a") === 0) return "aac";
    if (clean.indexOf("opus") === 0) return "opus";
    return clean.slice(0, 50);
  }
  function sanitizeHeaders(raw) {
    const out = {};
    if (!raw || !raw.trim()) return out;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return out;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    const entries = Object.entries(parsed);
    for (const [name, value] of entries) {
      if (Object.keys(out).length >= 32) break;
      const lower = name.trim().toLowerCase();
      if (!lower || lower.length > 100) continue;
      if (lower === "host" || lower === "range" || lower === "if-range" || lower.indexOf("proxy-") === 0) {
        continue;
      }
      const text = typeof value === "string" ? value.trim() : "";
      if (!text || text.length > 4096) continue;
      out[name] = text;
    }
    return out;
  }
  function sourceSkeleton(spec, expiresAt) {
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
          label: spec.label
        }
      ],
      ranges: [],
      container: spec.container,
      choices: { quality: spec.id }
    };
  }
  function resolveWithYtDlp(videoId, spec) {
    return __async(this, null, function* () {
      var _a, _b, _c, _d, _e;
      let run;
      try {
        run = yield caye.tool.run({
          name: "yt-dlp",
          values: {
            format: spec.selector,
            url: `https://music.youtube.com/watch?v=${videoId}`
          },
          outputs: {
            url: "url.txt",
            info: "info.txt",
            headers: "headers.json"
          }
        });
      } catch (e) {
        throw failure("unavailable", "yt-dlp could not be started. Approve the yt-dlp tool in settings.");
      }
      if (run.exitCode !== 0) {
        throw failure("unavailable", `${providerName} stream extraction failed (exit ${run.exitCode}).`);
      }
      const url = (_c = (_b = ((_a = run.texts.url) != null ? _a : "").trim().split(/\r?\n/)[0]) == null ? void 0 : _b.trim()) != null ? _c : "";
      if (!isAllowedGoogleVideoUrl(url)) {
        throw failure("unavailable", `${providerName} returned an unsupported stream URL.`);
      }
      const infoLine = (_e = ((_d = run.texts.info) != null ? _d : "").trim().split(/\r?\n/)[0]) != null ? _e : "";
      const [extRaw = "", durRaw = "", _abrRaw = "", acodecRaw = "", sizeRaw = "", availableRaw = ""] = infoLine.split("|");
      const ext = extRaw.trim() && extRaw.trim() !== "NA" ? extRaw.trim().slice(0, 20) : spec.container;
      const duration = parsePositiveNumber(durRaw.trim());
      const size = Math.floor(parsePositiveNumber(sizeRaw.trim()));
      const acodec = normalizeCodec(acodecRaw, spec.codec);
      const headers = sanitizeHeaders(run.texts.headers);
      const availableAt = parsePositiveNumber(availableRaw.trim()) * 1e3;
      return { url, headers, ext, duration, acodec, size, availableAt };
    });
  }
  function waitUntilAvailable(stream) {
    return __async(this, null, function* () {
      while (Date.now() < stream.availableAt) {
        const probe = yield caye.http({ url: stream.url, headers: __spreadProps(__spreadValues({}, stream.headers), { Range: "bytes=0-0" }) });
        if (probe.status !== 403) return;
        yield caye.sleep(Math.min(STREAM_PROBE_MS, Math.max(0, stream.availableAt - Date.now())));
      }
    });
  }
  function openHandle(stream) {
    return __async(this, null, function* () {
      yield waitUntilAvailable(stream);
      const response = yield caye.http({
        url: stream.url,
        mode: "handle",
        headers: stream.headers
      });
      if (!response.handle) {
        throw failure("unavailable", `${providerName} audio stream is unavailable.`);
      }
      return response.handle;
    });
  }
  caye.register(catalogProviderId, {
    catalog: {
      spec() {
        return {
          methods: ["catalog.spec", "catalog.find", "catalog.read"],
          kinds: [artistKind, albumKind, trackKind],
          connectionScopes: []
        };
      },
      find(_context, query) {
        return __async(this, null, function* () {
          var _a;
          const q = ((_a = query.q) != null ? _a : "").trim();
          if (!q) return { items: [], nextCursor: "", state: "complete" };
          const limit = Math.min(Math.max(query.limit || 20, 1), 50);
          const [albumData, artistData] = yield Promise.all([
            innertube("search", { query: q, params: ALBUMS_PARAMS }),
            innertube("search", { query: q, params: ARTISTS_PARAMS })
          ]);
          const artists = parseArtistRows(artistData);
          const exact = artists.find((a) => norm(a.name) === norm(q));
          const items = [
            ...exact ? [artistItem(exact, "partial")] : [],
            ...parseAlbumRows(albumData).map((a) => albumItem(a, "partial")),
            ...artists.filter((a) => a !== exact).map((a) => artistItem(a, "partial"))
          ];
          return { items: items.slice(0, limit), nextCursor: "", state: "complete" };
        });
      },
      read(_context, query) {
        return __async(this, null, function* () {
          var _a;
          const id = String((_a = query.nativeId) != null ? _a : "").trim();
          if (!id) return artistItem({ id: "", name: "" }, "partial");
          if (query.type === "album") {
            if (id.indexOf("MPREb_") !== 0) {
              throw failure("unsupported", `${providerName} album ID looks wrong.`);
            }
            const page = yield fetchAlbumPage(id);
            if (!page) throw failure("missing", `${providerName} album ${id} not found.`);
            return albumItem(page.album, "complete", page.tracks);
          }
          if (query.type === "artist") {
            if (id.indexOf("UC") !== 0) {
              throw failure("unsupported", `${providerName} artist ID looks wrong.`);
            }
            const artist = parseArtistPage(yield innertube("browse", { browseId: id }), id);
            if (!artist) throw failure("missing", `${providerName} artist ${id} not found.`);
            return artistItem(artist, "complete");
          }
          if (query.type === "track") {
            const track = parseTrackNext(yield innertube("next", { videoId: id }), id);
            if (!track) throw failure("missing", `${providerName} track ${id} not found.`);
            return trackItem(track, track.artist);
          }
          throw failure("unsupported", `Unknown ${providerName} record type ${query.type}.`);
        });
      }
    }
  });
  caye.register(sourceProviderId, {
    source: {
      search(_context, query) {
        return __async(this, null, function* () {
          var _a, _b, _c;
          const ytmAlbumId = String((_b = (_a = query.ids) == null ? void 0 : _a.ytm_album) != null ? _b : "").trim();
          if (ytmAlbumId.indexOf("MPREb_") === 0) {
            const page = yield fetchAlbumPage(ytmAlbumId);
            if (page) {
              return {
                items: [albumSourceRecord(page.album)],
                nextCursor: "",
                state: "complete"
              };
            }
          }
          const q = ((_c = query.q) != null ? _c : "").trim();
          if (!q) return { items: [], nextCursor: "", state: "complete" };
          const limit = Math.min(Math.max(query.limit || 20, 1), 50);
          const albumData = yield innertube("search", { query: q, params: ALBUMS_PARAMS });
          const albums = parseAlbumRows(albumData);
          return {
            items: albums.slice(0, limit).map(albumSourceRecord),
            nextCursor: "",
            state: "complete"
          };
        });
      },
      read(_context, ref) {
        return __async(this, null, function* () {
          var _a;
          const id = String((_a = ref.nativeId) != null ? _a : "").trim();
          if (!id) {
            return {
              ref: sourceRef(ref.type || "album", ""),
              name: ""
            };
          }
          if (ref.type === "track") {
            const track = parseTrackNext(yield innertube("next", { videoId: id }), id);
            if (!track) throw failure("missing", `${providerName} track ${id} not found.`);
            return {
              ref: sourceRef("track", track.videoId),
              name: track.title
            };
          }
          if (id.indexOf("MPREb_") !== 0) {
            throw failure("unsupported", `${providerName} album ID looks wrong.`);
          }
          const page = yield fetchAlbumPage(id);
          if (!page) throw failure("missing", `${providerName} album ${id} not found.`);
          return albumSourceRecord(page.album);
        });
      },
      list(_context, ref) {
        return __async(this, null, function* () {
          var _a;
          const choices = {
            quality: FORMAT_LIST.map((spec) => ({ id: spec.id, label: spec.label }))
          };
          const id = String((_a = ref.nativeId) != null ? _a : "").trim();
          if (!id) {
            return { installments: [], choices };
          }
          if (id.indexOf("MPREb_") !== 0) {
            return { installments: [], choices };
          }
          const page = yield fetchAlbumPage(id);
          if (!page) {
            return { installments: [], choices };
          }
          return {
            installments: page.tracks.map((track) => ({
              number: track.number,
              name: track.title,
              ref: sourceRef("track", track.videoId)
            })),
            choices
          };
        });
      },
      find(context, ref) {
        return __async(this, null, function* () {
          var _a;
          const videoId = String((_a = ref.nativeId) != null ? _a : "").trim();
          if (!isValidVideoId(videoId)) {
            return { items: [], state: "missing" };
          }
          return {
            items: FORMAT_LIST.map((spec) => sourceSkeleton(spec, context.deadline)),
            state: "complete"
          };
        });
      },
      resolve(_context, input) {
        return __async(this, null, function* () {
          var _a, _b;
          const videoId = String((_b = (_a = input.ref) == null ? void 0 : _a.nativeId) != null ? _b : "").trim();
          if (!isValidVideoId(videoId)) {
            throw failure("missing", `${providerName} track ID is invalid.`);
          }
          const formatKey = input.sourceId === "opus" ? "opus" : "m4a";
          const spec = FORMATS[formatKey];
          const cacheKey = `ytm:stream:${formatKey}:${videoId}`;
          let resolved = yield getCachedJson(caye, cacheKey);
          let usedCache = Boolean(resolved && isAllowedGoogleVideoUrl(resolved.url));
          if (!usedCache || !resolved) {
            resolved = yield resolveWithYtDlp(videoId, spec);
            yield setCachedJson(caye, cacheKey, resolved, STREAM_CACHE_TTL_SEC);
            usedCache = false;
          }
          let handle;
          try {
            handle = yield openHandle(resolved);
          } catch (err) {
            if (!usedCache) throw err;
            resolved = yield resolveWithYtDlp(videoId, spec);
            yield setCachedJson(caye, cacheKey, resolved, STREAM_CACHE_TTL_SEC);
            handle = yield openHandle(resolved);
          }
          const totalSize = handle.size > 0 ? handle.size : resolved.size;
          return __spreadProps(__spreadValues(__spreadValues({
            id: formatKey,
            origin: "http",
            capabilities: ["audio"],
            expiresAt: handle.expiresAt,
            handle
          }, totalSize > 0 ? { size: totalSize } : {}), resolved.duration > 0 ? { duration: resolved.duration } : {}), {
            container: resolved.ext || spec.container,
            tracks: [
              {
                id: "audio",
                kind: "audio",
                language: "und",
                codec: resolved.acodec || spec.codec,
                label: spec.label
              }
            ],
            ranges: [],
            choices: { quality: formatKey }
          });
        });
      }
    }
  });
})();
//# sourceMappingURL=backend.js.map
