import { useEffect, useRef, useState } from "react";
import { api } from "./Api";
import { msg } from "./Errors";

// ---- game rules: must stay the SAME as in backend games.js ----
const BALLS = 6;
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function durations(seed) {
  const r = rng(seed);
  return Array.from({ length: BALLS }, (_, i) => Math.round(1100 - i * 60 - r() * 150));
}
function runsFor(tap, dur) {
  if (tap === null || tap === undefined) return 0;
  const err = Math.abs(tap - dur);
  if (err <= 70) return 6;
  if (err <= 130) return 4;
  if (err <= 200) return 2;
  if (err <= 300) return 1;
  return 0;
}

const GAP_MS = 600; // pause before each ball
const GRACE_MS = 400; // the ball is still "live" this long after reaching the bat
const W = 300;
const H = 380;
const BAT_Y = 310;

const LABEL = { 6: "ছক্কা! 🔥", 4: "চার! 💥", 2: "দুই রান", 1: "এক রান", 0: "মিস 😅" };

export default function GamePage({ refresh }) {
  const [info, setInfo] = useState(null);
  const [phase, setPhase] = useState("idle"); // idle | playing | saving | result
  const [err, setErr] = useState("");
  const [ballNo, setBallNo] = useState(0);
  const [live, setLive] = useState([]); // runs per ball while playing
  const [flash, setFlash] = useState("");
  const [result, setResult] = useState(null);

  const canvasRef = useRef(null);
  const run = useRef({ cancelled: false });

  const loadInfo = () =>
    api("/games/info")
      .then(setInfo)
      .catch((e) => setErr(msg(e)));

  useEffect(() => {
    loadInfo();
    return () => {
      run.current.cancelled = true; // stop the loop if the user leaves the page
    };
  }, []);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function draw(p, showBall) {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== W * dpr) {
      c.width = W * dpr;
      c.height = H * dpr;
    }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    // pitch
    g.fillStyle = "#c9a96b";
    g.beginPath();
    g.moveTo(W / 2 - 38, 10);
    g.lineTo(W / 2 + 38, 10);
    g.lineTo(W / 2 + 90, H - 10);
    g.lineTo(W / 2 - 90, H - 10);
    g.closePath();
    g.fill();

    // bat zone
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(W / 2, BAT_Y, 46, 14, 0, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "#6b4a1e";
    g.fillRect(W / 2 - 5, BAT_Y + 14, 10, 46);

    if (showBall) {
      const y = 30 + p * (BAT_Y - 30);
      const r = 5 + 11 * Math.min(p, 1.1);
      g.fillStyle = "#c62828";
      g.beginPath();
      g.arc(W / 2, Math.min(y, H - 14), r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(W / 2, Math.min(y, H - 14), r * 0.65, 0.4, 2.2);
      g.stroke();
    }
  }

  async function start() {
    setErr("");
    setResult(null);
    setLive([]);
    setFlash("");
    let round;
    try {
      round = await api("/games/start", { method: "POST" });
    } catch (e) {
      setErr(msg(e));
      loadInfo();
      return;
    }

    const durs = durations(round.seed);
    const taps = [];
    const token = { cancelled: false, tapped: false, t0: 0, offset: null };
    run.current = token;
    setPhase("playing");
    draw(0, false);

    for (let i = 0; i < BALLS; i++) {
      if (token.cancelled) return;
      setBallNo(i + 1);
      setFlash("তৈরি হও…");
      draw(0, false);
      await sleep(GAP_MS);
      if (token.cancelled) return;

      setFlash("");
      token.tapped = false;
      token.offset = null;
      token.t0 = performance.now();
      const total = durs[i] + GRACE_MS;

      // animate this ball
      await new Promise((resolve) => {
        const tick = () => {
          if (token.cancelled) return resolve();
          const el = performance.now() - token.t0;
          draw(el / durs[i], true);
          if (el < total) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      if (token.cancelled) return;

      const off = token.offset; // null if the user never tapped
      taps.push(off);
      const r = runsFor(off, durs[i]);
      setLive((l) => [...l, r]);
      setFlash(LABEL[r]);
      draw(0, false);
      await sleep(550);
    }

    // send the taps; the server replays the round and gives the points
    setPhase("saving");
    setFlash("");
    try {
      const out = await api("/games/finish", {
        method: "POST",
        body: JSON.stringify({ roundId: round.roundId, taps }),
      });
      setResult(out);
      refresh?.();
    } catch (e) {
      setErr(msg(e));
    }
    setPhase("result");
    loadInfo();
  }

  // the user hits the bat (tap anywhere on the pitch or the button)
  function hit() {
    const t = run.current;
    if (phase !== "playing" || !t.t0 || t.tapped) return;
    const off = performance.now() - t.t0;
    // taps made before the ball is released are ignored
    if (off < 0) return;
    t.tapped = true;
    t.offset = Math.round(off);
  }

  const left = info?.left ?? 0;

  return (
    <div>
      <h2>🏏 ছক্কা মারো</h2>
      <p className="hint">
        বল ব্যাটের বৃত্তে পৌঁছানোর ঠিক সময়ে ট্যাপ করুন। ৬ বলে সর্বোচ্চ ৩৬ রান, প্রতি রানে {info?.pointsPerRun ?? 1} পয়েন্ট।
      </p>

      {phase === "idle" || phase === "result" ? (
        <>
          {err && <div className="card bad">{err}</div>}

          {result && (
            <div className="card center">
              <div style={{ fontSize: 34, fontWeight: 700 }}>{result.runs} রান</div>
              <div className="row" style={{ justifyContent: "center", flexWrap: "wrap" }}>
                {result.per.map((r, i) => (
                  <span key={i} className="chip">
                    {r}
                  </span>
                ))}
              </div>
              <p>
                {result.points > 0 ? (
                  <b>+{result.points} পয়েন্ট পেয়েছেন 🎉</b>
                ) : (
                  <span className="hint">এবার কোনো পয়েন্ট নেই, আবার চেষ্টা করুন</span>
                )}
              </p>
            </div>
          )}

          <div className="card">
            <div className="row between">
              <span>আজ বাকি রাউন্ড</span>
              <b>
                {left} / {info?.dailyRounds ?? "-"}
              </b>
            </div>
            <div className="row between gap">
              <span>আজকের মোট রান</span>
              <b>{info?.todayRuns ?? 0}</b>
            </div>
            <button className="btn gap" disabled={left <= 0 || !info} onClick={start}>
              {left <= 0 ? "আজকের রাউন্ড শেষ, কাল আসুন" : result ? "আবার খেলুন" : "খেলা শুরু করুন"}
            </button>
          </div>

          <h3>🏆 আজকের সেরারা</h3>
          <div className="card">
            {info?.top?.length ? (
              info.top.map((t) => (
                <div key={t.rank} className="row between" style={{ padding: "4px 0", fontWeight: t.me ? 700 : 400 }}>
                  <span>
                    {t.rank}. {t.name}
                    {t.me ? " (আপনি)" : ""}
                  </span>
                  <span>{t.runs} রান</span>
                </div>
              ))
            ) : (
              <p className="hint">আজ এখনো কেউ খেলেনি। আপনিই প্রথম হন!</p>
            )}
          </div>
        </>
      ) : (
        <div className="card center" style={{ padding: 8 }}>
          <div className="row between" style={{ padding: "4px 8px" }}>
            <span>
              বল {ballNo}/{BALLS}
            </span>
            <span>{live.reduce((s, r) => s + r, 0)} রান</span>
          </div>

          <div
            onPointerDown={hit}
            style={{ position: "relative", touchAction: "manipulation", userSelect: "none" }}
          >
            <canvas ref={canvasRef} style={{ width: W, height: H, maxWidth: "100%" }} />
            {flash && (
              <div
                style={{
                  position: "absolute",
                  top: 150,
                  left: 0,
                  right: 0,
                  fontSize: 26,
                  fontWeight: 700,
                  textShadow: "0 1px 4px rgba(0,0,0,.5)",
                  color: "#fff",
                }}
              >
                {flash}
              </div>
            )}
          </div>

          {phase === "playing" && (
            <button className="btn gap" onPointerDown={hit}>
              মারো! 🏏
            </button>
          )}
          {phase === "saving" && <p className="hint">ফলাফল যাচাই হচ্ছে…</p>}
        </div>
      )}

      <p className="hint small gap">বিনোদনমূলক গেম। দিনে সর্বোচ্চ {info?.dailyRounds ?? 5} রাউন্ড।</p>
    </div>
  );
}