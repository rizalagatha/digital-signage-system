import React, { useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../context/DataContext";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "react-toastify";
import axios from "axios";
import LoadingSpinner from "../components/LoadingSpinner";
import Swal from "sweetalert2";
import withReactContent from "sweetalert2-react-content";
import "./PlaylistAndMedia.css";

const MySwal = withReactContent(Swal);
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

const DEFAULT_IMAGE_SEC = 10; // durasi awal gambar yang baru ditambahkan
const MAX_IMAGE_SEC = 600;
const GALLERY_PAGE_SIZE = 12; // jumlah kartu galeri per halaman

const fixDuration = (value) => {
  const n = parseInt(value, 10);
  if (Number.isNaN(n) || n < 1) return DEFAULT_IMAGE_SEC;
  return Math.min(n, MAX_IMAGE_SEC);
};

const toItems = (playlist) =>
  (playlist?.Media || []).map((media) => ({
    ...media,
    duration: media.PlaylistMedia?.duration || DEFAULT_IMAGE_SEC,
    audioId: media.PlaylistMedia?.audioId ?? null,
  }));

const sameItems = (a, b) =>
  a.length === b.length &&
  a.every(
    (item, i) =>
      item.id === b[i].id &&
      fixDuration(item.duration) === fixDuration(b[i].duration) &&
      (item.audioId ?? null) === (b[i].audioId ?? null),
  );

// Panjang audio dalam detik (dibulatkan ke atas); null bila tidak terbaca
const audioSeconds = (url) =>
  new Promise((resolve) => {
    const audio = new Audio();
    const finish = (value) => {
      clearTimeout(timer);
      audio.removeAttribute("src");
      audio.load();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 8000);
    audio.preload = "metadata";
    audio.onloadedmetadata = () =>
      finish(
        Number.isFinite(audio.duration)
          ? Math.min(Math.max(Math.ceil(audio.duration), 1), MAX_IMAGE_SEC)
          : null,
      );
    audio.onerror = () => finish(null);
    audio.src = url;
  });

const TYPE_LABEL = { image: "Gambar", video: "Video", audio: "Audio" };

const formatSeconds = (total) => {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m} mnt ${s} dtk` : `${s} dtk`;
};

const confirmDialog = async (title, text, confirmText) => {
  const result = await MySwal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonColor: "#b71c1c",
    cancelButtonColor: "#6f6663",
    confirmButtonText: confirmText,
    cancelButtonText: "Batal",
  });
  return result.isConfirmed;
};

// ---------- Thumbnail ----------
// Video baru dimuat saat kartunya masuk layar, supaya membuka galeri tidak
// menarik puluhan file video sekaligus dari server.
const MediaThumb = React.memo(({ item }) => {
  const ref = useRef(null);
  const [visible, setVisible] = useState(
    () => item.type !== "video" || !("IntersectionObserver" in window),
  );

  useEffect(() => {
    if (visible || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={ref} className="thumb">
      {item.type === "image" && (
        <img src={item.url} loading="lazy" alt={item.filename} />
      )}
      {item.type === "video" && visible && (
        <video src={`${item.url}#t=0.5`} preload="metadata" muted playsInline />
      )}
      {item.type === "audio" && (
        <span className="thumb-audio" aria-hidden="true">
          ♪
        </span>
      )}
      {item.type === "video" && <span className="thumb-play">▶</span>}
    </div>
  );
});

