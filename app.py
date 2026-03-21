"""
app.py — Streamlit demo for the product recommendation engine.

Run with:  streamlit run app.py
"""

import html as _html
import re
import streamlit as st
import streamlit.components.v1 as components
from recommender import load_engine


def _safe(text: str) -> str:
    """Escape special characters for safe HTML injection via st.markdown."""
    return _html.escape(str(text)).replace("|", "&#124;")


def _h(raw: str) -> str:
    """Collapse all whitespace in an HTML string to single spaces.

    Streamlit's Markdown parser treats lines starting with 4+ spaces as
    <pre><code> blocks, and pipe characters that appear at line-starts as
    table delimiters.  Minifying the HTML removes those line-breaks entirely,
    so neither rule can trigger.
    """
    return re.sub(r"\s+", " ", raw).strip()

st.set_page_config(
    page_title="Product Recommender",
    page_icon="✦",
    layout="centered",
)

# ── Design System CSS ─────────────────────────────────────────────────────────
st.markdown("""
<style>
@import url('https://fonts.googleapis.com/css2?family=Sora:wght@400;600;700;800&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');

/* ── Reduced-motion ─────────────────────────────────────────────────── */
@media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
        animation-duration: 0.01ms !important;
        transition-duration: 0.01ms !important;
    }
}

/* ── CSS Variables ──────────────────────────────────────────────────── */
:root {
    --accent-cyan:    #00f0ff;
    --accent-violet:  #8b5cf6;
    --accent-pink:    #f472b6;
    --accent-emerald: #34d399;
    --glow-cyan:   0 0 28px rgba(0,240,255,0.2);
    --glow-violet: 0 0 28px rgba(139,92,246,0.22);
    --border: rgba(255,255,255,0.06);
}

/* ── Animated shader blobs ───────────────────────────────────────────── */
.shader-bg {
    position: fixed; inset: 0;
    z-index: 0; background: #030014;
    overflow: hidden; pointer-events: none;
}
.blob { position: absolute; border-radius: 50%; filter: blur(90px); will-change: transform; }
.blob-1 {
    width: 65vw; height: 65vw;
    background: radial-gradient(circle, rgba(139,92,246,0.6) 0%, transparent 70%);
    top: -20%; left: -20%; animation: blob1 14s ease-in-out infinite;
}
.blob-2 {
    width: 55vw; height: 55vw;
    background: radial-gradient(circle, rgba(76,29,149,0.7) 0%, transparent 70%);
    bottom: -20%; right: -20%; animation: blob2 17s ease-in-out infinite;
}
.blob-3 {
    width: 45vw; height: 45vw;
    background: radial-gradient(circle, rgba(0,240,255,0.05) 0%, transparent 70%);
    top: 35%; left: 35%; animation: blob3 11s ease-in-out infinite;
}
.blob-4 {
    width: 38vw; height: 38vw;
    background: radial-gradient(circle, rgba(167,139,250,0.3) 0%, transparent 70%);
    top: 5%; right: 5%; animation: blob1 20s ease-in-out infinite reverse;
}
@keyframes blob1 {
    0%,100% { transform: translate(0,0) scale(1); }
    25%     { transform: translate(7vw,-5vw) scale(1.07); }
    50%     { transform: translate(2vw,9vw) scale(0.95); }
    75%     { transform: translate(-5vw,3vw) scale(1.03); }
}
@keyframes blob2 {
    0%,100% { transform: translate(0,0) scale(1); }
    33%     { transform: translate(-9vw,-7vw) scale(1.1); }
    66%     { transform: translate(4vw,4vw) scale(0.92); }
}
@keyframes blob3 {
    0%,100% { transform: translate(0,0) scale(1); }
    40%     { transform: translate(7vw,0) scale(1.12); }
    70%     { transform: translate(0,-5vw) scale(0.9); }
}

/* ── Grid overlay ───────────────────────────────────────────────────── */
.grid-overlay {
    position: fixed; inset: 0; z-index: 0; pointer-events: none;
    background-image:
        linear-gradient(rgba(0,240,255,0.018) 1px, transparent 1px),
        linear-gradient(90deg, rgba(0,240,255,0.018) 1px, transparent 1px);
    background-size: 60px 60px;
    mask-image: radial-gradient(ellipse at 50% 50%, black 20%, transparent 80%);
    -webkit-mask-image: radial-gradient(ellipse at 50% 50%, black 20%, transparent 80%);
}

/* ── Scanline ───────────────────────────────────────────────────────── */
.scanline {
    position: fixed; top: 0; left: 0; right: 0;
    height: 2px; opacity: 0.2; z-index: 100; pointer-events: none;
    background: linear-gradient(90deg, transparent, rgba(0,240,255,0.5), transparent);
    animation: scanDown 10s linear infinite;
}
@keyframes scanDown { 0% { top: -2px; } 100% { top: 100vh; } }

/* ── Global ─────────────────────────────────────────────────────────── */
html, body {
    background-color: #030014 !important;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: #e8eaed;
}
[class*="stApp"], .appview-container, .main {
    background: transparent !important; background-color: transparent !important;
}
header[data-testid="stHeader"] { background: transparent !important; }
.main .block-container, section[data-testid="stSidebar"] > div {
    position: relative; z-index: 1;
}
.block-container {
    padding-top: 3.5rem !important;
    padding-bottom: 4rem !important;
    max-width: 740px !important;
}

/* ── Typography ─────────────────────────────────────────────────────── */
h1, h2, h3 { font-family: "Sora", sans-serif !important; }
h2 {
    font-weight: 600 !important; font-size: 1.3rem !important;
    letter-spacing: -0.02em !important; color: #e8eaed !important; margin-top: 1.5rem !important;
}
p, .stMarkdown p { color: #6b7280 !important; font-size: 1rem !important; line-height: 1.65 !important; }

/* ── Gradient title ─────────────────────────────────────────────────── */
.gradient-title {
    font-family: "Sora", sans-serif; font-weight: 800;
    font-size: 2.55rem; letter-spacing: -0.04em; line-height: 1.15;
    background: linear-gradient(135deg, #ffffff 0%, #c4b5fd 50%, #a78bfa 100%);
    -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text;
    margin: 0 0 0.45rem 0;
}
.subtitle {
    font-family: "Inter", sans-serif; font-size: 0.98rem;
    color: #6b7280; line-height: 1.65; margin: 0 0 2rem 0;
}
.highlight-cyan { color: var(--accent-cyan) !important; font-weight: 500; -webkit-text-fill-color: var(--accent-cyan); }

/* ── Text input ─────────────────────────────────────────────────────── */
.stTextInput > div > div > input {
    background-color: rgba(255,255,255,0.04) !important;
    border: 1.5px solid rgba(255,255,255,0.08) !important;
    border-radius: 14px !important; padding: 0.8rem 1.1rem !important;
    font-size: 0.88rem !important; font-family: "JetBrains Mono", ui-monospace, monospace !important;
    color: #ffffff !important;
    transition: border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease !important;
}
.stTextInput > div > div > input::placeholder { color: #374151 !important; font-family: "Inter", sans-serif !important; }
.stTextInput > div > div > input:focus {
    border-color: var(--accent-cyan) !important;
    box-shadow: var(--glow-cyan) !important;
    background-color: rgba(0,240,255,0.03) !important;
}
.stTextInput label {
    font-weight: 600 !important; font-family: "Inter", sans-serif !important;
    font-size: 0.7rem !important; letter-spacing: 0.1em !important;
    text-transform: uppercase !important; color: #6b7280 !important;
}

/* ── Primary button ─────────────────────────────────────────────────── */
.stButton > button {
    background: linear-gradient(135deg, var(--accent-cyan), #00c4cc) !important;
    color: #06060f !important; border: none !important;
    border-radius: 14px !important; padding: 0.75rem 2rem !important;
    font-size: 0.9rem !important; font-family: "Inter", sans-serif !important;
    font-weight: 700 !important; letter-spacing: 0.02em !important;
    cursor: pointer !important;
    transition: transform 0.25s ease, box-shadow 0.25s ease !important;
}
.stButton > button:hover {
    transform: translateY(-2px) !important;
    box-shadow: 0 8px 30px rgba(0,240,255,0.3) !important; filter: none !important;
}
.stButton > button:active { transform: translateY(0) !important; box-shadow: none !important; }

/* ── Sidebar ────────────────────────────────────────────────────────── */
section[data-testid="stSidebar"] {
    background: rgba(3,0,20,0.82) !important;
    backdrop-filter: blur(24px) !important; -webkit-backdrop-filter: blur(24px) !important;
    border-right: 1px solid var(--border) !important;
}
section[data-testid="stSidebar"] .block-container { padding-top: 2rem !important; }
section[data-testid="stSidebar"] h1 {
    font-family: "Sora", sans-serif !important; font-size: 1rem !important;
    font-weight: 700 !important; color: #ffffff !important; margin-bottom: 1rem !important;
}
section[data-testid="stSidebar"] p,
section[data-testid="stSidebar"] .stMarkdown p { color: #6b7280 !important; margin: 0 !important; }

/* ── Alert banners ──────────────────────────────────────────────────── */
.stAlert > div {
    background: rgba(139,92,246,0.07) !important;
    border: 1px solid rgba(139,92,246,0.2) !important;
    border-radius: 12px !important; font-family: "Inter", sans-serif !important;
    font-size: 0.9rem !important; color: #e8eaed !important;
}

/* ── Stat grid + cards ──────────────────────────────────────────────── */
.stat-grid { display: flex; flex-direction: column; gap: 10px; }
.stat-card {
    background: rgba(255,255,255,0.03); border: 1px solid var(--border);
    border-radius: 14px; padding: 14px 16px 14px 20px;
    position: relative; overflow: hidden;
    transition: background 0.25s ease, transform 0.25s ease, border-color 0.25s ease;
}
.stat-card:hover { background: rgba(255,255,255,0.055); border-color: rgba(255,255,255,0.1); transform: translateY(-1px); }
.stat-card::before {
    content: ''; position: absolute; top: 0; left: 0;
    width: 3px; height: 100%; border-radius: 3px 0 0 3px;
}
.stat-card.s-cyan::before    { background: var(--accent-cyan); }
.stat-card.s-violet::before  { background: var(--accent-violet); }
.stat-card.s-pink::before    { background: var(--accent-pink); }
.stat-card.s-emerald::before { background: var(--accent-emerald); }
.stat-label {
    font-size: 0.68rem; font-weight: 600; color: #6b7280;
    text-transform: uppercase; letter-spacing: 0.07em;
    margin: 0 0 0.28rem 0; font-family: "Inter", sans-serif;
}
.stat-value {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 1.25rem; font-weight: 500; margin: 0; letter-spacing: -0.02em;
}
.stat-card.s-cyan .stat-value    { color: var(--accent-cyan); }
.stat-card.s-violet .stat-value  { color: var(--accent-violet); }
.stat-card.s-pink .stat-value    { color: var(--accent-pink); }
.stat-card.s-emerald .stat-value { color: var(--accent-emerald); }

/* ── Sidebar footer / algorithm badge ──────────────────────────────── */
.sidebar-footer {
    margin-top: 1.4rem; padding-top: 1.2rem;
    border-top: 1px solid var(--border);
}
.model-badge {
    display: inline-flex; align-items: center; gap: 7px;
    padding: 6px 12px; border-radius: 20px;
    border: 1px solid rgba(0,240,255,0.18);
    background: rgba(0,240,255,0.05);
    font-size: 0.71rem; font-weight: 500; font-family: "Inter", sans-serif;
    color: var(--accent-cyan); letter-spacing: 0.01em;
}
.pulse-dot {
    width: 6px; height: 6px; border-radius: 50%;
    background: var(--accent-cyan); flex-shrink: 0;
    animation: pulseDot 2s ease-in-out infinite;
}
@keyframes pulseDot {
    0%,100% { opacity: 1; box-shadow: 0 0 0 0 rgba(0,240,255,0.5); }
    50%     { opacity: 0.6; box-shadow: 0 0 0 5px rgba(0,240,255,0); }
}

/* ── Section header ─────────────────────────────────────────────────── */
.section-header { display: flex; align-items: center; gap: 0.7rem; margin: 1.8rem 0 1rem 0; }
.section-title { font-family: "Sora", sans-serif; font-weight: 700; font-size: 1.05rem; color: #e8eaed; margin: 0; }
.section-badge {
    font-size: 0.68rem; font-weight: 700; font-family: "Inter", sans-serif;
    padding: 0.2rem 0.65rem; border-radius: 980px; letter-spacing: 0.06em; text-transform: uppercase;
}
.badge-trending    { background: rgba(244,114,182,0.1); color: var(--accent-pink);  border: 1px solid rgba(244,114,182,0.22); }
.badge-personalized{ background: rgba(0,240,255,0.08); color: var(--accent-cyan);  border: 1px solid rgba(0,240,255,0.2); }

/* ── Product card ───────────────────────────────────────────────────── */
.product-card {
    background: rgba(255,255,255,0.03); border: 1px solid var(--border);
    border-radius: 16px; padding: 1.1rem 1.2rem; margin-bottom: 0.6rem;
    display: flex; align-items: center; gap: 1rem;
    position: relative; cursor: pointer;
    transition: background 0.3s cubic-bezier(0.22,0.61,0.36,1),
                border-color 0.3s cubic-bezier(0.22,0.61,0.36,1),
                transform 0.3s cubic-bezier(0.22,0.61,0.36,1);
    animation: cardIn 0.45s ease both;
}
/* ── CSS-only rotating glow border (Aceternity GlowingEffect) ──────────── *
 *  @property registers --glow-angle as a typed <angle> so @keyframes can  *
 *  interpolate it — this is what drives the conic-gradient rotation.      *
 *  On :hover the arc fades in and starts spinning around the card border.  *
 * ------------------------------------------------------------------------ */
@property --glow-angle {
    syntax: '<angle>';
    inherits: false;
    initial-value: 0deg;
}

@keyframes glowSpin {
    to { --glow-angle: 360deg; }
}

.product-card::after {
    content: '';
    position: absolute;
    inset: -1.5px;
    border-radius: 17.5px;
    padding: 2px;                /* defines the visible ring thickness */

    /* Partial colour arc (not a full solid ring — same feel as Aceternity) */
    background: conic-gradient(
        from var(--glow-angle),
        transparent            0deg,
        #f472b6               50deg,   /* pink  */
        #d79f1e               95deg,   /* gold  */
        #5a922c              140deg,   /* green */
        var(--accent-cyan)   185deg,   /* cyan  */
        var(--accent-violet) 225deg,   /* violet*/
        transparent          260deg,
        transparent          360deg
    );

    /* Hollow out the interior — only the padding ring is visible */
    -webkit-mask:
        linear-gradient(#fff 0 0) content-box,
        linear-gradient(#fff 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;

    opacity: 0;
    transition: opacity 0.45s ease;
    pointer-events: none;
    z-index: 2;
}

.product-card:hover::after {
    opacity: 1;
    animation: glowSpin 3s linear infinite;
}

.product-card:hover {
    background: rgba(255,255,255,0.06);
    border-color: rgba(255,255,255,0.1);
    transform: translateX(6px);
}
/* Staggered entrance — delay set via inline style per card */
@keyframes cardIn {
    from { opacity: 0; transform: translateY(14px); }
    to   { opacity: 1; transform: translateY(0); }
}

/* ── Rank badge ─────────────────────────────────────────────────────── */
.card-rank {
    flex-shrink: 0; width: 36px; height: 36px; border-radius: 10px;
    display: flex; align-items: center; justify-content: center;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-weight: 700; font-size: 0.8rem;
    transition: transform 0.25s ease;
}
.product-card:hover .card-rank { transform: scale(1.1); }
.rank-1 { background: linear-gradient(135deg, var(--accent-cyan), #00c4cc); color: #06060f; border: none; box-shadow: var(--glow-cyan); }
.rank-2 { background: linear-gradient(135deg, var(--accent-violet), #7c3aed); color: #fff; border: none; box-shadow: var(--glow-violet); }
.rank-3 { background: linear-gradient(135deg, var(--accent-pink), #ec4899); color: #fff; border: none; }
.rank-n { background: rgba(255,255,255,0.03); color: #4b5563; border: 1px solid var(--border); }

/* ── Card body ──────────────────────────────────────────────────────── */
.card-body { flex: 1; min-width: 0; }
.card-product-name {
    font-family: "Inter", sans-serif; font-weight: 600; font-size: 0.92rem;
    color: #e8eaed; margin: 0 0 0.15rem 0; line-height: 1.4;
    word-wrap: break-word; overflow-wrap: break-word;
}
.card-product-id {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 0.7rem; color: #374151; margin: 0; letter-spacing: 0.02em;
}

/* ── Score row (bottom of card-body) ────────────────────────────────── */
.card-score-row {
    display: flex; align-items: center; gap: 0.6rem; margin-top: 0.45rem;
}
.score-bar-track {
    flex: 1; height: 3px; border-radius: 4px;
    background: rgba(255,255,255,0.06); overflow: hidden;
}
.score-bar-fill {
    height: 100%; border-radius: 4px;
    background: linear-gradient(90deg, var(--accent-cyan), var(--accent-violet));
}
.score-pct {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 0.68rem; font-weight: 500; color: var(--accent-cyan);
    white-space: nowrap; flex-shrink: 0;
}

/* ── Skeleton loader ────────────────────────────────────────────────── */
.skeleton-card {
    background: rgba(255,255,255,0.025); border: 1px solid rgba(255,255,255,0.05);
    border-radius: 16px; padding: 1.1rem 1.2rem; margin-bottom: 0.6rem;
    display: flex; align-items: center; gap: 1rem;
}
.skeleton-circle {
    flex-shrink: 0; width: 36px; height: 36px; border-radius: 10px;
    background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.09) 50%, rgba(255,255,255,0.04) 75%);
    background-size: 200% 100%; animation: shimmer 1.5s infinite;
}
.skeleton-lines { flex: 1; }
.skeleton-line {
    height: 9px; border-radius: 6px; margin-bottom: 0.45rem;
    background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.09) 50%, rgba(255,255,255,0.04) 75%);
    background-size: 200% 100%; animation: shimmer 1.5s infinite;
}
.skeleton-line.w60 { width: 60%; }
.skeleton-line.w35 { width: 35%; }
.skeleton-line.w80 { width: 80%; height: 3px; margin-bottom: 0; }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* ── Toast notification ─────────────────────────────────────────────── */
.reco-toast {
    position: fixed; bottom: 32px; right: 32px;
    padding: 12px 20px; border-radius: 14px;
    background: rgba(3,0,20,0.95); border: 1px solid rgba(0,240,255,0.2);
    backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
    font-size: 0.82rem; font-family: "Inter", sans-serif; color: #e8eaed;
    display: flex; align-items: center; gap: 9px;
    transform: translateY(80px); opacity: 0;
    transition: all 0.4s cubic-bezier(0.22,0.61,0.36,1);
    z-index: 9999; pointer-events: none;
}
.reco-toast.show { transform: translateY(0); opacity: 1; }
.toast-check { color: var(--accent-cyan); font-size: 1rem; line-height: 1; }

/* ── Footer ─────────────────────────────────────────────────────────── */
.app-footer {
    text-align: center; padding: 2.5rem 0 0.5rem 0;
    font-size: 0.72rem; color: #1f2937;
    font-family: "Inter", sans-serif; letter-spacing: 0.03em;
}

/* ── Explanation block ───────────────────────────────────────────────── */
.expl-block { margin-top: 0.55rem; }
.expl-reason {
    font-size: 0.72rem; font-family: "Inter", sans-serif;
    color: #9ca3af; font-style: italic;
    line-height: 1.5; margin: 0 0 0.4rem 0;
}
.expl-chips { display: flex; align-items: center; gap: 0.35rem; margin-bottom: 0.4rem; flex-wrap: wrap; }
.method-chip {
    display: inline-block; font-size: 0.6rem; font-weight: 600;
    font-family: "Inter", sans-serif; letter-spacing: 0.07em;
    text-transform: uppercase; padding: 0.1rem 0.42rem;
    border-radius: 4px; flex-shrink: 0;
}
.chip-popularity { background: rgba(244,114,182,0.12); color: var(--accent-pink);   border: 1px solid rgba(244,114,182,0.22); }
.chip-item-cf    { background: rgba(0,240,255,0.08);   color: var(--accent-cyan);   border: 1px solid rgba(0,240,255,0.2); }
.chip-user-cf    { background: rgba(139,92,246,0.10);  color: var(--accent-violet); border: 1px solid rgba(139,92,246,0.22); }
.strength-tag {
    display: inline-block; font-size: 0.6rem; font-weight: 700;
    font-family: "Inter", sans-serif; letter-spacing: 0.08em;
    text-transform: uppercase; padding: 0.1rem 0.42rem;
    border-radius: 980px; flex-shrink: 0;
}
.strength-high   { background: rgba(52,211,153,0.12); color: #34d399; border: 1px solid rgba(52,211,153,0.25); }
.strength-medium { background: rgba(251,191,36,0.10); color: #fbbf24; border: 1px solid rgba(251,191,36,0.22); }
.strength-low    { background: rgba(107,114,128,0.12); color: #6b7280; border: 1px solid rgba(107,114,128,0.2); }
.expl-details {
    border: 1px solid rgba(255,255,255,0.05); border-radius: 9px;
    background: rgba(255,255,255,0.015); overflow: hidden;
}
.expl-details[open] { background: rgba(255,255,255,0.025); }
.expl-details summary {
    cursor: pointer; padding: 0.38rem 0.7rem;
    font-size: 0.68rem; font-family: "Inter", sans-serif;
    font-weight: 500; color: #4b5563; letter-spacing: 0.02em;
    list-style: none; display: flex; align-items: center; gap: 0.4rem;
    user-select: none; transition: color 0.2s ease;
}
.expl-details summary::-webkit-details-marker { display: none; }
.expl-details summary::before {
    content: '▶'; font-size: 0.5rem; transition: transform 0.2s ease; color: #374151;
}
.expl-details[open] > summary::before { transform: rotate(90deg); }
.expl-details summary:hover { color: #9ca3af; }
.expl-evidence {
    padding: 0.45rem 0.7rem 0.55rem 0.7rem;
    border-top: 1px solid rgba(255,255,255,0.04);
}
.evidence-row {
    display: flex; justify-content: space-between; align-items: baseline;
    padding: 0.16rem 0; border-bottom: 1px solid rgba(255,255,255,0.03);
}
.evidence-row:last-child { border-bottom: none; }
.evidence-key { font-size: 0.65rem; font-family: "Inter", sans-serif; color: #4b5563; font-weight: 500; flex-shrink: 0; }
.evidence-val { font-size: 0.65rem; font-family: "JetBrains Mono", monospace; color: #9ca3af; text-align: right; }
.evidence-item-name {
    font-size: 0.66rem; font-family: "Inter", sans-serif;
    color: #6b7280; font-style: italic;
    margin: 0.08rem 0 0.12rem 0.5rem;
    padding-left: 0.45rem; border-left: 2px solid rgba(0,240,255,0.15);
}
</style>

""", unsafe_allow_html=True)

