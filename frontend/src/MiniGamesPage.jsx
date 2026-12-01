import { useEffect, useState } from "react";
import { api } from "./Api";
import { msg } from "./Errors";

const GAMES = [
  { id: "head_tail", title: "Head or Tail", subtitle: "কয়েন টস", icon: "🪙", color: "#d8a23a" },
  { id: "dice", title: "Roll the Dice", subtitle: "পাশা ঘোরাও", icon: "🎲", color: "#4b9b80" },
  { id: "higher_lower", title: "Higher or Lower", subtitle: "কার্ড অনুমান", icon: "🃏", color: "#8b75bd" },
  { id: "color_pick", title: "Color Pick", subtitle: "রং বেছে নাও", icon: "🎨", color: "#d16c75" },
  { id: "find_ball", title: "Find the Ball", subtitle: "বল খুঁজে বের করো", icon: "🥎", color: "#4d8bc5" },
  { id: "rock_paper_scissors", title: "Rock Paper Scissors", subtitle: "পাথর কাগজ কাঁচি", icon: "✊", color: "#8b8e98" },
];
const OPTIONS = {
  head_tail: [["heads", "Head"], ["tails", "Tail"]],
  dice: Array.from({ length: 6 }, (_, i) => [String(i + 1), String(i + 1)]),
  higher_lower: [["higher", "Higher ↑"], ["lower", "Lower ↓"], ["same", "Same"]],
  color_pick: [["red", "লাল"], ["black", "কালো"]],
  find_ball: [["1", "কাপ ১"], ["2", "কাপ ২"], ["3", "কাপ ৩"]],
  rock_paper_scissors: [["rock", "✊ পাথর"], ["paper", "✋ কাগজ"], ["scissors", "✌️ কাঁচি"]],
};
const CHOICE_LABELS = {
  heads: "Head", tails: "Tail", higher: "Higher", lower: "Lower", same: "Same",
  red: "লাল", black: "কালো", rock: "পাথর", paper: "কাগজ", scissors: "কাঁচি",
};
const cardLabel = (n) => ({ 11: "J", 12: "Q", 13: "K", 14: "A" }[n] || String(n));

const DICE_FACES = [
  { value: 1, dots: [5] },
  { value: 2, dots: [1, 9] },
  { value: 3, dots: [1, 5, 9] },
  { value: 4, dots: [1, 3, 7, 9] },
  { value: 5, dots: [1, 3, 5, 7, 9] },
  { value: 6, dots: [1, 3, 4, 6, 7, 9] },
];

function DiceFace({ value, side }) {
  const face = DICE_FACES[value - 1];
  return <div className={`mg-dice-face ${side}`} aria-label={`Dice face ${value}`}>
    {Array.from({ length: 9 }, (_, i) => <i key={i} className={face.dots.includes(i + 1) ? "pip" : ""} />)}
  </div>;
}

function DiceCube() {
  return <div className="mg-dice-cube">
    <DiceFace value={1} side="front" />
    <DiceFace value={6} side="back" />
    <DiceFace value={3} side="right" />
    <DiceFace value={4} side="left" />
    <DiceFace value={2} side="top" />
    <DiceFace value={5} side="bottom" />
  </div>;
}

function RevealAnimation({ game }) {
  if (game === "head_tail") return <div className="mg-reveal-stage"><div className="mg-coin-stage spinning"><div className="mg-coin-3d"><span className="coin-face coin-head">H<small>HEAD</small></span><span className="coin-face coin-tail">T<small>TAIL</small></span></div></div><b>কয়েন টস হচ্ছে…</b><small>দেখি কোন দিক ওঠে!</small></div>;
  if (game === "dice") return <div className="mg-reveal-stage"><div className="mg-dice-scene rolling"><DiceCube /></div><b>পাশা গড়াচ্ছে…</b><small>ছয়টি পাশা ঘুরে ফলাফল নির্ধারণ করছে</small></div>;
  if (game === "higher_lower") return <div className="mg-reveal-stage"><div className="mg-card-flipping">🂠</div><b>নতুন কার্ড উল্টানো হচ্ছে…</b></div>;
  if (game === "color_pick") return <div className="mg-reveal-stage"><div className="mg-color-spinning">🔴 ⚫</div><b>রং প্রকাশ হচ্ছে…</b></div>;
  if (game === "find_ball") return <div className="mg-reveal-stage"><div className="mg-cups-shuffling">🥤　🥤　🥤</div><b>কাপগুলো মিশানো হচ্ছে…</b></div>;
  return <div className="mg-reveal-stage"><div className="mg-rps-reveal">✊　✋　✌️</div><b>চাল প্রকাশ হচ্ছে…</b></div>;
}