// ---------- Baris playlist ----------
const SortableRow = React.memo(
  ({ item, index, audios, onRemove, onPreview, onDuration, onJingle }) => {
    const {
      attributes,
      listeners,
      setNodeRef,
      transform,
      transition,
      isDragging,
    } = useSortable({ id: item.id });

    return (
      <div
        ref={setNodeRef}
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.55 : 1,
        }}
        className={`pl-row ${isDragging ? "is-dragging" : ""}`}
      >
        <button
          type="button"
          className="pl-handle"
          aria-label={`Geser untuk mengurutkan ${item.filename}`}
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
        <span className="pl-index">{index + 1}</span>
        <button
          type="button"
          className="pl-thumb"
          onClick={() => onPreview(item)}
          aria-label={`Pratinjau ${item.filename}`}
        >
          <MediaThumb item={item} />
        </button>
        <div className="pl-info">
          <span className="pl-name" title={item.filename}>
            {item.filename}
          </span>
          <span className="pl-meta">
            {item.type === "image" ? "Gambar" : "Video, tayang sampai selesai"}
          </span>
          {item.type === "image" && audios.length > 0 && (
            <select
              className="playlist-select pl-jingle"
              value={item.audioId ?? ""}
              onChange={(e) =>
                onJingle(
                  item.id,
                  e.target.value ? Number(e.target.value) : null,
                )
              }
              aria-label={`Jingle untuk ${item.filename}`}
            >
              <option value="">Tanpa jingle</option>
              {audios.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.filename}
                </option>
              ))}
            </select>
          )}
        </div>
        {item.type === "image" && item.audioId && (
          <span
            className="pl-duration pl-duration--auto"
            title="Gambar tayang sepanjang jingle"
          >
            ♪ {fixDuration(item.duration)} dtk
          </span>
        )}
        {item.type === "image" && !item.audioId && (
          <label className="pl-duration">
            <input
              type="number"
              min="1"
              max={MAX_IMAGE_SEC}
              value={item.duration}
              onChange={(e) => onDuration(item.id, e.target.value)}
              onBlur={() => onDuration(item.id, fixDuration(item.duration))}
              aria-label={`Durasi ${item.filename} dalam detik`}
            />
            <span>dtk</span>
          </label>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => onRemove(item.id)}
          title="Keluarkan dari playlist"
          aria-label={`Keluarkan ${item.filename} dari playlist`}
        >
          ×
        </button>
      </div>
    );
  },
);

