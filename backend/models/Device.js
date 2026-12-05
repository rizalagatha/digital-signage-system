const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const Device = sequelize.define("Device", {
  // Nama yang mudah dikenali untuk perangkat, misal: "TV Pintu Masuk Toko A"
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  // ID unik yang akan digunakan oleh aplikasi player di TV untuk identifikasi
  // Contoh: "TV-STORE-A-01"
  deviceId: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  lastSeen: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  // Arah pasang TV: sisi atas TV (yang aslinya atas) kini menghadap ke 'left' atau 'right'.
  // null = belum diatur -> player tampil tanpa bingkai.
  orientation: {
    type: DataTypes.ENUM("left", "right"),
    allowNull: true,
    defaultValue: null,
  },

  // Suara aktif per TV (jingle + suara video). Default mati: TV berdekatan yang
  // sama-sama bersuara akan tumpang tindih karena pemutarannya tidak sinkron.
  soundEnabled: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
});

module.exports = Device;