# ── Background layers ─────────────────────────────────────────────────────────
st.markdown("""
<div class="shader-bg">
    <div class="blob blob-1"></div>
    <div class="blob blob-2"></div>
    <div class="blob blob-3"></div>
    <div class="blob blob-4"></div>
</div>
<div class="grid-overlay"></div>
<div class="scanline"></div>
""", unsafe_allow_html=True)


# ── Load engine (cached) ──────────────────────────────────────────────────────
@st.cache_resource
def get_engine():
    return load_engine()


engine = get_engine()
stats  = engine.get_stats()

# ── Sidebar ───────────────────────────────────────────────────────────────────
with st.sidebar:
    st.title("Dataset Stats")
    st.markdown(f"""
    <div class="stat-grid">
        <div class="stat-card s-cyan">
            <p class="stat-label">Total Users</p>
            <p class="stat-value">{stats['users']:,}</p>
        </div>
        <div class="stat-card s-violet">
            <p class="stat-label">Total Products</p>
            <p class="stat-value">{stats['products']:,}</p>
        </div>
        <div class="stat-card s-pink">
            <p class="stat-label">Interactions</p>
            <p class="stat-value">{stats['interactions']:,}</p>
        </div>
        <div class="stat-card s-emerald">
            <p class="stat-label">Matrix Sparsity</p>
            <p class="stat-value">{stats['sparsity']:.1%}</p>
        </div>
    </div>
    <div class="sidebar-footer">
        <div class="model-badge">
            <div class="pulse-dot"></div>
            Popularity · Item-CF · User-CF · Cosine Similarity
        </div>
    </div>
    """, unsafe_allow_html=True)