// ---------- Kartu galeri ----------
const GalleryCard = React.memo(
  ({ item, inPlaylist, canAdd, onAdd, onDelete, onPreview }) => (
    <div className="g-card">
      <button
        type="button"
        className="g-thumb"
        onClick={() => onPreview(item)}
        aria-label={`Pratinjau ${item.filename}`}
      >
        <MediaThumb item={item} />
        <span className="g-type">{TYPE_LABEL[item.type]}</span>
      </button>
      <p className="g-name" title={item.filename}>
        {item.filename}
      </p>
      <div className="g-actions">
        {item.type === "audio" ? (
          <span className="g-added">Jingle, pilih di baris gambar</span>
        ) : inPlaylist ? (
          <span className="g-added">✓ Sudah di playlist</span>
        ) : (
          <button
            type="button"
            className="btn btn-tonal btn-sm"
            disabled={!canAdd}
            onClick={() => onAdd(item)}
          >
            + Tambah
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => onDelete(item)}
          title="Hapus media permanen"
          aria-label={`Hapus ${item.filename} permanen`}
        >
          <span className="i i-trash" aria-hidden="true" />
        </button>
      </div>
    </div>
  ),
);

// ---------- Halaman ----------
function PlaylistAndMedia() {
  const { gallery, playlists, devices, fetchData, isLoading } = useData();

  const [selectedId, setSelectedId] = useState(null);
  // null = belum ada perubahan; selain itu daftar item yang sedang diedit
  const [draft, setDraft] = useState(null);
  const [newName, setNewName] = useState("");
  const [mediaSearch, setMediaSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [uploads, setUploads] = useState([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [previewing, setPreviewing] = useState(null);
  const [galleryPage, setGalleryPage] = useState(1);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const selected =
    playlists.find((p) => p.id === selectedId) ?? playlists[0] ?? null;
  const serverItems = useMemo(() => toItems(selected), [selected]);
  const items = draft ?? serverItems;
  const dirty = draft !== null && !sameItems(draft, serverItems);

  const usedByDevices = (playlistId) =>
    devices.filter((d) => d.PlaylistId === playlistId);

  // Peringatan bila halaman ditutup saat ada perubahan yang belum disimpan
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!previewing) return;
    const onKey = (e) => e.key === "Escape" && setPreviewing(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewing]);

  // ----- Perubahan lokal pada isi playlist (disimpan sekali lewat tombol Simpan) -----
  const edit = (fn) => setDraft((prev) => fn(prev ?? serverItems));

  const addItem = (media) => {
    if (!selected) return toast.warn("Buat atau pilih playlist dulu.");
    edit((list) =>
      list.some((i) => i.id === media.id)
        ? list
        : [...list, { ...media, duration: DEFAULT_IMAGE_SEC, audioId: null }],
    );
  };

  const removeItem = (id) => edit((list) => list.filter((i) => i.id !== id));

  const changeDuration = (id, value) =>
    edit((list) =>
      list.map((i) => (i.id === id ? { ...i, duration: value } : i)),
    );

  // Pilih jingle: durasi gambar otomatis mengikuti panjang audio
  const changeJingle = async (id, audioId) => {
    edit((list) => list.map((i) => (i.id === id ? { ...i, audioId } : i)));
    if (!audioId) return;
    const audio = gallery.find((a) => a.id === audioId);
    const sec = audio ? await audioSeconds(audio.url) : null;
    if (!sec) {
      toast.warn("Panjang jingle tidak terbaca. Durasi gambar tidak diubah.");
      return;
    }
    // jingle bisa saja sudah diganti lagi selama menunggu
    edit((list) =>
      list.map((i) =>
        i.id === id && i.audioId === audioId ? { ...i, duration: sec } : i,
      ),
    );
  };

  const handleDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    edit((list) => {
      const from = list.findIndex((i) => i.id === active.id);
      const to = list.findIndex((i) => i.id === over.id);
      return arrayMove(list, from, to);
    });
  };

  const selectPlaylist = async (id) => {
    if (id === selected?.id) return;
    if (
      dirty &&
      !(await confirmDialog(
        "Buang perubahan?",
        "Perubahan pada playlist ini belum disimpan.",
        "Ya, buang",
      ))
    )
      return;
    setDraft(null);
    setSelectedId(id);
  };

  const saveChanges = async () => {
    if (!selected || !dirty) return;
    setIsSaving(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/playlists/${selected.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((i) => ({
            mediaId: i.id,
            duration: fixDuration(i.duration),
            audioId: i.type === "image" ? (i.audioId ?? null) : null,
          })),
        }),
      });
      if (!res.ok) throw new Error();
      await fetchData();
      setDraft(null);
      toast.success("Playlist tersimpan. TV akan memperbarui otomatis.");
    } catch {
      toast.error("Gagal menyimpan playlist.");
    } finally {
      setIsSaving(false);
    }
  };

  // ----- Playlist -----
  const createPlaylist = async (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/playlists`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error();
      const created = await res.json().catch(() => null);
      setNewName("");
      setDraft(null);
      setSelectedId(created?.id ?? null);
      await fetchData();
      toast.success(`Playlist "${name}" dibuat.`);
    } catch {
      toast.error("Gagal membuat playlist.");
    }
  };

  const deletePlaylist = async (pl) => {
    const tvs = usedByDevices(pl.id);
    const note = tvs.length
      ? ` Dipakai ${tvs.length} TV (${tvs.map((d) => d.name).join(", ")}); TV itu tidak punya playlist lagi sampai kamu tetapkan yang baru.`
      : "";
    if (
      !(await confirmDialog(
        `Hapus playlist "${pl.name}"?`,
        `Playlist yang dihapus tidak bisa dikembalikan.${note}`,
        "Ya, hapus",
      ))
    )
      return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/playlists/${pl.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      if (pl.id === selected?.id) {
        setDraft(null);
        setSelectedId(null);
      }
      await fetchData();
      toast.info("Playlist dihapus.");
    } catch {
      toast.error("Gagal menghapus playlist.");
    }
  };

  // ----- Media -----
  const deleteMedia = async (media) => {
    const usedIn = playlists.filter((pl) =>
      pl.Media?.some((m) =>
        media.type === "audio"
          ? m.PlaylistMedia?.audioId === media.id
          : m.id === media.id,
      ),
    );
    const note = usedIn.length
      ? ` Media ini dipakai di: ${usedIn.map((p) => p.name).join(", ")}.`
      : "";
    if (
      !(await confirmDialog(
        "Hapus media permanen?",
        `"${media.filename}" tidak bisa dikembalikan.${note}`,
        "Ya, hapus",
      ))
    )
      return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/media/${media.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      setDraft(
        (prev) =>
          prev &&
          prev
            .filter((i) => i.id !== media.id)
            .map((i) => (i.audioId === media.id ? { ...i, audioId: null } : i)),
      );
      await fetchData();
      toast.success("Media dihapus.");
    } catch {
      toast.error("Gagal menghapus media.");
    }
  };

  const uploadFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const patch = (i, data) =>
      setUploads((prev) =>
        prev.map((u, j) => (j === i ? { ...u, ...data } : u)),
      );
    setUploads(
      files.map((f) => ({ name: f.name, progress: 0, status: "wait" })),
    );

    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      patch(i, { status: "uploading" });
      const form = new FormData();
      form.append("mediafile", files[i]);
      try {
        await axios.post(`${API_BASE_URL}/api/upload`, form, {
          onUploadProgress: (e) =>
            e.total &&
            patch(i, { progress: Math.round((e.loaded * 100) / e.total) }),
        });
        patch(i, { status: "done", progress: 100 });
      } catch (error) {
        failed++;
        patch(i, {
          status: "error",
          error: error.response?.data?.message || "Gagal mengunggah",
        });
      }
    }
    await fetchData();
    if (failed)
      toast.warn(`${files.length - failed} berhasil, ${failed} gagal.`);
    else toast.success(`${files.length} file berhasil diunggah.`);
  };

  const isUploading = uploads.some(
    (u) => u.status === "wait" || u.status === "uploading",
  );

  const filteredGallery = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    return [...gallery]
      .sort((a, b) => b.id - a.id) // terbaru dulu
      .filter(
        (m) =>
          (typeFilter === "all" || m.type === typeFilter) &&
          m.filename.toLowerCase().includes(q),
      );
  }, [gallery, mediaSearch, typeFilter]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredGallery.length / GALLERY_PAGE_SIZE),
  );
  // dijepit, supaya tidak nyasar ke halaman kosong setelah menghapus media
  const currentPage = Math.min(galleryPage, totalPages);
  const pageItems = useMemo(
    () =>
      filteredGallery.slice(
        (currentPage - 1) * GALLERY_PAGE_SIZE,
        currentPage * GALLERY_PAGE_SIZE,
      ),
    [filteredGallery, currentPage],
  );

  const audios = useMemo(
    () =>
      gallery
        .filter((m) => m.type === "audio")
        .sort((a, b) => a.filename.localeCompare(b.filename)),
    [gallery],
  );

  const inPlaylistIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);

  const imageSeconds = items
    .filter((i) => i.type === "image")
    .reduce((sum, i) => sum + fixDuration(i.duration), 0);
  const videoCount = items.filter((i) => i.type === "video").length;

  if (isLoading) return <LoadingSpinner />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Playlist dan media</h1>
          <p>
            Pilih playlist, tambahkan media dari galeri, atur urutan dan durasi,
            lalu simpan.
          </p>
        </div>
      </div>

      <div className="pm-grid">
        {/* ===== Kiri: playlist dan isinya ===== */}
        <div className="pm-left">
          <div className="card">
            <div className="card-header">
              <h2>Playlist ({playlists.length})</h2>
            </div>
            <form onSubmit={createPlaylist} className="pm-create">
              <input
                type="text"
                className="text-input"
                placeholder="Nama playlist baru"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                aria-label="Nama playlist baru"
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!newName.trim()}
              >
                Buat
              </button>
            </form>
            <div className="pm-playlists">
              {playlists.length === 0 && (
                <p className="empty-state">
                  Belum ada playlist. Buat satu di atas.
                </p>
              )}
              {playlists.map((pl) => {
                const tvCount = usedByDevices(pl.id).length;
                const active = pl.id === selected?.id;
                return (
                  <div
                    key={pl.id}
                    className={`pm-playlist ${active ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="pm-playlist-main"
                      onClick={() => selectPlaylist(pl.id)}
                      aria-pressed={active}
                    >
                      <span className="pm-playlist-name">{pl.name}</span>
                      <span className="pm-playlist-meta">
                        {pl.Media?.length || 0} item
                        {tvCount > 0 && ` · dipakai ${tvCount} TV`}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => deletePlaylist(pl)}
                      title="Hapus playlist"
                      aria-label={`Hapus playlist ${pl.name}`}
                    >
                      <span className="i i-trash" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card pm-editor">
            <div className="card-header">
              <div>
                <h2>{selected ? selected.name : "Isi playlist"}</h2>
                <p className="pm-summary">
                  {items.length} item
                  {imageSeconds > 0 &&
                    ` · gambar ${formatSeconds(imageSeconds)}`}
                  {videoCount > 0 && ` + ${videoCount} video`}
                </p>
              </div>
              {dirty && <span className="chip chip-warn">Belum disimpan</span>}
            </div>

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={items.map((i) => i.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="pl-list">
                  {items.length > 0 ? (
                    items.map((item, index) => (
                      <SortableRow
                        key={item.id}
                        item={item}
                        index={index}
                        audios={audios}
                        onRemove={removeItem}
                        onPreview={setPreviewing}
                        onDuration={changeDuration}
                        onJingle={changeJingle}
                      />
                    ))
                  ) : (
                    <p className="empty-state">
                      {selected
                        ? "Playlist ini masih kosong. Klik “+ Tambah” pada media di galeri."
                        : "Pilih atau buat playlist dulu."}
                    </p>
                  )}
                </div>
              </SortableContext>
            </DndContext>

            {selected && (
              <div className="pm-savebar">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!dirty || isSaving}
                  onClick={() => setDraft(null)}
                >
                  Batalkan
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!dirty || isSaving}
                  onClick={saveChanges}
                >
                  {isSaving ? "Menyimpan..." : "Simpan playlist"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ===== Kanan: galeri ===== */}
        <div className="card pm-gallery">
          <div className="card-header">
            <div>
              <h2>Galeri media ({gallery.length})</h2>
              <p className="pm-summary">
                {selected
                  ? `Menambah ke playlist “${selected.name}”`
                  : "Pilih playlist untuk menambah media"}
              </p>
            </div>
          </div>

          <label
            className={`dropzone ${isDragOver ? "is-over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              if (!isUploading) uploadFiles(e.dataTransfer.files);
            }}
          >
            <input
              type="file"
              multiple
              accept="image/*,video/*,audio/mpeg,.mp3"
              className="sr-only"
              disabled={isUploading}
              onChange={(e) => {
                uploadFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <strong>Tarik file ke sini, atau klik untuk memilih</strong>
            <span>
              Bisa banyak file sekaligus: gambar, video, dan mp3 (jingle)
            </span>
          </label>

          {uploads.length > 0 && (
            <div className="upload-box">
              <ul className="upload-list">
                {uploads.map((u, i) => (
                  <li key={i} className={`upload-row is-${u.status}`}>
                    <span className="upload-name" title={u.name}>
                      {u.name}
                    </span>
                    <span className="upload-state">
                      {u.status === "wait" && "Menunggu"}
                      {u.status === "uploading" && `${u.progress}%`}
                      {u.status === "done" && "Selesai"}
                      {u.status === "error" && u.error}
                    </span>
                    <span className="upload-bar">
                      <span style={{ width: `${u.progress}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
              {!isUploading && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setUploads([])}
                >
                  Tutup daftar
                </button>
              )}
            </div>
          )}

          <div className="g-toolbar">
            <input
              type="text"
              className="search-input"
              placeholder="Cari nama media"
              value={mediaSearch}
              onChange={(e) => {
                setMediaSearch(e.target.value);
                setGalleryPage(1);
              }}
              aria-label="Cari media"
            />
            <div className="seg" role="group" aria-label="Filter jenis media">
              {[
                ["all", "Semua"],
                ["image", "Gambar"],
                ["video", "Video"],
                ["audio", "Audio"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={typeFilter === value ? "on" : ""}
                  aria-pressed={typeFilter === value}
                  onClick={() => {
                    setTypeFilter(value);
                    setGalleryPage(1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="g-grid">
            {filteredGallery.length > 0 ? (
              pageItems.map((item) => (
                <GalleryCard
                  key={item.id}
                  item={item}
                  inPlaylist={inPlaylistIds.has(item.id)}
                  canAdd={!!selected}
                  onAdd={addItem}
                  onDelete={deleteMedia}
                  onPreview={setPreviewing}
                />
              ))
            ) : (
              <p className="empty-state">
                {gallery.length === 0
                  ? "Galeri masih kosong. Unggah media lewat kotak di atas."
                  : "Tidak ada media yang cocok."}
              </p>
            )}
          </div>

          {filteredGallery.length > GALLERY_PAGE_SIZE && (
            <nav className="g-pager" aria-label="Halaman galeri">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={currentPage === 1}
                onClick={() => setGalleryPage(currentPage - 1)}
              >
                Sebelumnya
              </button>
              <span className="g-pager__info">
                Halaman {currentPage} dari {totalPages} ·{" "}
                {filteredGallery.length} media
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={currentPage === totalPages}
                onClick={() => setGalleryPage(currentPage + 1)}
              >
                Berikutnya
              </button>
            </nav>
          )}
        </div>
      </div>

      {previewing && (
        <div className="preview-overlay" onClick={() => setPreviewing(null)}>
          <div className="preview-box" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="preview-close"
              onClick={() => setPreviewing(null)}
              aria-label="Tutup pratinjau"
            >
              ×
            </button>
            {previewing.type === "image" ? (
              <img src={previewing.url} alt={previewing.filename} />
            ) : previewing.type === "audio" ? (
              <audio
                key={previewing.id}
                src={previewing.url}
                controls
                autoPlay
                className="preview-audio"
              />
            ) : (
              <video
                key={previewing.id}
                src={previewing.url}
                controls
                autoPlay
                muted
              />
            )}
            <p className="preview-name">{previewing.filename}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default PlaylistAndMedia;
