import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/manrope";
import "./SignageBar.css";

const pad = (n) => String(n).padStart(2, "0");
const formatClock = (d) => `${pad(d.getHours())}.${pad(d.getMinutes())}`; // HH.mm

function useClock() {
  const [text, setText] = useState(() => formatClock(new Date()));
  useEffect(() => {
    const id = setInterval(() => setText(formatClock(new Date())), 10000);
    return () => clearInterval(id);
  }, []);
  return text;
}

const SPEED_VH_PER_SEC = 9; // kecepatan tetap, tidak tergantung panjang teks
const ROTATE_MS = 8000; // fallback reduced-motion: ganti pesan tiap 8 detik

function useReducedMotion() {
  const [reduced, setReduced] = useState(
    () =>
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

// Satu grup = semua pesan berurutan dengan penanda merah di antaranya.
function TickerGroup({ messages, groupRef }) {
  return (
    <div className="signage-ticker__group" ref={groupRef}>
      {messages.map((m, i) => (
        <span className="signage-ticker__item" key={i}>
          {m}
          <i className="signage-ticker__dot" aria-hidden="true" />
        </span>
      ))}
    </div>
  );
}

// Teks bergulir tanpa jeda dengan kecepatan konstan. Grup diulang agar track
// selalu lebih lebar dari slot; animasi bergeser tepat satu "separuh" lalu loop.
function Ticker({ messages }) {
  const slotRef = useRef(null);
  const groupRef = useRef(null);
  const [copies, setCopies] = useState(1);
  const [shift, setShift] = useState(0);
  const reduced = useReducedMotion();
  const [idx, setIdx] = useState(0);
  const key = messages.join("\u0000");

  useLayoutEffect(() => {
    if (reduced || !messages.length) return;
    const measure = () => {
      const slot = slotRef.current?.clientWidth || 0;
      const group = groupRef.current?.offsetWidth || 0;
      if (!slot || !group) return;
      const n = Math.max(1, Math.ceil(slot / group));
      setCopies(n);
      setShift(group * n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(slotRef.current);
    return () => ro.disconnect();
  }, [key, reduced, messages.length]);

  useEffect(() => {
    if (!reduced || messages.length < 2) return;
    const id = setInterval(
      () => setIdx((i) => (i + 1) % messages.length),
      ROTATE_MS,
    );
    return () => clearInterval(id);
  }, [reduced, messages.length]);

  if (!messages.length) return <div className="signage-bar__ticker" />;

  if (reduced) {
    return (
      <div className="signage-bar__ticker" ref={slotRef}>
        <span className="signage-ticker__static">
          {messages[idx % messages.length]}
        </span>
      </div>
    );
  }

  const duration = shift
    ? shift / (window.innerHeight * (SPEED_VH_PER_SEC / 100))
    : 0;
  const half = Array.from({ length: copies }, (_, i) => (
    <TickerGroup
      key={i}
      messages={messages}
      groupRef={i === 0 ? groupRef : undefined}
    />
  ));
  return (
    <div className="signage-bar__ticker" ref={slotRef}>
      <div
        className="signage-ticker__track"
        key={key}
        style={{
          "--shift": `${shift}px`,
          animationDuration: `${duration}s`,
          visibility: shift ? "visible" : "hidden",
        }}
      >
        {half}
        {half.map((g, i) =>
          React.cloneElement(g, { key: `b${i}`, groupRef: undefined }),
        )}
      </div>
    </div>
  );
}

// Bar bawah (menurut orang yang melihat TV yang dimiringkan). Di sinyal landscape
// bar ini berdiri di tepi kiri/kanan, dan isinya diputar 90° supaya terbaca tegak.
// orientation = sisi atas TV (yang aslinya atas) kini menghadap 'left' atau 'right'.
function SignageBar({ orientation, messages = [] }) {
  const clock = useClock();
  return (
    <div className={`signage-bar signage-bar--${orientation}`}>
      <div className="signage-bar__inner">
        <span className="signage-bar__label">Info HO</span>
        <Ticker messages={messages} />
        <time className="signage-bar__clock">{clock}</time>
      </div>
    </div>
  );
}

export default SignageBar;