# ── Main content ──────────────────────────────────────────────────────────────
st.markdown('<h1 class="gradient-title">Product Recommender</h1>', unsafe_allow_html=True)
st.markdown(
    '<p class="subtitle">Enter a Customer ID to compare '
    '<span class="highlight-cyan">three recommendation methods side by side</span> — '
    'trending (popularity), item-based CF, and user-based CF — '
    'powered by cosine-similarity models built with R.</p>',
    unsafe_allow_html=True,
)

user_id = st.text_input("Customer ID", placeholder="e.g. CUST-00123")

def _rank_cls(r: int) -> str:
    return {1: "rank-1", 2: "rank-2", 3: "rank-3"}.get(r, "rank-n")


_METHOD_BADGE = {
    "popularity": ("badge-trending",     "TRENDING"),
    "item_cf":    ("badge-personalized", "ITEM-CF"),
    "user_cf":    ("badge-personalized", "USER-CF"),
}

# Accent colours for score bars per method
_METHOD_BAR_GRADIENT = {
    "popularity": "linear-gradient(90deg, var(--accent-pink), #ec4899)",
    "item_cf":    "linear-gradient(90deg, var(--accent-cyan), var(--accent-violet))",
    "user_cf":    "linear-gradient(90deg, var(--accent-violet), #7c3aed)",
}