function ResultVisual({ game, result }) {
  if (game === "head_tail") {
    const isHead = result.outcome === "Head";
    return <div className={`mg-coin-stage landed ${isHead ? "land-head" : "land-tail"}`}>
      <div className="mg-coin-3d"><span className="coin-face coin-head">H<small>HEAD</small></span><span className="coin-face coin-tail">T<small>TAIL</small></span></div>
    </div>;
  }
  if (game === "dice") {
    return <div className="mg-dice-result-wrap"><div className={`mg-dice-scene show-${Number(result.outcome)}`}><DiceCube /></div><b>পাশায় উঠেছে {result.outcome}!</b></div>;
  }
  if (game === "higher_lower") {
    return <div className="mg-reveal-card">{result.outcome}</div>;
  }
  if (game === "color_pick") {
    return <div className={`mg-reveal-color ${result.outcome === "লাল" ? "red" : "black"}`}>{result.outcome}</div>;
  }
  if (game === "find_ball") {
    const foundCup = Number(result.outcome.match(/\d+/)?.[0]);
    return <div className="mg-reveal-cups">{[1, 2, 3].map((cup) => <span key={cup} className={cup === foundCup ? "found" : ""}>{cup === foundCup ? "🥎" : "🥤"}<small>কাপ {cup}</small></span>)}</div>;
  }
  return <div className="mg-reveal-rps">{CHOICE_LABELS[result.outcome] || result.outcome}</div>;
}

