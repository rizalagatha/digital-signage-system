import React, { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import withReactContent from "sweetalert2-react-content";
import LoadingSpinner from "../components/LoadingSpinner";
import "./DeviceManager.css";

const MySwal = withReactContent(Swal);
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const MAX_LEN = 300;

function TickerManager() {
  const [items, setItems] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchItems = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/ticker`);
      if (!res.ok) throw new Error();
      setItems(await res.json());
    } catch {
      toast.error("Gagal memuat teks berjalan.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // Dialog tambah / ubah. Mengembalikan teks, atau undefined kalau dibatalkan.
  const askText = async (title, initial = "") => {
    const result = await MySwal.fire({
      title,
      input: "textarea",
      inputValue: initial,
      inputAttributes: { maxlength: MAX_LEN, rows: 4 },
      inputPlaceholder: "Contoh: Wajib terima invoice setiap transaksi",
      showCancelButton: true,
      confirmButtonText: "Simpan",
      cancelButtonText: "Batal",
      preConfirm: (value) => {
        const text = (value || "").trim();
        if (!text) {
          Swal.showValidationMessage("Teks tidak boleh kosong");
          return false;
        }
        return text;
      },
    });
    return result.isConfirmed ? result.value : undefined;
  };

  const save = async (url, method, text) => {
    try {
      const res = await fetch(`${API_BASE_URL}${url}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error();
      toast.success("Teks tersimpan. TV akan memperbarui otomatis.");
      await fetchItems();
    } catch {
      toast.error("Gagal menyimpan teks.");
    }
  };

  const handleAdd = async () => {
    const text = await askText("Tambah teks berjalan");
    if (text) save("/api/ticker", "POST", text);
  };

  const handleEdit = async (item) => {
    const text = await askText("Ubah teks berjalan", item.text);
    if (text && text !== item.text) save(`/api/ticker/${item.id}`, "PUT", text);
  };

  const handleDelete = async (item) => {
    const result = await MySwal.fire({
      title: "Hapus teks ini?",
      text: item.text,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#b71c1c",
      cancelButtonColor: "#6f6663",
      confirmButtonText: "Ya, hapus!",
      cancelButtonText: "Batal",
    });
    if (!result.isConfirmed) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/ticker/${item.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      toast.info("Teks dihapus.");
      await fetchItems();
    } catch {
      toast.error("Gagal menghapus teks.");
    }
  };

  if (isLoading) return <LoadingSpinner />;

  return (
    <div className="device-manager-container">
      <div className="page-header">
        <h1>Teks Berjalan</h1>
        <button onClick={handleAdd} className="add-device-btn">
          + Tambah Teks
        </button>
      </div>

      <div className="card">
        <div className="card-header">
          <h2>Daftar Teks ({items.length})</h2>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th style={{ width: "60px" }}>No</th>
                <th>Teks</th>
                <th style={{ width: "160px", textAlign: "center" }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ textAlign: "center" }}>
                    Belum ada teks. Klik "Tambah Teks" untuk mulai.
                  </td>
                </tr>
              )}
              {items.map((item, i) => (
                <tr key={item.id}>
                  <td>{i + 1}</td>
                  <td>{item.text}</td>
                  <td style={{ textAlign: "center" }}>
                    <button
                      onClick={() => handleEdit(item)}
                      className="delete-btn"
                      title="Ubah"
                    >
                      <span className="i i-edit" aria-hidden="true" />
                    </button>
                    <button
                      onClick={() => handleDelete(item)}
                      className="delete-btn"
                      title="Hapus"
                    >
                      <span className="i i-trash" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default TickerManager;
