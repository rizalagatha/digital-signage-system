import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

// Sisipkan kredensial admin (Basic Auth nginx) ke setiap request tulis ke /api/.
// Kredensial disimpan saat login (lihat LoginPage). Request baca & TV tidak terpengaruh.
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const auth = localStorage.getItem("adminAuth");
  const url = typeof input === "string" ? input : input.url;
  const method = (init.method || "GET").toUpperCase();
  const perluAuth =
    auth &&
    method !== "GET" &&
    method !== "HEAD" &&
    url.includes("/api/") &&
    !url.endsWith("/api/login");

  if (!perluAuth) return nativeFetch(input, init);

  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", auth);

  return nativeFetch(input, { ...init, headers }).then((res) => {
    // Kredensial ditolak (password diganti / akun dihapus): paksa login ulang
    if (res.status === 401) {
      localStorage.removeItem("adminAuth");
      localStorage.removeItem("isLoggedIn");
      window.location.assign("/login");
    }
    return res;
  });
};

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
