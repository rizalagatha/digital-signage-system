import React, { useEffect, useState } from "react";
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

// Bar bawah (menurut orang yang melihat TV yang dimiringkan). Di sinyal landscape
// bar ini berdiri di tepi kiri/kanan, dan isinya diputar 90° supaya terbaca tegak.
// orientation = sisi atas TV (yang aslinya atas) kini menghadap 'left' atau 'right'.
function SignageBar({ orientation }) {
  const clock = useClock();
  return (
    <div className={`signage-bar signage-bar--${orientation}`}>
      <div className="signage-bar__inner">
        <span className="signage-bar__label">Info HO</span>
        {/* Slot teks berjalan (tahap berikutnya) */}
        <div className="signage-bar__ticker" />
        <time className="signage-bar__clock">{clock}</time>
      </div>
    </div>
  );
}

export default SignageBar;
