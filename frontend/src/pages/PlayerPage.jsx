import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { useParams } from "react-router-dom";
import { io } from "socket.io-client";
import debounce from "lodash/debounce";
import "./PlayerPage.css";
import SignageBar from "../components/SignageBar";

// Pastikan variabel ini sudah benar di file .env
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

const FADE_MS = 500; // harus sama dengan transition di PlayerPage.css
const IMAGE_DEFAULT_SEC = 10;
const JINGLE_LOAD_SEC = 30; // jingle tidak kunjung bisa dibaca panjangnya -> lanjut
const JINGLE_TAIL_SEC = 3; // jaga-jaga event 'ended' tidak terkirim
const IMAGE_LOAD_TIMEOUT_MS = 15000; // gambar tidak kunjung termuat -> lewati
const VIDEO_START_TIMEOUT_MS = 15000; // video tidak kunjung jalan -> lewati
const VIDEO_STALL_TIMEOUT_MS = 8000; // video macet di tengah putar -> lewati
const SKIP_DELAY_MS = 2000; // jeda sebelum lewati item bermasalah (cegah loop cepat)
const MAX_BLOB_BYTES = 100 * 1024 * 1024; // di atas ini, video di-streaming langsung
const REPORT_THROTTLE_MS = 10 * 60 * 1000; // satu laporan per URL per 10 menit
const PLAYLIST_RETRY_MS = 10000;