export default function MiniGamesPage({ refresh }) {
  const [info, setInfo] = useState(null);
  const [selected, setSelected] = useState(null);
  const [round, setRound] = useState(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState("");

  async function loadInfo() {
    try { setInfo(await api("/mini-games/info")); }
    catch (e) { setError(msg(e)); }
  }
  useEffect(() => { loadInfo(); }, []);

  async function start(gameId) {
    setBusy(true); setError(""); setResult(null); setChoice("");
    try {
      const data = await api("/mini-games/start", {
        method: "POST",
        body: JSON.stringify({ game: gameId, mode: "paid" }),
      });
      setRound({ ...data, game: gameId });
      setSelected(gameId);
      await loadInfo();
      refresh?.();
    } catch (e) {
      setSelected(null);
      setRound(null);
      setError(e.code === "ad_provider_not_configured" ? "বিজ্ঞাপন ব্যবস্থা এখনো সংযুক্ত হয়নি" : msg(e));
    } finally { setBusy(false); }
  }

  async function finish(value) {
    if (!round || busy || result) return;
    setChoice(value); setBusy(true); setRevealing(true); setError("");
    try {
      const data = await api("/mini-games/finish", {
        method: "POST",
        body: JSON.stringify({ roundId: round.roundId, choice: value }),
      });
      await new Promise((resolve) => setTimeout(resolve, 1800));
      setResult(data);
      await loadInfo();
      refresh?.();
    } catch (e) { setError(msg(e)); }
    finally { setRevealing(false); setBusy(false); }
  }

  function backToGames() {
    setRound(null); setSelected(null); setResult(null); setChoice(""); setError("");
  }

  const game = GAMES.find((g) => g.id === selected);
  const options = selected ? OPTIONS[selected] : [];
  const openingCard = round?.game === "higher_lower" ? cardLabel(round.firstCard) : null;

  return (
    <div className="mini-games">
      <div className="mg-head">
        <div>
          <div className="mg-eyebrow">PLAY • PREDIX</div>
          <h2>Mini Games</h2>
          <p className="hint">খেলো, জিতো, Tokens অর্জন করো</p>
        </div>
        <div className="mg-wallet"><span>🪙</span><b>{info?.tokens ?? "—"}</b><small>Tokens</small></div>
      </div>

      <div className="mg-balance">
        <div><span>⭐</span><div><small>তোমার Points</small><b>{info?.points ?? "—"}</b></div></div>
        <div><span>🎟️</span><div><small>প্রতি গেম Entry</small><b>{info?.entryFee ?? 100} Points</b></div></div>
      </div>

      <div className="mg-ad-strip">
        <div><b>আজকের Free Play</b><small>Rewarded Ad দেখে ২টি গেম</small></div>
        <strong>{info?.freeAdPlaysLeft ?? 2}/2</strong>
      </div>
      <p className="mg-ad-note">বিজ্ঞাপন দেখে খেলার সুবিধা শিগগিরই চালু হবে। আপাতত Points দিয়ে খেলতে পারো।</p>

      {error && <div className="card bad">{error}</div>}

      {selected && game ? (
        <section className="mg-play mg-play-premium">
          {!result && <button className="mg-back" disabled={busy} onClick={backToGames}>← সব গেম</button>}
          <div className="mg-game-topline"><span className="mg-game-icon" style={{ background: game.color }}>{game.icon}</span><span className="mg-live-pill">● LIVE GAME</span></div>
          <h2>{game.title}</h2>
          {!result && <p className="hint">সঠিক উত্তর দিলে <b>+{info?.rewards?.[selected] ?? 0} Tokens</b></p>}

          {selected === "higher_lower" && (
            <div className="mg-card-display">{result ? result.outcome : openingCard}</div>
          )}
          {selected === "find_ball" && !result && <p className="hint">তিনটি কাপের একটির নিচে বল লুকানো আছে।</p>}
          {selected === "dice" && !result && <p className="hint">পাশায় কোন সংখ্যা উঠবে অনুমান করো।</p>}
          {selected === "rock_paper_scissors" && !result && <p className="hint">কম্পিউটারের বিরুদ্ধে খেলো। Draw হলে Entry Points ফেরত পাবে।</p>}

          {revealing && <RevealAnimation game={selected} />}

          {!result && !revealing && (
            <>
              <div className={selected === "dice" ? "mg-options dice" : "mg-options"}>
                {options.map(([value, label]) => (
                  <button key={value} disabled={busy || !round} className={choice === value ? "chosen" : ""} onClick={() => finish(value)}>{label}</button>
                ))}
              </div>
              <small className="hint">{busy ? "ফলাফল তৈরি হচ্ছে…" : `Entry Fee: ${info?.entryFee ?? 100} Points`}</small>
            </>
          )}

          {result && (
            <div className="mg-inline-result" key={String(result.roundId || result.outcome)}>
              <div className="mg-result-caption">তোমার পছন্দ: <b>{CHOICE_LABELS[choice] || choice}</b></div>
              <ResultVisual game={selected} result={result} />
              <div className="mg-result-verdict">
                <span>{result.win ? "🎉" : result.draw ? "🤝" : "🙂"}</span>
                <h3>{result.win ? "তুমি জিতেছ!" : result.draw ? "ড্র হয়েছে!" : "এইবার হয়নি!"}</h3>
                <p>ফলাফল: <b>{result.outcome}</b></p>
              </div>
              {result.reward > 0 && <strong className="mg-won">+{result.reward} Tokens</strong>}
              {result.refund > 0 && <p className="ok">{result.refund} Points ফেরত দেওয়া হয়েছে</p>}
              <div className="mg-result-balances"><span>⭐ {result.points} Points</span><span>🪙 {result.tokens} Tokens</span></div>
              <button className="btn mg-play-again" onClick={backToGames}>আরেকটি গেম খেলো</button>
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="mg-section-title"><h3>সব গেম</h3><span>৬টি গেম</span></div>
          <div className="mg-grid">
            {GAMES.map((g) => (
              <button key={g.id} className="mg-game-card" disabled={busy} onClick={() => start(g.id)}>
                <span className="mg-icon" style={{ background: g.color }}>{g.icon}</span>
                <b>{g.title}</b><small>{g.subtitle}</small>
                <span className="mg-reward">🏆 {info?.rewards?.[g.id] ?? 0} Tokens</span>
                <span className="mg-entry">100 Points / Play</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