_METHOD_CHIP = {
    "popularity": "chip-popularity",
    "item_cf":    "chip-item-cf",
    "user_cf":    "chip-user-cf",
}

_METHOD_CHIP_LABEL = {
    "popularity": "Trending",
    "item_cf":    "Item-CF",
    "user_cf":    "User-CF",
}


def _render_explanation(expl: dict, method: str) -> str:
    """Return minified HTML for an explanation block embedded inside a product card.

    Returns "" when expl is falsy or empty.
    The returned string is safe to concatenate into cards_html (already minified).
    """
    if not expl:
        return ""

    chip_cls    = _METHOD_CHIP.get(method, "chip-item-cf")
    chip_label  = _METHOD_CHIP_LABEL.get(method, method)
    strength    = expl.get("strength", "low")
    reason      = _safe(expl.get("short_reason", ""))
    evidence    = expl.get("evidence", {})

    strength_labels = {"high": "Strong signal", "medium": "Moderate signal", "low": "Weak signal"}
    strength_label  = strength_labels.get(strength, strength)

    # ── build method-specific evidence rows ──────────────────────────────
    rows_html = ""

    if method == "popularity":
        rank  = evidence.get("popularity_rank", "?")
        n     = evidence.get("interaction_count", "?")
        pool  = evidence.get("pool_size", 20)
        rows_html = (
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Popularity rank</span>'
            f'<span class="evidence-val">#{rank} of {pool}</span></div>'
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Interactions</span>'
            f'<span class="evidence-val">{n:,}</span></div>'
            if isinstance(n, int) else
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Popularity rank</span>'
            f'<span class="evidence-val">#{rank} of {pool}</span></div>'
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Interactions</span>'
            f'<span class="evidence-val">{n}</span></div>'
        )

    elif method == "item_cf":
        n_sup    = evidence.get("n_supporting_items", 0)
        contribs = evidence.get("top_contributing_items", [])
        rows_html = (
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Items from your history</span>'
            f'<span class="evidence-val">{n_sup}</span></div>'
        )
        for c in contribs:
            cname = _safe(c.get("product_name", "") or c.get("product_id", ""))
            csim  = c.get("similarity", 0.0)
            rows_html += (
                f'<div class="evidence-row">'
                f'<span class="evidence-key">Similarity</span>'
                f'<span class="evidence-val">{csim:.2f}</span></div>'
                f'<div class="evidence-item-name">{cname}</div>'
            )

    elif method == "user_cf":
        nbrs  = evidence.get("similar_user_count", 0)
        avg   = evidence.get("avg_neighbor_score", 0.0)
        rows_html = (
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Similar customers</span>'
            f'<span class="evidence-val">{nbrs}</span></div>'
            f'<div class="evidence-row">'
            f'<span class="evidence-key">Avg. rating by neighbours</span>'
            f'<span class="evidence-val">{avg:.1f} / 5</span></div>'
        )

    return _h(f"""
        <div class="expl-block">
            <p class="expl-reason">{reason}</p>
            <div class="expl-chips">
                <span class="method-chip {chip_cls}">{chip_label}</span>
                <span class="strength-tag strength-{strength}">{strength_label}</span>
            </div>
            <details class="expl-details">
                <summary>Why this recommendation?</summary>
                <div class="expl-evidence">
                    {rows_html}
                </div>
            </details>
        </div>
    """)


