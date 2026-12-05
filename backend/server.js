require("dotenv").config();

const { DataTypes } = require("sequelize");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcrypt");
const sequelize = require("./config/database");
const { Op } = require("sequelize");
const axios = require("axios");

// Impor Model
const User = require("./models/User");
const Media = require("./models/Media");
const Playlist = require("./models/Playlist");
const Device = require("./models/Device");

// === DEKLARASI HUBUNGAN ANTAR TABEL ===
// Playlist bisa memiliki banyak Media, dan Media bisa ada di banyak Playlist
// Sequelize akan membuat tabel perantara (junction table) bernama 'PlaylistMedia'
const PlaylistMedia = sequelize.define("PlaylistMedia", {
  duration: {
    type: DataTypes.INTEGER,
    defaultValue: 5,
  },
  // Jingle: id Media bertipe audio yang diputar bersama item gambar ini
  audioId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    defaultValue: null,
  },
  // Urutan tayang di playlist (createdAt hanya akurat per detik, bisa seri)
  position: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
});
Playlist.belongsToMany(Media, { through: PlaylistMedia });
Media.belongsToMany(Playlist, { through: PlaylistMedia });
Playlist.hasMany(Device);
Device.belongsTo(Playlist);
// Teks berjalan (global, tampil di bar semua TV). Urutan tampil = urutan dibuat.
const Ticker = sequelize.define("Ticker", {
  text: { type: DataTypes.STRING(300), allowNull: false },
});

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  // 4. Inisialisasi socket.io
  cors: {
    origin: "*", // Izinkan koneksi dari mana saja
  },
});
const port = process.env.PORT || 3001;

app.use(cors({}));
app.use(express.json());
app.use("/public", express.static(path.join(__dirname, "..", "public")));

io.on("connection", (socket) => {
  // Kita tidak langsung menampilkan log di sini, tapi menunggu player "memperkenalkan diri"

  // 1. Saat player mengirim ID-nya
  socket.on("player:join", (deviceId) => {
    // Simpan deviceId ke dalam objek socket agar bisa kita gunakan nanti
    socket.deviceId = deviceId;

    // Tampilkan log yang lebih informatif
    console.log(
      `[CONNECT] Player '${deviceId}' terhubung (Socket ID: ${socket.id})`,
    );

    socket.join(deviceId);
  });

  // Listener untuk laporan error dari player
  socket.on("player:error", (errorData) => {
    const deviceId = socket.deviceId || "UNKNOWN";
    const logMessage = `[ERROR REPORT from ${deviceId}]: Gagal memuat ${errorData.url}`;

    // Tetap tampilkan di log PM2
    console.error(logMessage, errorData.errorMessage);

    // Kirim notifikasi ke Telegram
    sendTelegramNotification(logMessage);
  });

  // 2. Saat player terputus
  socket.on("disconnect", () => {
    // Gunakan ID yang sudah kita simpan untuk mengetahui siapa yang terputus
    if (socket.deviceId) {
      console.log(`[DISCONNECT] Player '${socket.deviceId}' terputus.`);
    } else {
      // Fallback jika player terputus sebelum sempat mengirim ID
      console.log(
        `[DISCONNECT] Player tanpa ID terputus (Socket ID: ${socket.id})`,
      );
    }
  });
});

function sendTelegramNotification(message) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    return console.log("Variabel Telegram belum diatur di .env");
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  axios
    .post(url, {
      chat_id: chatId,
      text: message,
    })
    .catch((err) => {
      console.error("Gagal mengirim notifikasi Telegram:", err.message);
    });
}

// server.js
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadPath = path.join(__dirname, "..", "public/uploads/");
    fs.mkdirSync(uploadPath, { recursive: true });
    cb(null, uploadPath);
  },
  // --- UBAH BAGIAN FILENAME INI ---
  filename: function (req, file, cb) {
    // 1. Ambil nama asli dan ekstensinya
    const originalName = file.originalname;
    const extension = path.extname(originalName); // Mengambil ekstensi (misal: .mp4, .jpg)
    const baseName = path.basename(originalName, extension); // Mengambil nama tanpa ekstensi

    // 2. Bersihkan nama file (ganti spasi, hapus karakter aneh)
    const safeBaseName = baseName
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .substring(0, 50); // Batasi panjang nama

    // 3. Gabungkan nama bersih + timestamp + ekstensi
    const finalFilename = `${safeBaseName}-${Date.now()}${extension}`;

    cb(null, finalFilename);
  },
  // --- AKHIR PERUBAHAN ---
});
// Jenis file yang boleh diunggah -> tipe media
const mediaTypeOf = (mimetype) => {
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype === "audio/mpeg" || mimetype === "audio/mp3") return "audio";
  return null;
};

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (mediaTypeOf(file.mimetype)) return cb(null, true);
    cb(new Error("Jenis file tidak didukung. Pakai gambar, video, atau mp3."));
  },
});

