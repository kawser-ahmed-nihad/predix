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
  find_ball: [["1", "১"], ["2", "২"], ["3", "৩"]],
  rock_paper_scissors: [["rock", "✊ পাথর"], ["paper", "✋ কাগজ"], ["scissors", "✌️ কাঁচি"]],
};
const ICONS = { heads: "Head", tails: "Tail", rock: "পাথর", paper: "কাগজ", scissors: "কাঁচি" };
const cardLabel = (n) => ({ 11: "J", 12: "Q", 13: "K", 14: "A" }[n] || String(n));

export default function MiniGamesPage({ refresh }) {
  const [info, setInfo] = useState(null);
  const [selected, setSelected] = useState(null);
  const [round, setRound] = useState(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  async function loadInfo() {
    try { setInfo(await api("/mini-games/info")); }
    catch (e) { setError(msg(e)); }
  }
  useEffect(() => { loadInfo(); }, []);

  async function start(game) {
    setBusy(true); setError(""); setResult(null); setChoice("");
    try {
      const data = await api("/mini-games/start", {
        method: "POST",
        body: JSON.stringify({ game, mode: "paid" }),
      });
      setRound({ ...data, game });
      setSelected(game);
      await loadInfo();
      refresh?.();
    } catch (e) { setError(e.code === "ad_provider_not_configured" ? "বিজ্ঞাপন ব্যবস্থা এখনো সংযুক্ত হয়নি" : msg(e)); }
    finally { setBusy(false); }
  }

  async function finish(value) {
    if (!round || busy) return;
    setChoice(value); setBusy(true); setError("");
    try {
      const data = await api("/mini-games/finish", {
        method: "POST",
        body: JSON.stringify({ roundId: round.roundId, choice: value }),
      });
      setResult(data); setRound(null);
      await loadInfo(); refresh?.();
    } catch (e) { setError(msg(e)); }
    finally { setBusy(false); }
  }

  const game = GAMES.find((g) => g.id === selected);
  const options = selected ? OPTIONS[selected] : [];
  const card = round?.game === "higher_lower" ? cardLabel(round.firstCard) : null;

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

      {round && game ? (
        <section className="mg-play">
          <button className="mg-back" onClick={() => { setRound(null); setSelected(null); setResult(null); }}>← সব গেম</button>
          <div className="mg-game-icon" style={{ background: game.color }}>{game.icon}</div>
          <h2>{game.title}</h2>
          <p className="hint">সঠিক উত্তর দিলে <b>+{info?.rewards?.[selected] ?? 0} Tokens</b></p>
          {selected === "higher_lower" && <div className="mg-card-display">{card}</div>}
          {selected === "find_ball" && <p className="hint">তিনটি কাপের একটির নিচে বল লুকানো আছে।</p>}
          {selected === "dice" && <p className="hint">পাশায় কোন সংখ্যা উঠবে অনুমান করো।</p>}
          {selected === "rock_paper_scissors" && <p className="hint">কম্পিউটারের বিরুদ্ধে খেলো। Draw হলে Entry Points ফেরত পাবে।</p>}
          <div className={selected === "dice" ? "mg-options dice" : "mg-options"}>
            {options.map(([value, label]) => (
              <button key={value} disabled={busy} className={choice === value ? "chosen" : ""} onClick={() => finish(value)}>{label}</button>
            ))}
          </div>
          <small className="hint">Entry Fee: {info?.entryFee ?? 100} Points</small>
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

      {result && (
        <div className="mg-result">
          <div className="mg-result-icon">{result.win ? "🎉" : result.draw ? "🤝" : "🙂"}</div>
          <h2>{result.win ? "তুমি জিতেছ!" : result.draw ? "ড্র হয়েছে!" : "এইবার হয়নি!"}</h2>
          <p>ফলাফল: <b>{ICONS[result.outcome] || result.outcome}</b></p>
          {result.reward > 0 && <strong className="mg-won">+{result.reward} Tokens</strong>}
          {result.refund > 0 && <p className="ok">{result.refund} Points ফেরত দেওয়া হয়েছে</p>}
          <div className="mg-result-balances"><span>⭐ {result.points} Points</span><span>🪙 {result.tokens} Tokens</span></div>
          <button className="btn" onClick={() => { setResult(null); setSelected(null); }}>আরেকটি গেম খেলো</button>
        </div>
      )}
    </div>
  );
}
