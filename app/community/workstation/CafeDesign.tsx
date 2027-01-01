"use client";

// ===========================================================================
// MAGICLY — Community C50: تصميم كافيه المذاكرة (مرحلة 1 + 2 + 3)
// واجهة عربية RTL بخط Cairo، ألوان كريمي/خشبي/أخضر زيتوني،
// عنوان 32px، عناوين الأقسام 22px، أصغر نص 16px، أيقونات 28px، أزرار 48px.
// كل ما في الخريطة مرسوم بـSVG (بلا إيموجي وبلا صور خارجية).
// ===========================================================================

import { useState } from "react";
import { MENU } from "@/lib/cafe/menu";
import { useQuranAudio } from "@/hooks/useQuranAudio";
import { useReciters } from "@/hooks/useReciters";

const CAFE_DESIGN_CSS = `
  :root{
    --cafe-cream:#F6F0E1;
    --cafe-cream-2:#FBF7EC;
    --cafe-wood:#8B5A2B;
    --cafe-wood-dark:#6B4226;
    --cafe-olive:#556B2F;
    --cafe-olive-dark:#3E4F22;
    --cafe-ink:#1F3A32;
    --cafe-ink-soft:#4A5D56;
    --cafe-line:rgba(31,58,50,.18);
  }
  .cafe-design-root { font-family: 'Cairo', Arial, sans-serif; }
  .cafe-page-title { margin: 0; font-size: 32px; font-weight: 700; color: var(--cafe-ink); }
  .cafe-header-meta { font-size: 18px; font-weight: 600; color: var(--cafe-ink); }
  .cafe-section-title { margin: 0 0 8px; font-size: 22px; font-weight: 700; color: var(--cafe-olive-dark); }
  .cafe-body { margin: 0; font-size: 16px; color: var(--cafe-ink); }
  .cafe-btn { min-height: 48px; padding: 0 16px; border: 1px solid var(--cafe-olive); background: var(--cafe-olive); color: var(--cafe-cream-2); font-family: 'Cairo', Arial, sans-serif; font-size: 16px; font-weight: 600; border-radius: 8px; cursor: pointer; }
  .cafe-btn.ghost { background: transparent; color: var(--cafe-olive-dark); }
  .cafe-input { min-height: 48px; padding: 0 12px; border: 1px solid var(--cafe-olive); border-radius: 8px; font-family: 'Cairo', Arial, sans-serif; font-size: 16px; background: var(--cafe-cream-2); color: var(--cafe-ink); }
  .cafe-design-header { display:flex; justify-content:space-between; align-items:center; gap:12px; }
  .cafe-design-content { display:flex; gap:14px; align-items:flex-start; }
  .cafe-design-tools { width:300px; flex-shrink:0; display:flex; flex-direction:column; gap:14px; }
  .cafe-design-panel { background:var(--cafe-cream-2); border:1px solid var(--cafe-line); border-radius:12px; padding:14px; }
  .cafe-menu-list { margin:0; padding:0; list-style:none; }
  .cafe-design-map { flex:1; display:flex; flex-direction:column; gap:14px; min-width:0; }
  .cafe-design-zone { background:var(--cafe-cream-2); border:1px solid var(--cafe-line); border-radius:12px; padding:14px; }
  .cafe-design-zone-head { font-size:22px; font-weight:700; color:var(--cafe-wood-dark); margin-bottom:6px; }
  .cafe-design-zone-desc { font-size:16px; color:var(--cafe-ink-soft); }
`;
const QURAN_QUICK_SURAHS = [
  { id: 1, name: "الفاتحة" },
  { id: 2, name: "البقرة" },
  { id: 3, name: "آل عمران" },
];


type CafeDesignProps = {
  coins: number | null;
  connectedCount: number;
  myZoneLabel: string;
  status: "studying" | "break";
  counterNote?: string | null;
  onPresetRamadan?: () => void;
  onPresetEgyptian?: () => void;
  onPresetFocus?: () => void;
  soundOn: boolean;
  onToggleSound: () => void;
  onStartBreak: () => void;
};