// ---------------------------------------------------------------------------
// Preload media berikutnya
// Video berikutnya diunduh utuh ke Blob selagi item sekarang tampil, lalu
// diputar dari memori/disk lokal. Tidak ada request Range di tengah putar,
// tidak butuh Service Worker, dan hanya satu elemen <video> yang aktif
// (dekoder hardware TV box terbatas). Kalau unduhan gagal (CORS, terlalu
// besar, jaringan), pemutar otomatis streaming langsung dari URL.
// ---------------------------------------------------------------------------
async function preloadVideo(item, cache) {
  const existing = cache.get(item.id);
  if (existing && existing.src === item.url) return;
  if (existing && existing.blobUrl) URL.revokeObjectURL(existing.blobUrl);

  const controller = new AbortController();
  const entry = {
    kind: "video",
    src: item.url,
    blobUrl: null,
    status: "loading",
    controller,
  };
  cache.set(item.id, entry);
  try {
    const res = await fetch(item.url, {
      mode: "cors",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length"));
    if (len > MAX_BLOB_BYTES) throw new Error("terlalu besar");
    let blob = await res.blob();
    if (blob.size > MAX_BLOB_BYTES) throw new Error("terlalu besar");
    if (!blob.type) blob = new Blob([blob], { type: "video/mp4" });
    // Sudah dibuang dari cache selama mengunduh (item tidak dibutuhkan lagi)
    if (cache.get(item.id) !== entry) return;
    entry.blobUrl = URL.createObjectURL(blob);
    entry.status = "ready";
  } catch {
    entry.status = "failed"; // pemutar akan streaming langsung
  }
}

function preloadImage(item, cache) {
  const existing = cache.get(item.id);
  if (existing && existing.src === item.url) return;
  const img = new Image();
  img.src = item.url;
  cache.set(item.id, { kind: "image", src: item.url, img, status: "ready" });
}

function pruneCache(cache, keepIds) {
  for (const [id, entry] of cache) {
    if (keepIds.has(id)) continue;
    if (entry.controller) entry.controller.abort();
    if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
    cache.delete(id);
  }
}

// Item yang giliran tayang tapi unduhannya belum selesai: batalkan, supaya
// bandwidth dipakai penuh oleh streaming video yang sedang diputar.
function abortIfLoading(cache, id) {
  const entry = cache.get(id);
  if (entry && entry.status === "loading") {
    if (entry.controller) entry.controller.abort();
    cache.delete(id);
  }
}

function sourceFor(item, cache) {
  const entry = cache.get(item.id);
  if (
    entry &&
    entry.status === "ready" &&
    entry.blobUrl &&
    entry.src === item.url
  ) {
    return entry.blobUrl;
  }
  return item.url;
}

// ---------------------------------------------------------------------------
// State posisi putar
// seq naik setiap pindah item; semua event (ended, timer, watchdog) membawa seq
// miliknya, jadi event ganda atau terlambat dari item lama diabaikan.
// ---------------------------------------------------------------------------
const initialPlayback = {
  playlist: null,
  index: 0,
  seq: 0,
  ready: false,
  buffered: false, // item sekarang sudah cukup termuat -> aman preload berikutnya
  outgoing: null,
};

function playbackReducer(state, action) {
  switch (action.type) {
    case "advance": {
      if (action.seq !== state.seq || action.length < 2) return state;
      return {
        ...state,
        index: (state.index + 1) % action.length,
        seq: state.seq + 1,
        ready: false,
        buffered: false,
        // Item lama tetap tampil di bawah selama item baru belum siap.
        // Kalau item lama sendiri belum sempat tampil, pertahankan yang sebelumnya.
        outgoing: state.ready
          ? { item: action.item, seq: state.seq }
          : state.outgoing,
      };
    }
    case "ready":
      return action.seq === state.seq && !state.ready
        ? { ...state, ready: true }
        : state;
    case "buffered":
      return action.seq === state.seq && !state.buffered
        ? { ...state, buffered: true }
        : state;
    case "clearOutgoing":
      return state.outgoing && state.outgoing.seq === action.seq
        ? { ...state, outgoing: null }
        : state;
    case "playlist": {
      // Playlist dan posisi putar diubah dalam satu langkah, supaya tidak ada
      // render sesaat yang menampilkan item yang salah (dan memutar ulang video).
      const prevItems = state.playlist?.Media ?? [];
      const nextItems = action.data?.Media ?? [];
      if (
        action.isUpdate &&
        state.playlist &&
        JSON.stringify(prevItems) === JSON.stringify(nextItems)
      ) {
        return state;
      }
      if (!prevItems.length || !nextItems.length) {
        return { ...state, playlist: action.data, index: 0 };
      }
      // Item yang sedang tampil masih ada: lanjut tanpa mengganggu.
      const currentId = prevItems[state.index % prevItems.length]?.id;
      const pos = nextItems.findIndex((i) => i.id === currentId);
      return pos >= 0
        ? { ...state, playlist: action.data, index: pos }
        : {
            playlist: action.data,
            index: 0,
            seq: state.seq + 1,
            ready: false,
            buffered: false,
            outgoing: null,
          };
    }
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Satu lapisan = satu item. Lapisan lama tetap hidup (tanpa diputar ulang)
// sampai lapisan baru benar-benar siap, jadi tidak ada layar hitam.
// ---------------------------------------------------------------------------
function MediaLayer({
  item,
  active,
  visible,
  muted,
  loop,
  cache,
  onReady,
  onBuffered,
  onDone,
  onFail,
  onAudioFail,
}) {
  const [src] = useState(() => sourceFor(item, cache)); // dibekukan saat mount
  const cb = useRef({});
  cb.current = { onReady, onBuffered, onDone, onFail, onAudioFail };

  if (item.type === "video") {
    return (
      <VideoLayer
        item={item}
        src={src}
        active={active}
        visible={visible}
        muted={muted}
        loop={loop}
        cb={cb}
      />
    );
  }
  return (
    <ImageLayer
      item={item}
      src={src}
      active={active}
      visible={visible}
      muted={muted}
      cb={cb}
    />
  );
}

function ImageLayer({ item, src, active, visible, muted, cb }) {
  const [loaded, setLoaded] = useState(false);
  const audioRef = useRef(null);
  // Jingle hanya ada bila TV ini bersuara (server tidak mengirim audioUrl lainnya)
  const jingleUrl = !muted && item.audioUrl ? item.audioUrl : null;

  // Gagal memuat dalam batas waktu -> lewati
  useEffect(() => {
    if (!active || loaded) return undefined;
    const t = setTimeout(
      () => cb.current.onFail("gambar tidak termuat"),
      IMAGE_LOAD_TIMEOUT_MS,
    );
    return () => clearTimeout(t);
  }, [active, loaded, cb]);

  // Durasi tayang dihitung sejak gambar benar-benar tampil.
  // Tanpa jingle: durasi dari playlist. Dengan jingle: selesai saat audio selesai.
  useEffect(() => {
    if (!active || !loaded) return undefined;
    const fallbackMs =
      (item.PlaylistMedia?.duration || IMAGE_DEFAULT_SEC) * 1000;
    const audio = jingleUrl ? audioRef.current : null;

    if (!audio) {
      const t = setTimeout(() => cb.current.onDone(), fallbackMs);
      return () => clearTimeout(t);
    }

    const done = () => cb.current.onDone();
    let timer = setTimeout(done, JINGLE_LOAD_SEC * 1000); // audio macet
    let failed = false;
    // Audio gagal diputar (diblokir autoplay / rusak) -> pakai durasi playlist
    const fallToDuration = (reason) => {
      failed = true;
      clearTimeout(timer);
      timer = setTimeout(done, fallbackMs);
      cb.current.onAudioFail(reason); // sampai ke Telegram, supaya tahu kenapa senyap
    };
    const onError = () => fallToDuration("jingle gagal dimuat");
    const onMeta = () => {
      if (failed || !Number.isFinite(audio.duration)) return;
      clearTimeout(timer);
      timer = setTimeout(done, (audio.duration + JINGLE_TAIL_SEC) * 1000);
    };

    audio.addEventListener("ended", done);
    audio.addEventListener("error", onError);
    audio.addEventListener("loadedmetadata", onMeta);
    if (audio.readyState >= 1) onMeta();
    const playing = audio.play();
    if (playing && playing.catch) {
      playing.catch((e) => fallToDuration(`jingle gagal diputar: ${e.name}`));
    }

    return () => {
      clearTimeout(timer);
      audio.removeEventListener("ended", done);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.pause();
    };
  }, [active, loaded, item, jingleUrl, cb]);

  return (
    <div className={`player-layer ${visible ? "is-visible" : ""}`}>
      <img
        src={src}
        alt={item.filename}
        className="player-media"
        onLoad={() => {
          setLoaded(true);
          cb.current.onReady();
          cb.current.onBuffered();
        }}
        onError={() => cb.current.onFail("gambar gagal dimuat")}
      />
      {jingleUrl && <audio ref={audioRef} src={jingleUrl} preload="auto" />}
    </div>
  );
}

function VideoLayer({ item, src, active, visible, muted, loop, cb }) {
  const videoRef = useRef(null);
  const watchdogRef = useRef(null);
  const startedRef = useRef(false); // sudah pernah benar-benar jalan

  const clearWatchdog = useCallback(() => {
    clearTimeout(watchdogRef.current);
    watchdogRef.current = null;
  }, []);

  const armWatchdog = useCallback(
    (ms, reason) => {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = setTimeout(() => cb.current.onFail(reason), ms);
    },
    [cb],
  );

  // Watchdog awal: video harus mulai berjalan
  useEffect(() => {
    if (!active) return undefined;
    armWatchdog(VIDEO_START_TIMEOUT_MS, "video tidak mulai diputar");
    return clearWatchdog;
  }, [active, armWatchdog, clearWatchdog]);

  // Mute lewat properti DOM (atribut React `muted` tidak selalu dihormati)
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  // Lepas dekoder saat lapisan dibuang. Pemulihan src di awal effect diperlukan
  // karena StrictMode (mode dev) menjalankan cleanup tepat setelah mount pertama.
  useEffect(() => {
    const el = videoRef.current;
    if (el && !el.getAttribute("src")) el.src = src;
    return () => {
      if (!el) return;
      el.pause();
      el.removeAttribute("src");
      el.load();
    };
  }, [src]);

  // Video yang di-streaming langsung: preload berikutnya baru boleh jalan kalau
  // video ini sudah termuat penuh, atau sudah diputar lebih dari separuh.
  // Dari Blob (sudah lokal) langsung aman.
  const checkBuffered = () => {
    const el = videoRef.current;
    if (!el || !startedRef.current) return;
    if (src.startsWith("blob:")) return cb.current.onBuffered();
    const d = el.duration;
    if (!d || !Number.isFinite(d)) return;
    const end = el.buffered.length
      ? el.buffered.end(el.buffered.length - 1)
      : 0;
    if (end >= d - 0.5 || el.currentTime >= d * 0.6) cb.current.onBuffered();
  };

  const tryPlay = () => {
    const el = videoRef.current;
    if (!el || !active) return;
    const p = el.play();
    if (p && p.catch) {
      p.catch((err) => {
        if (err.name === "AbortError") return;
        if (err.name === "NotAllowedError" && !el.muted) {
          // Suara diblokir kebijakan autoplay: putar tanpa suara
          el.muted = true;
          el.play().catch((e) =>
            cb.current.onFail(`autoplay gagal: ${e.name}`),
          );
          return;
        }
        cb.current.onFail(`autoplay gagal: ${err.name}`);
      });
    }
  };

  return (
    <div className={`player-layer ${visible ? "is-visible" : ""}`}>
      <video
        ref={videoRef}
        src={src}
        className="player-media"
        muted={muted}
        loop={loop}
        autoPlay
        playsInline
        preload="auto"
        onCanPlay={tryPlay}
        onPlaying={() => {
          startedRef.current = true;
          clearWatchdog();
          cb.current.onReady();
          checkBuffered();
        }}
        onProgress={checkBuffered}
        onTimeUpdate={checkBuffered}
        onWaiting={() => {
          // Sebelum pernah jalan, batas waktunya watchdog awal (lebih longgar)
          if (active && startedRef.current && !videoRef.current?.ended) {
            armWatchdog(VIDEO_STALL_TIMEOUT_MS, "video macet");
          }
        }}
        onEnded={() => {
          clearWatchdog();
          cb.current.onDone();
        }}
        onError={() =>
          cb.current.onFail(`video gagal dimuat (${item.filename})`)
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Halaman player
// ---------------------------------------------------------------------------
function PlayerPage() {
  const { deviceId } = useParams();
  const [error, setError] = useState("");
  const [isMuted, setIsMuted] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(false); // saklar suara TV ini
  const [orientation, setOrientation] = useState(null); // null = tanpa bingkai
  const [tickerTexts, setTickerTexts] = useState([]);
  const [playback, dispatch] = useReducer(playbackReducer, initialPlayback);

  const socketRef = useRef(null);
  const retryRef = useRef(null);
  const mediaCacheRef = useRef(new Map());
  const reportedRef = useRef(new Map());

  const playlist = playback.playlist;
  const items = useMemo(() => playlist?.Media ?? [], [playlist]);

  // --- Ambil playlist -------------------------------------------------------
  const fetchPlaylist = useCallback(
    async (isUpdate = false) => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/player/${deviceId}`);
        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.message || "Playlist tidak ditemukan");
        }
        const newPlaylistData = await response.json();

        dispatch({ type: "playlist", data: newPlaylistData, isUpdate });
        setOrientation(newPlaylistData.orientation ?? null);
        setSoundEnabled(!!newPlaylistData.soundEnabled);
        setError("");
      } catch (err) {
        console.error("Gagal memuat playlist:", err);
        if (isUpdate) return; // gagal saat update: tetap putar playlist yang ada
        setError(err.message);
        dispatch({ type: "playlist", data: null, isUpdate: false });
        clearTimeout(retryRef.current);
        retryRef.current = setTimeout(
          () => fetchPlaylist(false),
          PLAYLIST_RETRY_MS,
        );
      }
    },
    [deviceId],
  );

  // Teks berjalan (global). Gagal ambil: tetap pakai teks terakhir.
  const fetchTicker = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/ticker`);
      if (!res.ok) return;
      const data = await res.json();
      const next = data.map((t) => t.text);
      setTickerTexts((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
    } catch (err) {
      console.error("Gagal memuat teks berjalan:", err);
    }
  }, []);

  const debouncedFetchPlaylist = useMemo(
    () =>
      debounce(() => fetchPlaylist(true), 2000, {
        leading: false,
        trailing: true,
      }),
    [fetchPlaylist],
  );

  // Koneksi, heartbeat, dan sinyal update playlist
  useEffect(() => {
    fetchPlaylist();
    fetchTicker();
    const socket = io(API_BASE_URL);
    let hasConnectedBefore = false;

    socket.on("connect", () => {
      console.log("Terhubung via WebSocket, mengirim ID:", deviceId);
      socket.emit("player:join", deviceId);
      // Sambung ulang setelah putus: mungkin ada update yang terlewat
      if (hasConnectedBefore) {
        debouncedFetchPlaylist();
        fetchTicker();
      }
      hasConnectedBefore = true;
    });

    socket.on("ticker:updated", fetchTicker);

    socket.on("playlist:updated", () => {
      console.log("Sinyal update diterima, memuat ulang playlist...");
      debouncedFetchPlaylist();
    });

    const sendHeartbeat = () => {
      fetch(`${API_BASE_URL}/api/devices/heartbeat/${deviceId}`, {
        method: "PUT",
      }).catch((err) => console.error("Gagal mengirim heartbeat:", err));
    };
    sendHeartbeat();
    const heartbeatInterval = setInterval(sendHeartbeat, 60000);
    const tickerInterval = setInterval(fetchTicker, 10 * 60 * 1000); // jaga-jaga event terlewat
    const pingInterval = setInterval(() => {
      fetch(`${API_BASE_URL}/api/ping`).catch(() => {});
    }, 30000);

    socketRef.current = socket;

    return () => {
      debouncedFetchPlaylist.cancel();
      clearTimeout(retryRef.current);
      clearInterval(heartbeatInterval);
      clearInterval(pingInterval);
      clearInterval(tickerInterval);
      socket.disconnect();
    };
  }, [deviceId, fetchPlaylist, fetchTicker, debouncedFetchPlaylist]);

  // Service Worker lama (cache media) sudah tidak dipakai: bersihkan
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => {});
    }
    if ("caches" in window) {
      caches.delete("media-cache-v1").catch(() => {});
    }
  }, []);

  // Bersihkan Blob saat halaman ditutup
  useEffect(() => {
    const cache = mediaCacheRef.current;
    return () => pruneCache(cache, new Set());
  }, []);

  // --- Item sekarang, berikutnya, dan yang sedang memudar ------------------
  const current = items.length ? items[playback.index % items.length] : null;
  const outgoing = playback.outgoing;
  const outgoingId = outgoing?.item.id;

  // Lapisan lama dibuang setelah fade selesai
  useEffect(() => {
    if (!playback.ready || !outgoing) return undefined;
    const seq = outgoing.seq;
    const t = setTimeout(
      () => dispatch({ type: "clearOutgoing", seq }),
      FADE_MS + 100,
    );
    return () => clearTimeout(t);
  }, [playback.ready, outgoing]);

  // Preload item berikutnya setelah item sekarang benar-benar tampil
  // Preload item berikutnya setelah item sekarang termuat cukup
  useEffect(() => {
    if (!current) return;
    const cache = mediaCacheRef.current;
    const next = items[(playback.index + 1) % items.length];
    pruneCache(cache, new Set([current.id, next.id, outgoingId]));
    abortIfLoading(cache, current.id);
    if (!playback.buffered || items.length < 2) return;
    if (next.type === "video") preloadVideo(next, cache);
    else preloadImage(next, cache);
  }, [items, current, playback.index, playback.buffered, outgoingId]);

  // --- Pelaporan masalah ke server (dibatasi supaya Telegram tidak banjir) --
  const reportProblem = useCallback(
    (item, reason) => {
      console.error("PLAYER:", reason, item.url);
      const last = reportedRef.current.get(item.url) || 0;
      if (Date.now() - last < REPORT_THROTTLE_MS) return;
      reportedRef.current.set(item.url, Date.now());
      socketRef.current?.emit("player:error", {
        url: item.url,
        errorMessage: `${reason} [${deviceId}]`,
      });
    },
    [deviceId],
  );

  // Saklar suara dari admin: nyala -> jingle dan suara video aktif
  // (hanya jalan saat nilainya berubah, jadi tombol unmute manual tetap berlaku)
  useEffect(() => {
    setIsMuted(!soundEnabled);
  }, [soundEnabled]);

  const handleUnmute = () => setIsMuted(false);

  // --- Render ---------------------------------------------------------------
  if (error)
    return (
      <div className="player-container">
        <p>
          Error: {error} (Perangkat: {deviceId})
        </p>
      </div>
    );
  if (!playlist)
    return (
      <div className="player-container">
        <p>Memuat playlist untuk perangkat: {deviceId}...</p>
      </div>
    );
  if (!current)
    return (
      <div className="player-container">
        <p>Playlist ini kosong.</p>
      </div>
    );

  const layers = outgoing
    ? [
        {
          item: outgoing.item,
          seq: outgoing.seq,
          active: false,
          visible: true,
        },
        {
          item: current,
          seq: playback.seq,
          active: true,
          visible: playback.ready,
        },
      ]
    : [
        {
          item: current,
          seq: playback.seq,
          active: true,
          visible: playback.ready,
        },
      ];

  const showUnmute = current.type === "video" && isMuted;

  return (
    <div className="player-container">
      {showUnmute && (
        <button
          onClick={handleUnmute}
          className={`unmute-button ${orientation ? `unmute-button--${orientation}` : ""}`}
        >
          🔇
        </button>
      )}

      <div
        className={`player-stage ${orientation ? `player-stage--${orientation}` : ""}`}
      >
        {layers.map((layer) => (
          <MediaLayer
            key={layer.seq}
            item={layer.item}
            active={layer.active}
            visible={layer.visible}
            muted={isMuted}
            loop={items.length === 1}
            cache={mediaCacheRef.current}
            onReady={() => dispatch({ type: "ready", seq: layer.seq })}
            onBuffered={() => dispatch({ type: "buffered", seq: layer.seq })}
            onDone={() =>
              dispatch({
                type: "advance",
                seq: layer.seq,
                length: items.length,
                item: layer.item,
              })
            }
            onAudioFail={(reason) =>
              reportProblem({ url: layer.item.audioUrl }, reason)
            }
            onFail={(reason) => {
              reportProblem(layer.item, reason);
              setTimeout(
                () =>
                  dispatch({
                    type: "advance",
                    seq: layer.seq,
                    length: items.length,
                    item: layer.item,
                  }),
                SKIP_DELAY_MS,
              );
            }}
          />
        ))}
      </div>

      {orientation && (
        <SignageBar orientation={orientation} messages={tickerTexts} />
      )}
    </div>
  );
}

export default PlayerPage;
