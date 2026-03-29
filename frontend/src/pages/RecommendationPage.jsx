import { useState, useEffect, useRef } from "react";
import Layout from "../components/Layout";
import StatCard from "../components/StatCard";
import SkeletonCard from "../components/SkeletonCard";
import ProductCard from "../components/ProductCard";
import Toast from "../components/Toast";
import BackButton from "../components/BackButton";

const TABS = [
  { key: "popularity", label: "Trending" },
  { key: "item_cf", label: "Item-Based CF" },
  { key: "user_cf", label: "User-Based CF" },
];

export default function RecommendationPage() {
  const [stats, setStats] = useState(null);
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState(null);
  const [toast, setToast] = useState(null);
  const [activeTab, setActiveTab] = useState("popularity");
  const [allUserIds, setAllUserIds] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const inputRef = useRef(null);
  const comboboxRef = useRef(null);

  // Load dataset stats for sidebar on mount
  useEffect(() => {
    fetch("/api/stats")
      .then((r) => r.json())
      .then(setStats)
      .catch(() => {});
  }, []);

  // Load all user IDs for dropdown
  useEffect(() => {
    fetch("/api/users")
      .then((r) => r.json())
      .then((d) => setAllUserIds(d.users || []))
      .catch(() => {});
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    function handleOutside(e) {
      if (comboboxRef.current && !comboboxRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Derived filtered list for dropdown
  const filteredIds = userId.trim()
    ? allUserIds
        .filter((id) => id.toLowerCase().includes(userId.toLowerCase()))
        .slice(0, 80)
    : allUserIds.slice(0, 80);

  function selectUser(id) {
    setUserId(id);
    setShowDropdown(false);
    setHighlightIdx(-1);
  }

  function handleKeyDown(e) {
    if (!showDropdown || filteredIds.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, filteredIds.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter" && highlightIdx >= 0) {
      e.preventDefault();
      selectUser(filteredIds[highlightIdx]);
    } else if (e.key === "Escape") {
      setShowDropdown(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setShowDropdown(false);
    const uid = userId.trim();
    if (!uid) {
      setError("Please enter a Customer ID.");
      return;
    }

    setError("");
    setResults(null);
    setLoading(true);
    setActiveTab("popularity");

    try {
      const res = await fetch(
        `/api/recommend?user_id=${encodeURIComponent(uid)}`,
      );
      const data = await res.json();

      if (!data.exists) {
        setError(`Customer ID "${uid}" was not found in the dataset.`);
        return;
      }

      setResults(data.results);
      const available = Object.values(data.results).filter(
        (r) => r.available,
      ).length;
      setToast(`${available} methods ready for comparison`);
    } catch {
      setError(
        "Failed to reach the recommendation engine. Is the Flask server running?",
      );
    } finally {
      setLoading(false);
    }
  }

  // ── Sidebar ──────────────────────────────────────────────────────────────
  const sidebar = (
    <>
      <h2
        className="font-bold text-white text-[0.9rem] mb-4"
        style={{ fontFamily: "Sora, sans-serif" }}
      >
        Dataset Stats
      </h2>

      {stats ? (
        <div className="flex flex-col gap-[10px]">
          <StatCard
            label="Total Users"
            value={stats.users.toLocaleString()}
            accent="cyan"
          />
          <StatCard
            label="Total Products"
            value={stats.products.toLocaleString()}
            accent="violet"
          />
          <StatCard
            label="Interactions"
            value={stats.interactions.toLocaleString()}
            accent="pink"
          />
          <StatCard
            label="Matrix Sparsity"
            value={`${(stats.sparsity * 100).toFixed(1)}%`}
            accent="emerald"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-[10px]">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton-shimmer h-[68px] rounded-[14px]" />
          ))}
        </div>
      )}

      {/* Model badge */}
      <div
        className="mt-[1.4rem] pt-[1.2rem]"
        style={{ borderTop: "1px solid var(--border)" }}
      >
        <div
          className="inline-flex items-center gap-[7px] px-3 py-[6px] rounded-[20px]
                     text-[0.71rem] font-medium"
          style={{
            fontFamily: "Inter, sans-serif",
            border: "1px solid rgba(0,240,255,0.18)",
            background: "rgba(0,240,255,0.05)",
            color: "var(--accent-cyan)",
          }}
        >
          <div
            className="w-[6px] h-[6px] rounded-full flex-shrink-0"
            style={{
              background: "var(--accent-cyan)",
              animation: "pulseDot 2s ease-in-out infinite",
            }}
          />
          Popularity · Item-CF · User-CF
        </div>
        <p
          className="text-[0.65rem] text-[#4b5563] mt-2 leading-relaxed"
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          Cosine similarity models built with R.
        </p>
      </div>
    </>
  );

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
    <BackButton />
    <Layout sidebar={sidebar}>
      {/* Page header */}
      <h1 className="gradient-title mb-3">Product Recommender</h1>
      <p
        className="text-[0.98rem] leading-relaxed mb-8"
        style={{ fontFamily: "Inter, sans-serif", color: "#6b7280" }}
      >
        Enter a Customer ID to compare{" "}
        <span className="font-medium" style={{ color: "var(--accent-cyan)" }}>
          three recommendation methods side by side
        </span>{" "}
        — trending, item-based CF, and user-based CF — powered by
        cosine-similarity models built with R.
      </p>

      {/* Input form */}
      <form onSubmit={handleSubmit}>
        <label
          className="block text-[0.7rem] font-semibold uppercase tracking-[0.1em]
                     text-[#6b7280] mb-[6px]"
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          Customer ID
        </label>

        {/* Combobox wrapper */}
        <div ref={comboboxRef} style={{ position: "relative" }}>
          <input
            ref={inputRef}
            type="text"
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setShowDropdown(true);
              setHighlightIdx(-1);
            }}
            onFocus={() => setShowDropdown(true)}
            onKeyDown={handleKeyDown}
            placeholder="Search or select a Customer ID…"
            className="w-full rounded-[14px] px-[1.1rem] py-[0.75rem]
                       text-[0.88rem] text-white outline-none
                       transition-all duration-[250ms]"
            style={{
              fontFamily: '"JetBrains Mono", ui-monospace, monospace',
              background: showDropdown
                ? "rgba(0,240,255,0.03)"
                : "rgba(255,255,255,0.04)",
              border: showDropdown
                ? "1.5px solid var(--accent-cyan)"
                : "1.5px solid rgba(255,255,255,0.08)",
              boxShadow: showDropdown ? "var(--glow-cyan)" : "none",
            }}
          />

          {/* Dropdown list */}
          {showDropdown && filteredIds.length > 0 && (
            <ul
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 0,
                right: 0,
                zIndex: 50,
                maxHeight: "220px",
                overflowY: "auto",
                background: "rgba(6,6,20,0.97)",
                border: "1.5px solid rgba(0,240,255,0.25)",
                borderRadius: "14px",
                padding: "4px 0",
                listStyle: "none",
                margin: 0,
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                fontSize: "0.82rem",
                boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
              }}
            >
              {filteredIds.map((id, i) => (
                <li
                  key={id}
                  onMouseDown={() => selectUser(id)}
                  onMouseEnter={() => setHighlightIdx(i)}
                  onMouseLeave={() => setHighlightIdx(-1)}
                  style={{
                    padding: "0.5rem 1.1rem",
                    cursor: "pointer",
                    color: i === highlightIdx ? "#06060f" : "#cbd5e1",
                    background:
                      i === highlightIdx
                        ? "linear-gradient(135deg, #00f0ff, #00c4cc)"
                        : "transparent",
                    borderRadius:
                      i === 0
                        ? "10px 10px 0 0"
                        : i === filteredIds.length - 1
                          ? "0 0 10px 10px"
                          : "0",
                    transition: "background 0.1s, color 0.1s",
                  }}
                >
                  {id}
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="mt-4 rounded-[14px] px-8 py-3 text-[0.9rem] font-bold
                     text-[#06060f] cursor-pointer border-none
                     transition-all duration-[250ms]
                     hover:-translate-y-0.5 hover:shadow-btn-hover
                     active:translate-y-0 active:shadow-none
                     disabled:opacity-60 disabled:cursor-not-allowed disabled:translate-y-0"
          style={{
            fontFamily: "Inter, sans-serif",
            background: "linear-gradient(135deg, #00f0ff, #00c4cc)",
          }}
        >
          {loading ? "Searching…" : "Get Recommendations →"}
        </button>
      </form>

      {/* Error banner */}
      {error && (
        <div
          className="mt-4 px-4 py-3 rounded-[12px] text-[0.9rem] text-[#e8eaed]"
          style={{
            fontFamily: "Inter, sans-serif",
            background: "rgba(139,92,246,0.07)",
            border: "1px solid rgba(139,92,246,0.2)",
          }}
        >
          {error}
        </div>
      )}

      {/* Skeleton loading state */}
      {loading && (
        <div className="mt-6">
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      )}

      {/* Results */}
      {results && !loading && (
        <div className="mt-6">
          {/* Tab bar */}
          <div
            className="flex gap-1 mb-5 p-1 rounded-[12px]"
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border)",
            }}
          >
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 py-2 text-[0.82rem] font-medium rounded-[9px]
                            transition-all duration-200 border-none cursor-pointer
                            ${
                              activeTab === tab.key
                                ? "text-[#e8eaed] bg-white/[0.07]"
                                : "text-[#6b7280] hover:text-[#9ca3af] bg-transparent"
                            }`}
                style={{ fontFamily: "Inter, sans-serif" }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Active tab content */}
          <MethodTab
            result={results[activeTab]}
            method={activeTab}
            fallbackResult={
              activeTab !== "popularity" ? results.popularity : null
            }
          />
        </div>
      )}

      {/* Toast */}
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </Layout>
    </>
  );
}

// ── MethodTab ──────────────────────────────────────────────────────────────

function MethodTab({ result, method, fallbackResult }) {
  if (!result) return null;

  if (!result.available || !result.items?.length) {
    return (
      <div>
        {/* Notice banner */}
        <div
          className="rounded-[12px] border px-4 py-3 mb-4 flex items-start gap-3"
          style={{
            background: "rgba(251,191,36,0.05)",
            borderColor: "rgba(251,191,36,0.2)",
          }}
        >
          <div
            className="flex-shrink-0 mt-0.5 text-[0.8rem]"
            style={{ color: "rgba(251,191,36,0.7)" }}
          >
            ⚠
          </div>
          <div>
            <p
              className="text-[0.82rem] font-medium mb-0.5"
              style={{
                fontFamily: "Inter, sans-serif",
                color: "rgba(251,191,36,0.8)",
              }}
            >
              Not enough data to personalize yet
            </p>
            <p
              className="text-[0.7rem]"
              style={{
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                color: "#4b5563",
              }}
            >
              This user has fewer than 3 ratings. We need a few more ratings to
              understand their preferences and generate personalized
              recommendations.
            </p>
            <p
              className="text-[0.7rem] mt-1"
              style={{
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                color: "#4b5563",
              }}
            >
              In the meantime, we&apos;re showing the most popular products in
              the catalog.
            </p>
          </div>
        </div>

        {/* Fallback popularity items */}
        {fallbackResult?.items?.length > 0 && (
          <div>
            <p
              className="text-[0.65rem] font-semibold uppercase tracking-[0.08em] mb-[0.5rem]"
              style={{ fontFamily: "Inter, sans-serif", color: "#4b5563" }}
            >
              Showing popular products (not personalized)
            </p>
            {fallbackResult.items.map(([pid, score], i) => (
              <ProductCard
                key={pid}
                rank={i + 1}
                productId={pid}
                productName={fallbackResult.names?.[i] ?? ""}
                score={score}
                method="popularity"
                explanation={null}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {result.items.map(([pid, score], i) => {
        const name = result.names?.[i] ?? "";
        const expl = result.explanations?.[i] ?? null;
        return (
          <ProductCard
            key={pid}
            rank={i + 1}
            productId={pid}
            productName={name}
            score={score}
            method={method}
            explanation={expl}
          />
        );
      })}
      <p
        className="text-[0.62rem] italic text-center mt-[0.8rem]"
        style={{ fontFamily: "Inter, sans-serif", color: "#374151" }}
      >
        Scores are relative within this list — not absolute predictions of user
        preference.
      </p>
    </div>
  );
}