const ZONES = [
  {
    label: "أوضة الهدوء",
    desc: "ممنوع الكلام · مؤقت تركيز",
    svg: (
      <svg viewBox="0 0 200 120" role="img" aria-label="أوضة الهدوء">
        <rect x="10" y="10" width="180" height="100" fill="#FBF7EC" stroke="#8B5A2B" strokeWidth="2" />
        <line x1="100" y1="10" x2="100" y2="110" stroke="#8B5A2B" strokeWidth="1.5" strokeDasharray="4 4" />
        <rect x="35" y="55" width="14" height="8" rx="2" fill="#8B5A2B" />
        <line x1="42" y1="63" x2="42" y2="105" stroke="#8B5A2B" strokeWidth="2" />
        <line x1="49" y1="63" x2="49" y2="105" stroke="#8B5A2B" strokeWidth="2" />
        <g className="cafe-char">
          <circle cx="120" cy="28" r="10" fill="#8B5A2B" />
          <path d="M110 38 L130 38 L130 58 L110 58 Z" fill="#8B5A2B" />
          <line x1="120" y1="58" x2="120" y2="88" stroke="#8B5A2B" strokeWidth="3" />
          <line x1="110" y1="88" x2="130" y2="88" stroke="#8B5A2B" strokeWidth="3" />
        </g>
        <text x="120" y="18" textAnchor="middle" fontSize="14" fill="#1F3A32">سلمى · بتذاكر</text>
        <rect x="112" y="78" width="16" height="12" rx="2" fill="#8B5A2B" />
        <path d="M120 78 Q120 68 120 58" fill="none" stroke="#556B2F" strokeWidth="1.5" />
        <path d="M120 78 Q125 68 125 58" fill="none" stroke="#556B2F" strokeWidth="1.5" />
        <path d="M120 78 Q115 68 115 58" fill="none" stroke="#556B2F" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    label: "أوضة المذاكرة الجماعية",
    desc: "مؤقت وبريك مشترك",
    svg: (
      <svg viewBox="0 0 200 120" role="img" aria-label="أوضة المذاكرة الجماعية">
        <rect x="10" y="10" width="180" height="100" fill="#FBF7EC" stroke="#556B2F" strokeWidth="2" />
        <line x1="100" y1="10" x2="100" y2="110" stroke="#556B2F" strokeWidth="1.5" strokeDasharray="4 4" />
        <rect x="20" y="20" width="60" height="50" fill="#8B5A2B" opacity="0.7" />
        <rect x="120" y="20" width="60" height="50" fill="#8B5A2B" opacity="0.7" />
        <rect x="20" y="75" width="160" height="8" fill="#556B2F" />
        <g className="cafe-char">
          <circle cx="70" cy="35" r="10" fill="#8B5A2B" />
          <path d="M60 45 L80 45 L80 65 L60 65 Z" fill="#8B5A2B" />
          <line x1="70" y1="65" x2="70" y2="95" stroke="#8B5A2B" strokeWidth="3" />
          <line x1="60" y1="95" x2="80" y2="95" stroke="#8B5A2B" strokeWidth="3" />
        </g>
        <text x="70" y="28" textAnchor="middle" fontSize="14" fill="#1F3A32">أحمد · بتذاكر</text>
        <g className="cafe-char">
          <circle cx="130" cy="35" r="10" fill="#8B5A2B" />
          <path d="M120 45 L140 45 L140 65 L120 65 Z" fill="#8B5A2B" />
          <line x1="130" y1="65" x2="130" y2="95" stroke="#8B5A2B" strokeWidth="3" />
          <line x1="120" y1="95" x2="140" y2="95" stroke="#8B5A2B" strokeWidth="3" />
        </g>
        <text x="130" y="28" textAnchor="middle" fontSize="14" fill="#1F3A32">ليلى · بتذاكر</text>
      </svg>
    ),
  },
  {
    label: "اللاونج",
    desc: "كلام ورغي وشطرنج",
    svg: (
      <svg viewBox="0 0 200 120" role="img" aria-label="اللاونج">
        <rect x="10" y="10" width="180" height="100" fill="#FBF7EC" stroke="#556B2F" strokeWidth="2" />
        <line x1="100" y1="10" x2="100" y2="110" stroke="#556B2F" strokeWidth="1.5" strokeDasharray="4 4" />
        <rect x="40" y="45" width="80" height="45" rx="10" fill="#8B5A2B" />
        <rect x="50" y="30" width="60" height="8" rx="4" fill="#556B2F" />
        <circle cx="70" cy="75" r="5" fill="#556B2F" />
        <g className="cafe-char">
          <circle cx="130" cy="40" r="10" fill="#8B5A2B" />
          <path d="M120 50 L140 50 L140 70 L120 70 Z" fill="#8B5A2B" />
          <line x1="130" y1="70" x2="130" y2="95" stroke="#8B5A2B" strokeWidth="3" />
          <line x1="120" y1="95" x2="140" y2="95" stroke="#8B5A2B" strokeWidth="3" />
        </g>
        <text x="130" y="32" textAnchor="middle" fontSize="14" fill="#1F3A32">سارة · تستريح</text>
      </svg>
    ),
  },
  {
    label: "الكاونتر",
    desc: "اطلب مشروبك من هير",
    svg: (
      <svg viewBox="0 0 200 120" role="img" aria-label="الكاونتر">
        <rect x="10" y="10" width="180" height="100" fill="#FBF7EC" stroke="#8B5A2B" strokeWidth="2" />
        <line x1="100" y1="10" x2="100" y2="110" stroke="#8B5A2B" strokeWidth="1.5" strokeDasharray="4 4" />
        <rect x="35" y="35" width="70" height="40" rx="8" fill="#8B5A2B" />
        <circle cx="70" cy="45" r="6" fill="#F6F0E1" />
        <rect x="60" y="55" width="20" height="30" rx="4" fill="#6B4226" />
        <g className="cafe-char">
          <circle cx="140" cy="40" r="10" fill="#8B5A2B" />
          <path d="M130 50 L150 50 L150 70 L130 70 Z" fill="#8B5A2B" />
          <line x1="140" y1="70" x2="140" y2="95" stroke="#8B5A2B" strokeWidth="3" />
          <line x1="130" y1="95" x2="150" y2="95" stroke="#8B5A2B" strokeWidth="3" />
        </g>
        <text x="140" y="32" textAnchor="middle" fontSize="14" fill="#1F3A32">بارستا · كاونتر</text>
      </svg>
    ),
  },
  {
    label: "القرأن",
    desc: "استمع للقرآن",
    svg: (
      <svg viewBox="0 0 200 120" role="img" aria-label="القرأن">
        <rect x="10" y="10" width="180" height="100" fill="#FBF7EC" stroke="#556B2F" strokeWidth="2" />
        <line x1="100" y1="10" x2="100" y2="110" stroke="#556B2F" strokeWidth="1.5" strokeDasharray="4 4" />
        <rect x="30" y="30" width="140" height="60" rx="6" fill="#FBF7EC" stroke="#556B2F" strokeWidth="1.5" />
        <text x="100" y="48" textAnchor="middle" fontSize="14" fill="#1F3A32">القرآن</text>
        <text x="100" y="64" textAnchor="middle" fontSize="12" fill="#4A5D56">السور · التلاوة</text>
      </svg>
    ),
  },
];

export function CafeDesign({ coins, connectedCount, myZoneLabel, status, counterNote, soundOn, onToggleSound, onStartBreak, onPresetRamadan, onPresetEgyptian, onPresetFocus }: CafeDesignProps) {
  const [tracks, setTracks] = useState<{ id: string; title: string; url: string }[]>([]);
  const [newTrackUrl, setNewTrackUrl] = useState("");
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const quranAudio = useQuranAudio();
  const { reciters } = useReciters();
  const firstReciter = reciters[0] ?? null;
  const addTrack = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith("http")) { window.alert("الرابط لازم يبدأ بـ http"); return; }
    setTracks((prev) => [...prev, { id: `t${Date.now()}`, title: trimmed, url: trimmed }]);
    setNewTrackUrl("");
  };
  return (
    <>
      <style>{CAFE_DESIGN_CSS}</style>
      <header className="cafe-design-header">
        <h1 className="cafe-page-title">كافيه المذاكرة</h1>
        <div className="cafe-header-meta">
          رصيدك {coins !== null ? coins : "—"} جنيه كافيه · متصلين {connectedCount}
        </div>
      </header>
      <div className="cafe-design-content">
        <aside className="cafe-design-tools">
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">مكانك</h2>
            <p className="cafe-body">{myZoneLabel}</p>
          </div>
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">المؤقت</h2>
            <p className="cafe-body">{status === "break" ? "في استراحة" : "مفتوح — بتذاكر"}</p>
          </div>
          <button className="cafe-btn" onClick={onStartBreak}>{status === "studying" ? "ابدأ القعدة" : "قوم اعمل كوباية شاي"}</button>
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">المنيو</h2>
            <ul className="cafe-menu-list">
              {MENU.map((m) => (
                <li key={m.id}>{m.label} · {m.price} جنيه</li>
              ))}
            </ul>
          </div>
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">الأغاني</h2>
            <div className="flex gap-1">
              <input
                value={newTrackUrl}
                onChange={(e) => setNewTrackUrl(e.target.value)}
                placeholder="https://... أغنية"
                className="cafe-input"
              />
              <button className="cafe-btn" onClick={() => addTrack(newTrackUrl)}>إضافة</button>
            </div>
            <ul className="cafe-menu-list">
              {tracks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2">
                  <span className="cafe-body">{t.title}</span>
                  <span className="flex items-center gap-1">
                    <button className="cafe-btn ghost" onClick={() => setPlayingTrackId(playingTrackId === t.id ? null : t.id)}>
                      {playingTrackId === t.id ? "إيقاف" : "تشغيل"}
                    </button>
                    <button className="cafe-btn ghost" onClick={() => setTracks((prev) => prev.filter((x) => x.id !== t.id))}>
                      حذف
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            {playingTrackId ? <audio src={tracks.find((t) => t.id === playingTrackId)?.url} controls /> : null}
          </div>
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">القرأن</h2>
            <p className="cafe-body">استمع للقرآن — القارئ: {firstReciter ? firstReciter.name : "الافتراضي"}</p>
            <div className="flex gap-1">
              {QURAN_QUICK_SURAHS.map((s) => (
                <button key={s.id} className="cafe-btn ghost" onClick={() => { if (firstReciter) void quranAudio.play(firstReciter, s.id); }}>
                  {s.name}
                </button>
              ))}
            </div>
            <p className="cafe-body">الحالة: {quranAudio.state}</p>
          </div>
          <div className="cafe-design-panel">
            <h2 className="cafe-section-title">الصوت</h2>
            <button className="cafe-btn ghost" onClick={onToggleSound}>{soundOn ? "إيقاف الصوت" : "تشغيل الصوت"}</button>
            <p className="cafe-body">{soundOn ? "مفعل" : "متقاطعنيش"}</p>
            {onPresetRamadan ? <button className="cafe-btn ghost" onClick={onPresetRamadan}>كافيه المعادي</button> : null}
            {onPresetEgyptian ? <button className="cafe-btn ghost" onClick={onPresetEgyptian}>قهوة وسط البلد</button> : null}
            {onPresetFocus ? <button className="cafe-btn ghost" onClick={onPresetFocus}>قعدة البيت</button> : null}
          </div>
        </aside>
        <main className="cafe-design-map">
          {ZONES.map((z) => (
            <div className="cafe-design-zone" key={z.label}>
              <div className="cafe-design-zone-head">{z.label}</div>
              {z.svg}
              {z.label === "الكاونتر" && counterNote ? (
                <>
                  <p className="cafe-body">{counterNote}</p>
                  <svg className="cafe-waiter" viewBox="0 0 60 60" width="60" height="60" role="img" aria-label="الويتر يخدم المشروب">
                    <circle cx="30" cy="16" r="9" fill="#8B5A2B" />
                    <path d="M21 26 L39 26 L39 44 L21 44 Z" fill="#8B5A2B" />
                    <line x1="30" y1="44" x2="30" y2="54" stroke="#8B5A2B" strokeWidth="3" />
                    <line x1="22" y1="54" x2="38" y2="54" stroke="#8B5A2B" strokeWidth="3" />
                    <line x1="30" y1="54" x2="55" y2="54" stroke="#556B2F" strokeWidth="2" strokeDasharray="4 3" />
                  </svg>
                </>
              ) : null}
              <div className="cafe-design-zone-desc">{z.desc}</div>
            </div>
          ))}
        </main>
      </div>
    </>
  );
}