// === API ENDPOINTS ===

// ping
app.get("/api/ping", (req, res) => res.status(200).send("pong"));

// Auth
app.post("/api/login", async (req, res) => {
  const { username, password } = req.body;
  const user = await User.findOne({ where: { username } });
  if (!user) return res.status(401).json({ message: "User tidak ditemukan." });

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) return res.status(401).json({ message: "Password salah." });

  res.json({ success: true, message: "Login berhasil!" });
});

// Media
app.post(
  "/api/upload",
  (req, res, next) => {
    upload.single("mediafile")(req, res, (err) => {
      if (err) return res.status(400).json({ message: err.message });
      next();
    });
  },
  async (req, res) => {
    if (!req.file)
      return res
        .status(400)
        .json({ message: "Tidak ada file yang di-upload." });

    const newMedia = await Media.create({
      filename: req.file.filename,
      url: `${process.env.BASE_URL}/public/uploads/${req.file.filename}`,
      type: mediaTypeOf(req.file.mimetype),
    });
    res
      .status(201)
      .json({ message: "File berhasil di-upload!", file: newMedia });
  },
);

app.get("/api/media", async (req, res) => {
  try {
    const mediaItems = await Media.findAll({ order: [["createdAt", "DESC"]] });
    res.json(mediaItems);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil media" });
  }
});

// Playlist
app.post("/api/playlists", async (req, res) => {
  const { name } = req.body;
  const newPlaylist = await Playlist.create({ name });
  res.status(201).json(newPlaylist);
});

app.get("/api/playlists", async (req, res) => {
  const playlists = await Playlist.findAll({
    include: [{ model: Media }],
    order: [
      ["createdAt", "DESC"], // Urutkan playlist dari yang terbaru
      [Media, PlaylistMedia, "position", "ASC"],
      [Media, PlaylistMedia, "createdAt", "ASC"],
    ],
  });
  res.json(playlists);
});

// Menambahkan media ke playlist
app.post("/api/playlists/:playlistId/media", async (req, res) => {
  const { mediaId, duration } = req.body;
  const playlist = await Playlist.findByPk(req.params.playlistId);
  const media = await Media.findByPk(mediaId);

  if (!playlist || !media)
    return res.status(404).send("Playlist atau Media tidak ditemukan");

  await playlist.addMedia(media, { through: { duration: duration || 5 } });
  res.send("Media ditambahkan ke playlist");
});

app.put("/api/playlists/:id", async (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items))
      return res.status(400).json({ message: "items harus berupa daftar." });

    const playlist = await Playlist.findByPk(req.params.id);
    if (!playlist) return res.status(404).send("Playlist tidak ditemukan.");

    // Satu query untuk semua media (item dan jingle-nya)
    const ids = [
      ...new Set(items.flatMap((i) => [i.mediaId, i.audioId]).filter(Boolean)),
    ];
    const found = ids.length ? await Media.findAll({ where: { id: ids } }) : [];
    const byId = new Map(found.map((m) => [m.id, m]));

    const rows = [];
    const seen = new Set();
    for (const item of items) {
      const media = byId.get(item.mediaId);
      // audio bukan item playlist; satu media hanya boleh sekali per playlist
      if (!media || media.type === "audio" || seen.has(media.id)) continue;
      seen.add(media.id);

      // Jingle hanya untuk item gambar
      const audio = media.type === "image" ? byId.get(item.audioId) : null;
      const sec = parseInt(item.duration, 10);

      rows.push({
        media,
        through: {
          duration: sec >= 1 ? Math.min(sec, 600) : 10,
          audioId: audio && audio.type === "audio" ? audio.id : null,
          position: rows.length,
        },
      });
    }

    // Semua-atau-tidak-sama-sekali: gagal di tengah tidak merusak playlist
    await sequelize.transaction(async (t) => {
      await playlist.setMedia([], { transaction: t });
      for (const row of rows) {
        await playlist.addMedia(row.media, {
          through: row.through,
          transaction: t,
        });
      }
    });

    // Kirim perintah 'playlist:updated' ke setiap device yang memakai playlist ini
    const devicesToUpdate = await Device.findAll({
      where: { PlaylistId: req.params.id },
    });
    devicesToUpdate.forEach((device) => {
      console.log(`Mengirim sinyal update ke room: ${device.deviceId}`);
      io.to(device.deviceId).emit("playlist:updated");
    });

    res.json({ message: "Playlist berhasil diperbarui." });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Gagal memperbarui playlist", error: error.message });
  }
});