def render_method_tab(result) -> None:
    """Render a single recommendation method tab inside the current Streamlit context."""
    from recommender import MethodResult  # local import to avoid top-level circularity

    badge_cls, badge_label = _METHOD_BADGE.get(result.method, ("badge-personalized", ""))
    bar_gradient           = _METHOD_BAR_GRADIENT.get(result.method, "")

    if not result.available or not result.items:
        # Unavailable state — show a single explanatory card
        reason_safe = _safe(result.reason or "Not enough data for this method.")
        st.markdown(_h(f"""
            <div class="section-header">
                <p class="section-title">{_safe(result.label)}</p>
                <span class="section-badge {badge_cls}">{badge_label}</span>
            </div>
            <div class="product-card" style="opacity:0.55;cursor:default;">
                <div class="card-rank rank-n">—</div>
                <div class="card-body">
                    <p class="card-product-name" style="color:#6b7280;">
                        Recommendations unavailable
                    </p>
                    <p class="card-product-id">{reason_safe}</p>
                </div>
            </div>
        """), unsafe_allow_html=True)
        return

    st.markdown(_h(f"""
        <div class="section-header">
            <p class="section-title">{_safe(result.label)}</p>
            <span class="section-badge {badge_cls}">{badge_label}</span>
        </div>
    """), unsafe_allow_html=True)

    cards_html = ""
    _empty_expl = [{}] * len(result.items)
    for rank, ((pid, score), expl) in enumerate(
        zip(result.items, result.explanations or _empty_expl),
        start=1,
    ):
        name      = engine.get_product_name(pid)
        name_html = f'<p class="card-product-name">{_safe(name)}</p>' if name else ""
        pid_safe  = _safe(pid)
        pct       = int(score * 100)
        bar_w     = max(6, pct)
        delay     = round((rank - 1) * 0.05, 2)
        expl_html = _render_explanation(expl, result.method)

        cards_html += _h(f"""
            <div class="product-card" style="animation-delay:{delay}s">
                <div class="card-rank {_rank_cls(rank)}">{rank}</div>
                <div class="card-body">
                    {name_html}
                    <p class="card-product-id">{pid_safe}</p>
                    <div class="card-score-row">
                        <div class="score-bar-track">
                            <div class="score-bar-fill"
                                 style="width:{bar_w}%;background:{bar_gradient}"></div>
                        </div>
                        <span class="score-pct">{pct}%&nbsp;match</span>
                    </div>
                    {expl_html}
                </div>
            </div>
        """)

    st.markdown(cards_html, unsafe_allow_html=True)


if st.button("Get Recommendations →"):
    if not user_id.strip():
        st.warning("Please enter a Customer ID.")
    elif not engine.user_exists(user_id):
        st.error(f"Customer ID **{user_id}** was not found in the dataset.")
    else:
        # Skeleton loading state
        skeleton_html = "".join("""
        <div class="skeleton-card">
            <div class="skeleton-circle"></div>
            <div class="skeleton-lines">
                <div class="skeleton-line w60"></div>
                <div class="skeleton-line w35"></div>
                <div class="skeleton-line w80"></div>
            </div>
        </div>
        """ for _ in range(5))

        slot = st.empty()
        slot.markdown(skeleton_html, unsafe_allow_html=True)

        all_recs = engine.get_all_recommendations(user_id)

        slot.empty()

        # ── 3 tabs, one per method ─────────────────────────────────────────────
        tab_trending, tab_item_cf, tab_user_cf = st.tabs(
            ["Trending", "Item-Based CF", "User-Based CF"]
        )
        with tab_trending:
            render_method_tab(all_recs["popularity"])
        with tab_item_cf:
            render_method_tab(all_recs["item_cf"])
        with tab_user_cf:
            render_method_tab(all_recs["user_cf"])

        # Toast
        n_methods = sum(1 for r in all_recs.values() if r.available)
        st.markdown(_h(f"""
            <div class="reco-toast" id="reco-toast">
                <span class="toast-check">&#10003;</span>
                <span>{n_methods} methods ready for comparison</span>
            </div>
            <script>
            (function(){{
                var t = document.getElementById('reco-toast');
                if (!t) return;
                setTimeout(function(){{ t.classList.add('show'); }}, 350);
                setTimeout(function(){{ t.classList.remove('show'); }}, 3200);
            }})();
            </script>
        """), unsafe_allow_html=True)

        st.markdown(
            '<div class="app-footer">Popularity · Item-CF · User-CF · Built with Streamlit</div>',
            unsafe_allow_html=True,
        )