app.delete("/api/media/:id", async (req, res) => {
  const idFromUrl = req.params.id;
  try {
    const media = await Media.findByPk(req.params.id);

    if (!media) {
      return res.status(404).send("Media tidak ditemukan.");
    }
    // Hapus file fisik dari folder /public/uploads
    const filePath = path.join(__dirname, "public", "uploads", media.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Jingle yang dihapus: lepas dari item playlist yang memakainya
    if (media.type === "audio") {
      await PlaylistMedia.update(
        { audioId: null },
        { where: { audioId: media.id } },
      );
    }

    // Hapus record dari database
    await media.destroy();
    res.send("Media berhasil dihapus.");
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus media.", error });
  }
});

// MENGHAPUS PLAYLIST
app.delete("/api/playlists/:id", async (req, res) => {
  try {
    const playlist = await Playlist.findByPk(req.params.id);
    if (!playlist) return res.status(404).send("Playlist tidak ditemukan.");

    await playlist.destroy();
    res.send("Playlist berhasil dihapus.");
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus playlist.", error });
  }
});

// MENGHAPUS ITEM DARI DALAM PLAYLIST
app.delete("/api/playlists/:playlistId/media/:mediaId", async (req, res) => {
  try {
    const playlist = await Playlist.findByPk(req.params.playlistId);
    const media = await Media.findByPk(req.params.mediaId);

    if (!playlist || !media)
      return res.status(404).send("Playlist atau Media tidak ditemukan");

    await playlist.removeMedia(media); // Sequelize otomatis menghapus asosiasi
    res.send("Item berhasil dihapus dari playlist.");
  } catch (error) {
    res
      .status(500)
      .json({ message: "Gagal menghapus item dari playlist.", error });
  }
});

// Mendaftarkan perangkat baru
app.post("/api/devices", async (req, res) => {
  try {
    const { name, deviceId } = req.body;
    const newDevice = await Device.create({ name, deviceId });
    res.status(201).json(newDevice);
  } catch (error) {
    res.status(500).json({ message: "Gagal mendaftarkan perangkat", error });
  }
});

// Mengambil semua perangkat
app.get("/api/devices", async (req, res) => {
  try {
    const devices = await Device.findAll({ include: Playlist });
    res.json(devices);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data perangkat" });
  }
});

// Menugaskan playlist ke perangkat
app.put("/api/devices/:id/assign", async (req, res) => {
  try {
    const { playlistId } = req.body;
    const device = await Device.findByPk(req.params.id);
    if (!device) return res.status(404).send("Perangkat tidak ditemukan");

    device.PlaylistId = playlistId || null;
    await device.save();

    // --- TAMBAHAN LOGIKA SOCKET.IO ---
    // Kirim perintah 'playlist:updated' ke device yang baru saja diubah.
    console.log(
      `Menugaskan playlist, mengirim sinyal update ke room: ${device.deviceId}`,
    );
    io.to(device.deviceId).emit("playlist:updated");
    // -------------------------------

    res.json(device);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Gagal menugaskan playlist", error: error.message });
  }
});

// Mengatur arah pasang TV (sisi atas TV menghadap kiri/kanan) -> sisi bar di player
app.put("/api/devices/:id/orientation", async (req, res) => {
  try {
    const { orientation } = req.body;
    if (orientation !== null && !["left", "right"].includes(orientation)) {
      return res
        .status(400)
        .json({ message: "orientation harus 'left', 'right', atau null." });
    }
    const device = await Device.findByPk(req.params.id);
    if (!device) return res.status(404).send("Perangkat tidak ditemukan");

    device.orientation = orientation;
    await device.save();

    // Player memuat ulang lewat handler 'playlist:updated' yang sudah ada
    io.to(device.deviceId).emit("playlist:updated");

    res.json(device);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Gagal menyimpan arah TV", error: error.message });
  }
});

// Saklar suara per TV (jingle + suara video). Default mati.
app.put("/api/devices/:id/sound", async (req, res) => {
  try {
    const { soundEnabled } = req.body;
    if (typeof soundEnabled !== "boolean") {
      return res
        .status(400)
        .json({ message: "soundEnabled harus true atau false." });
    }
    const device = await Device.findByPk(req.params.id);
    if (!device) return res.status(404).send("Perangkat tidak ditemukan");

    device.soundEnabled = soundEnabled;
    await device.save();

    // Player memuat ulang lewat handler 'playlist:updated' yang sudah ada
    io.to(device.deviceId).emit("playlist:updated");

    res.json(device);
  } catch (error) {
    res.status(500).json({
      message: "Gagal menyimpan pengaturan suara",
      error: error.message,
    });
  }
});

// API KUNCI UNTUK PLAYER DI TV
app.get("/api/player/:deviceId", async (req, res) => {
  try {
    const device = await Device.findOne({
      where: { deviceId: req.params.deviceId },
      include: {
        model: Playlist,
        include: [
          {
            model: Media,
            through: {
              attributes: ["duration", "audioId", "position"],
            },
          },
        ],
      },
      order: [
        [Playlist, Media, PlaylistMedia, "position", "ASC"],
        [Playlist, Media, PlaylistMedia, "createdAt", "ASC"],
      ],
    });

    if (!device || !device.Playlist) {
      return res
        .status(404)
        .json({ message: "Tidak ada playlist yang ditugaskan." });
    }
    const playlist = device.Playlist.toJSON();

    // Jingle hanya dikirim ke TV yang suaranya aktif (hemat bandwidth TV lain)
    if (device.soundEnabled) {
      const audioIds = [
        ...new Set(
          playlist.Media.map((m) => m.PlaylistMedia?.audioId).filter(Boolean),
        ),
      ];
      const audios = audioIds.length
        ? await Media.findAll({ where: { id: audioIds, type: "audio" } })
        : [];
      const urlById = new Map(audios.map((a) => [a.id, a.url]));
      playlist.Media.forEach((m) => {
        m.audioUrl = urlById.get(m.PlaylistMedia?.audioId) ?? null;
      });
    }

    // Mengembalikan playlist + arah pasang TV (bingkai) + status suara
    res.json({
      ...playlist,
      orientation: device.orientation,
      soundEnabled: device.soundEnabled,
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data untuk player." });
  }
});

app.delete("/api/devices/:id", async (req, res) => {
  try {
    const device = await Device.findByPk(req.params.id);
    if (!device) {
      return res.status(404).send("Perangkat tidak ditemukan.");
    }
    await device.destroy();
    res.status(200).send("Perangkat berhasil dihapus.");
  } catch (error) {
    res
      .status(500)
      .json({ message: "Gagal menghapus perangkat", error: error.message });
  }
});

app.put("/api/devices/heartbeat/:deviceId", async (req, res) => {
  try {
    const device = await Device.findOne({
      where: { deviceId: req.params.deviceId },
    });
    if (device) {
      device.lastSeen = new Date(); // Update waktu 'lastSeen' ke waktu sekarang
      await device.save();
      res.status(200).send("Heartbeat received");
    } else {
      res.status(404).send("Device not found");
    }
  } catch (error) {
    res.status(500).json({ message: "Heartbeat failed", error: error.message });
  }
});

// === TEKS BERJALAN (global) ===
const TICKER_MAX = 300;

app.get("/api/ticker", async (req, res) => {
  try {
    const items = await Ticker.findAll({
      order: [
        ["createdAt", "ASC"],
        ["id", "ASC"],
      ],
    });
    res.json(items);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil teks berjalan" });
  }
});

app.post("/api/ticker", async (req, res) => {
  try {
    const text = String(req.body.text ?? "").trim();
    if (!text || text.length > TICKER_MAX) {
      return res.status(400).json({
        message: `Teks wajib diisi, maksimal ${TICKER_MAX} karakter.`,
      });
    }
    const item = await Ticker.create({ text });
    io.emit("ticker:updated"); // semua player memuat ulang teks
    res.status(201).json(item);
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan teks berjalan" });
  }
});

app.put("/api/ticker/:id", async (req, res) => {
  try {
    const text = String(req.body.text ?? "").trim();
    if (!text || text.length > TICKER_MAX) {
      return res.status(400).json({
        message: `Teks wajib diisi, maksimal ${TICKER_MAX} karakter.`,
      });
    }
    const item = await Ticker.findByPk(req.params.id);
    if (!item) return res.status(404).json({ message: "Teks tidak ditemukan" });
    item.text = text;
    await item.save();
    io.emit("ticker:updated");
    res.json(item);
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan teks berjalan" });
  }
});

app.delete("/api/ticker/:id", async (req, res) => {
  try {
    const item = await Ticker.findByPk(req.params.id);
    if (!item) return res.status(404).json({ message: "Teks tidak ditemukan" });
    await item.destroy();
    io.emit("ticker:updated");
    res.status(200).send("Teks berhasil dihapus.");
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus teks berjalan" });
  }
});

// === SINKRONISASI DATABASE & JALANKAN SERVER ===
sequelize.sync().then(() => {
  // tanpa alter
  console.log("Database & tabel berhasil disinkronkan.");
  server.listen(port, () => {
    console.log(`Server berjalan di http://localhost:${port}`);
  });
});