# ── WebGL fluid cursor — injected once, active for the full session ──────────
# components.html() runs inside a same-origin iframe; window.parent.document
# gives full access to the Streamlit app's DOM without any sandbox restriction.
components.html("""
<script>
(function () {
'use strict';
/* ── reach into parent (Streamlit) document ── */
var pwin, pdoc;
try { pwin = window.parent; pdoc = pwin.document; } catch(e) { return; }

/* ── remove any previous fluid canvas ── */
var old = pdoc.getElementById('fluid-canvas');
if (old) old.remove();

/* ── create full-screen canvas ── */
var canvas = pdoc.createElement('canvas');
canvas.id = 'fluid-canvas';
canvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:9998;';
pdoc.body.appendChild(canvas);

function resize() {
  canvas.width  = pwin.innerWidth;
  canvas.height = pwin.innerHeight;
}
resize();
pwin.addEventListener('resize', resize);

/* ── WebGL context ── */
var ctxOpts = { alpha:true, depth:false, stencil:false, antialias:false, preserveDrawingBuffer:false };
var gl = canvas.getContext('webgl2', ctxOpts);
var isGL2 = !!gl;
if (!gl) gl = canvas.getContext('webgl', ctxOpts) || canvas.getContext('experimental-webgl', ctxOpts);
if (!gl) { canvas.remove(); return; }

var ext = {};
if (isGL2) {
  ext.cb = gl.getExtension('EXT_color_buffer_float');
  ext.lf = gl.getExtension('OES_texture_float_linear');
} else {
  ext.hf = gl.getExtension('OES_texture_half_float');
  ext.lf = gl.getExtension('OES_texture_half_float_linear');
}
var HF  = isGL2 ? gl.HALF_FLOAT : (ext.hf ? ext.hf.HALF_FLOAT_OES : gl.UNSIGNED_BYTE);
var LIN = ext.lf ? gl.LINEAR : gl.NEAREST;

/* ── FBO format detection ── */
function fbOK(ifmt, fmt, type) {
  var t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, 4, 4, 0, fmt, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  var fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.deleteTexture(t); gl.deleteFramebuffer(fbo);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok;
}
var fmtRGBA, fmtRG, fmtR;
if (isGL2) {
  fmtRGBA = fbOK(gl.RGBA16F,gl.RGBA,HF)?{i:gl.RGBA16F,f:gl.RGBA}:{i:gl.RGBA,f:gl.RGBA};
  fmtRG   = fbOK(gl.RG16F,  gl.RG,  HF)?{i:gl.RG16F,  f:gl.RG}  :fmtRGBA;
  fmtR    = fbOK(gl.R16F,   gl.RED, HF)?{i:gl.R16F,   f:gl.RED} :fmtRG;
} else {
  fmtRGBA = fmtRG = fmtR = {i:gl.RGBA, f:gl.RGBA};
}

/* ── Shaders ── */
var VS = 'precision highp float;attribute vec2 aPosition;varying vec2 vUv,vL,vR,vT,vB;uniform vec2 texelSize;void main(){vUv=aPosition*.5+.5;vL=vUv-vec2(texelSize.x,0.);vR=vUv+vec2(texelSize.x,0.);vT=vUv+vec2(0.,texelSize.y);vB=vUv-vec2(0.,texelSize.y);gl_Position=vec4(aPosition,0.,1.);}';

var FS_DISP  = 'precision highp float;precision highp sampler2D;varying vec2 vUv;uniform sampler2D uTexture;void main(){vec3 C=texture2D(uTexture,vUv).rgb;float a=max(C.r,max(C.g,C.b))*0.35;gl_FragColor=vec4(C*0.35,a);}';

var FS_SPLAT = 'precision highp float;precision highp sampler2D;varying vec2 vUv;uniform sampler2D uTarget;uniform float aspectRatio,radius;uniform vec3 color;uniform vec2 point;void main(){vec2 p=vUv-point;p.x*=aspectRatio;gl_FragColor=vec4(texture2D(uTarget,vUv).xyz+exp(-dot(p,p)/radius)*color,1.);}';

var FS_ADV   = 'precision highp float;precision highp sampler2D;varying vec2 vUv;uniform sampler2D uVelocity,uSource;uniform vec2 texelSize,dyeTexelSize;uniform float dt,dissipation;vec4 bil(sampler2D s,vec2 uv,vec2 ts){vec2 st=uv/ts-.5,i=floor(st),f=fract(st);vec4 a=texture2D(s,(i+vec2(.5,.5))*ts),b=texture2D(s,(i+vec2(1.5,.5))*ts),c=texture2D(s,(i+vec2(.5,1.5))*ts),d=texture2D(s,(i+vec2(1.5,1.5))*ts);return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}void main(){vec2 coord=vUv-dt*bil(uVelocity,vUv,texelSize).xy*texelSize;gl_FragColor=vec4(dissipation*bil(uSource,coord,dyeTexelSize).rgb,1.);}';

var FS_DIV   = 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).x,R=texture2D(uVelocity,vR).x,T=texture2D(uVelocity,vT).y,B=texture2D(uVelocity,vB).y;vec2 C=texture2D(uVelocity,vUv).xy;if(vL.x<0.)L=-C.x;if(vR.x>1.)R=-C.x;if(vT.y>1.)T=-C.y;if(vB.y<0.)B=-C.y;gl_FragColor=vec4(.5*(R-L+T-B),0.,0.,1.);}';

var FS_CURL  = 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity;void main(){gl_FragColor=vec4(.5*(texture2D(uVelocity,vR).y-texture2D(uVelocity,vL).y-texture2D(uVelocity,vT).x+texture2D(uVelocity,vB).x),0.,0.,1.);}';

var FS_VORT  = 'precision highp float;precision highp sampler2D;varying vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity,uCurl;uniform float curl,dt;void main(){float L=texture2D(uCurl,vL).x,R=texture2D(uCurl,vR).x,T=texture2D(uCurl,vT).x,B=texture2D(uCurl,vB).x,C=texture2D(uCurl,vUv).x;vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f=f/(length(f)+.0001)*curl*C;f.y*=-1.;gl_FragColor=vec4(texture2D(uVelocity,vUv).xy+f*dt,0.,1.);}';

var FS_PRES  = 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uPressure,uDivergence;void main(){gl_FragColor=vec4((texture2D(uPressure,vL).x+texture2D(uPressure,vR).x+texture2D(uPressure,vT).x+texture2D(uPressure,vB).x-texture2D(uDivergence,vUv).x)*.25,0.,0.,1.);}';

var FS_GRAD  = 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uPressure,uVelocity;void main(){vec2 v=texture2D(uVelocity,vUv).xy-vec2(texture2D(uPressure,vR).x-texture2D(uPressure,vL).x,texture2D(uPressure,vT).x-texture2D(uPressure,vB).x);gl_FragColor=vec4(v,0.,1.);}';

var FS_CLEAR = 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv;uniform sampler2D uTexture;uniform float value;void main(){gl_FragColor=value*texture2D(uTexture,vUv);}';

/* ── compile + link ── */
function csh(type, src) {
  var s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error('[fluid]', gl.getShaderInfoLog(s)); return null; }
  return s;
}
function mkP(vSrc, fSrc) {
  var vs = csh(gl.VERTEX_SHADER, vSrc), fs = csh(gl.FRAGMENT_SHADER, fSrc);
  if (!vs || !fs) return null;
  var p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs);
  gl.bindAttribLocation(p, 0, 'aPosition');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('[fluid] link:', gl.getProgramInfoLog(p)); return null; }
  var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (var i = 0; i < n; i++) { var info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
  return { p: p, u: u, use: function(){ gl.useProgram(p); } };
}
var P = {
  disp:  mkP(VS, FS_DISP),
  splat: mkP(VS, FS_SPLAT),
  adv:   mkP(VS, FS_ADV),
  div:   mkP(VS, FS_DIV),
  curl:  mkP(VS, FS_CURL),
  vort:  mkP(VS, FS_VORT),
  pres:  mkP(VS, FS_PRES),
  grad:  mkP(VS, FS_GRAD),
  clr:   mkP(VS, FS_CLEAR),
};

/* ── geometry ── */
var vBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, vBuf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,-1,1,1,1,1,-1]), gl.STATIC_DRAW);
var iBuf = gl.createBuffer();
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0,1,2,0,2,3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

function blit(dst) {
  gl.bindBuffer(gl.ARRAY_BUFFER, vBuf);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  if (dst) { gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0,0,dst.width,dst.height); }
  else      { gl.bindFramebuffer(gl.FRAMEBUFFER, null);   gl.viewport(0,0,canvas.width,canvas.height); }
  gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}

/* ── FBO helpers ── */
function mkFBO(w, h, ifmt, fmt, type, filter) {
  gl.activeTexture(gl.TEXTURE0);
  var t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null);
  var fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  gl.viewport(0,0,w,h); gl.clear(gl.COLOR_BUFFER_BIT);
  return { texture:t, fbo:fbo, width:w, height:h, texelSizeX:1/w, texelSizeY:1/h,
           attach:function(id){ gl.activeTexture(gl.TEXTURE0+id); gl.bindTexture(gl.TEXTURE_2D,t); return id; } };
}
function mkDbl(w, h, ifmt, fmt, type, filter) {
  var a = mkFBO(w,h,ifmt,fmt,type,filter), b = mkFBO(w,h,ifmt,fmt,type,filter);
  return { width:w, height:h, texelSizeX:a.texelSizeX, texelSizeY:a.texelSizeY,
           read:a, write:b, swap:function(){ var t=this.read; this.read=this.write; this.write=t; } };
}

/* ── simulation buffers ── */
function simRes(r) {
  var asp = canvas.width/canvas.height; if(asp<1) asp=1/asp;
  var lo=r|0, hi=(r*asp)|0;
  return canvas.width > canvas.height ? {w:hi,h:lo} : {w:lo,h:hi};
}
var sr = simRes(128), dr = simRes(512);
var DYE = mkDbl(dr.w,dr.h, fmtRGBA.i,fmtRGBA.f, HF,LIN);
var VEL = mkDbl(sr.w,sr.h, fmtRG.i,  fmtRG.f,   HF,LIN);
var DIV = mkFBO(sr.w,sr.h, fmtR.i,   fmtR.f,    HF,gl.NEAREST);
var CRL = mkFBO(sr.w,sr.h, fmtR.i,   fmtR.f,    HF,gl.NEAREST);
var PRS = mkDbl(sr.w,sr.h, fmtR.i,   fmtR.f,    HF,gl.NEAREST);

/* ── config ── */
var DENS_DISS = 0.96, VEL_DISS = 0.97, PRESSURE = 0.8, PITER = 12, CURL = 12, SPLAT_F = 4000;

/* ── colour palette (app cyan / violet / pink) ── */
var PAL = [[0.0,0.94,1.0],[0.54,0.36,0.96],[0.96,0.45,0.71]];
var cIdx = 0;
function nextCol() {
  var c = PAL[cIdx++ % PAL.length], v = 0.08 + Math.random()*0.07;
  return [c[0]*v, c[1]*v, c[2]*v];
}

/* ── pointer ── */
var ptr = { x:.5, y:.5, px:.5, py:.5, dx:0, dy:0, down:false, moved:false, color:nextCol() };

function toUV(x,y){ return { u:x/canvas.width, v:1-y/canvas.height }; }

pdoc.addEventListener('mousemove', function(e){
  var uv=toUV(e.clientX,e.clientY), ar=canvas.width/canvas.height;
  ptr.px=ptr.x; ptr.py=ptr.y; ptr.x=uv.u; ptr.y=uv.v;
  ptr.dx=(ptr.x-ptr.px)*ar; ptr.dy=ptr.y-ptr.py;
  ptr.moved=Math.abs(ptr.dx)>0.00005||Math.abs(ptr.dy)>0.00005;
  if(!ptr.down) ptr.color=nextCol();
}, {passive:true});
pdoc.addEventListener('mousedown', function(e){
  var uv=toUV(e.clientX,e.clientY);
  ptr.x=uv.u; ptr.y=uv.v; ptr.down=true; ptr.color=nextCol();
}, {passive:true});
pdoc.addEventListener('mouseup', function(){ ptr.down=false; }, {passive:true});

/* ── splat ── */
function splat(x,y,dx,dy,col) {
  var sp=P.splat; sp.use();
  var ar=canvas.width/canvas.height;
  var r=0.0025; if(ar>1) r*=ar;
  gl.uniform1i(sp.u.uTarget, VEL.read.attach(0));
  gl.uniform1f(sp.u.aspectRatio, ar);
  gl.uniform2f(sp.u.point, x, y);
  gl.uniform3f(sp.u.color, dx, dy, 0);
  gl.uniform1f(sp.u.radius, r);
  blit(VEL.write); VEL.swap();
  gl.uniform1i(sp.u.uTarget, DYE.read.attach(0));
  gl.uniform3f(sp.u.color, col[0], col[1], col[2]);
  blit(DYE.write); DYE.swap();
}

/* ── simulation step ── */
var lastT = performance.now(), lastSplat = 0;
function step(dt) {
  gl.disable(gl.BLEND);

  var now = performance.now();
  if (ptr.moved && now - lastSplat > 40) {
    ptr.moved=false; lastSplat=now;
    splat(ptr.x, ptr.y, ptr.dx*SPLAT_F, ptr.dy*SPLAT_F, ptr.color);
  }

  /* curl */
  var cp=P.curl; cp.use();
  gl.uniform2f(cp.u.texelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(cp.u.uVelocity, VEL.read.attach(0));
  blit(CRL);

  /* vorticity */
  var vp=P.vort; vp.use();
  gl.uniform2f(vp.u.texelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(vp.u.uVelocity, VEL.read.attach(0));
  gl.uniform1i(vp.u.uCurl, CRL.attach(1));
  gl.uniform1f(vp.u.curl, CURL); gl.uniform1f(vp.u.dt, dt);
  blit(VEL.write); VEL.swap();

  /* divergence */
  var dp=P.div; dp.use();
  gl.uniform2f(dp.u.texelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(dp.u.uVelocity, VEL.read.attach(0));
  blit(DIV);

  /* clear pressure */
  var clp=P.clr; clp.use();
  gl.uniform1i(clp.u.uTexture, PRS.read.attach(0));
  gl.uniform1f(clp.u.value, PRESSURE);
  blit(PRS.write); PRS.swap();

  /* pressure solve */
  var pp=P.pres; pp.use();
  gl.uniform2f(pp.u.texelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(pp.u.uDivergence, DIV.attach(0));
  for (var i=0; i<PITER; i++) {
    gl.uniform1i(pp.u.uPressure, PRS.read.attach(1));
    blit(PRS.write); PRS.swap();
  }

  /* gradient subtract */
  var gp=P.grad; gp.use();
  gl.uniform2f(gp.u.texelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(gp.u.uPressure, PRS.read.attach(0));
  gl.uniform1i(gp.u.uVelocity, VEL.read.attach(1));
  blit(VEL.write); VEL.swap();

  /* advect velocity */
  var ap=P.adv; ap.use();
  gl.uniform2f(ap.u.texelSize,    VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform2f(ap.u.dyeTexelSize, VEL.texelSizeX, VEL.texelSizeY);
  gl.uniform1i(ap.u.uVelocity, VEL.read.attach(0));
  gl.uniform1i(ap.u.uSource,   VEL.read.attach(0));
  gl.uniform1f(ap.u.dt, dt); gl.uniform1f(ap.u.dissipation, VEL_DISS);
  blit(VEL.write); VEL.swap();

  /* advect dye */
  gl.uniform2f(ap.u.dyeTexelSize, DYE.texelSizeX, DYE.texelSizeY);
  gl.uniform1i(ap.u.uVelocity, VEL.read.attach(0));
  gl.uniform1i(ap.u.uSource,   DYE.read.attach(1));
  gl.uniform1f(ap.u.dissipation, DENS_DISS);
  blit(DYE.write); DYE.swap();
}

/* ── render to screen ── */
function render() {
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0,0,canvas.width,canvas.height);
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
  var dp=P.disp; dp.use();
  gl.uniform1i(dp.u.uTexture, DYE.read.attach(0));
  blit(null);
}

/* ── animation loop ── */
function loop() {
  var now=performance.now(), dt=Math.min((now-lastT)/1000, 0.016667);
  lastT=now;
  step(dt); render();
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
}());
</script>
""", height=0, scrolling=False)
