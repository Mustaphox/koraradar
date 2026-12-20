/* ==========================================================================
   رادار الكرة — Pro Glassmorphism Dashboard Frontend (Zero API Keys)
   Collapsible Desktop Sidebar + Mobile Slide-over Menu + 5 Organized Pages
   Includes Real Corners & Yellow Cards Analytics
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "kora_radar_theme",
    sidebarCollapsed: "kora_radar_sidebar_collapsed",
    favMatches: "kora_radar_fav_matches",
    favPicks: "kora_radar_fav_picks",
  };

  const DATA_CANDIDATES = [
    "./data/today_matches.json",
    "../data/today_matches.json",
  ];

  const PAGE_META = {
    matches: {
      title: "مباريات اليوم",
      subtitle: "تحليل إحصائي شامل للأهداف والركنيات والبطاقات الصفراء",
    },
    "top-picks": {
      title: "أقوى الاحتمالات",
      subtitle: "تصفية تفاعلية لأعلى القراءات في الأهداف والفرص والركنيات والبطاقات",
    },
    stats: {
      title: "الركنيات والبطاقات الصفراء",
      subtitle: "متوسطات حقيقية ومعدلات متوقعة مستخرجة من أحدث مباريات الموسم",
    },
    track: {
      title: "سجل المصداقية",
      subtitle: "تتبع شفاف لأداء الاحتمالات التاريخية ومنهجية الحساب",
    },
    favorites: {
      title: "المفضلة",
      subtitle: "مبارياتك واحتمالاتك المحفوظة تلقائياً في متصفحك",
    },
  };

  const TEAM_COLORS = [
    "#2aa381", "#4b7fd1", "#7c67c9", "#c95b6e", "#d4943a",
    "#2f9aa8", "#be5b8b", "#5c6bc0", "#2f8f7b", "#cc7343",
  ];

  const USER_TZ = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
  })();

  const TIME_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const UPDATED_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const FULL_DT_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const TZ_LABEL = (() => {
    try {
      const p = new Intl.DateTimeFormat("en", { timeZone: USER_TZ, timeZoneName: "shortOffset" }).formatToParts(new Date());
      return p.find((x) => x.type === "timeZoneName")?.value || "توقيتك المحلي";
    } catch { return "توقيتك المحلي"; }
  })();

  const state = {
    dataset: null,
    activeView: "matches",
    search: "",
    statusFilter: "all",
    leagueFilter: "all",
    threshold: 80,
    marketFilter: "all",
    sortBy: "probability",
    statsSort: "corners",
    formMode: "overall",
    selectedMatchId: null,
    favTab: "matches",
    favMatches: loadJson(STORAGE_KEYS.favMatches, []),
    favPicks: loadJson(STORAGE_KEYS.favPicks, []),
  };

  const $ = (id) => document.getElementById(id);

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }

  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function hashColor(name) {
    let h = 0;
    const s = String(name || "FC");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return TEAM_COLORS[Math.abs(h) % TEAM_COLORS.length];
  }

  function initials(ar, en) {
    return (ar || en || "؟").trim().replace(/^ال/, "").slice(0, 2);
  }

  function renderLogo(team) {
    const color = hashColor(team.name || team.name_ar);
    const ini = esc(initials(team.name_ar, team.name));
    if (team.logo) {
      return `<div class="team-logo-wrap">
        <img src="${esc(team.logo)}" alt="${esc(team.name_ar)}" loading="lazy"
             onerror="this.parentElement.innerHTML='<span class=&quot;team-monogram&quot; style=&quot;background:${color}&quot;>${ini}</span>'" />
      </div>`;
    }
    return `<div class="team-logo-wrap"><span class="team-monogram" style="background:${color}">${ini}</span></div>`;
  }

  function renderMiniCrest(team) {
    const color = hashColor(team.name || team.name_ar);
    const ini = esc(initials(team.name_ar, team.name));
    if (team.logo) {
      return `<span class="mini-crest">
        <img src="${esc(team.logo)}" alt="${esc(team.name_ar)}" loading="lazy"
             onerror="this.parentElement.innerHTML='<span class=&quot;team-monogram&quot; style=&quot;font-size:0.62rem;border-radius:6px;background:${color}&quot;>${ini}</span>'" />
      </span>`;
    }
    return `<span class="mini-crest"><span class="team-monogram" style="font-size:0.62rem;border-radius:6px;background:${color}">${ini}</span></span>`;
  }

  function starSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>`;
  }

  function probTier(pct) {
    if (pct >= 80) return "high";
    if (pct >= 65) return "med";
    if (pct >= 45) return "low";
    return "danger";
  }

  function parseUtc(isoStr) {
    if (!isoStr) return null;
    const raw = String(isoStr).trim();
    const norm = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
    const d = new Date(norm);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function fmtTime(iso) {
    const d = parseUtc(iso);
    return d ? TIME_FMT.format(d) : "—";
  }

  function fmtUpdated(iso) {
    const d = parseUtc(iso);
    return d ? UPDATED_FMT.format(d) : "غير معروف";
  }

  function fmtFullDt(iso) {
    const d = parseUtc(iso);
    return d ? `${FULL_DT_FMT.format(d)} (${TZ_LABEL})` : "—";
  }

  function effStatus(m) {
    const raw = m.status || "upcoming";
    if (raw === "live" || raw === "finished" || raw === "postponed") return raw;
    const k = parseUtc(m.kickoff);
    if (!k) return raw;
    const diffMin = (Date.now() - k.getTime()) / 60000;
    if (diffMin >= 0 && diffMin <= 115) return "live";
    return "upcoming";
  }

  function statusLabel(m) {
    const eff = effStatus(m);
    if (eff === "live") {
      if (m.status === "live" && m.minute) return { cls: "live", text: `مباشر ${m.minute}'` };
      return { cls: "live", text: m.status === "live" ? "مباشر الآن" : `جارية (${fmtTime(m.kickoff)})` };
    }
    if (eff === "finished") return { cls: "finished", text: "انتهت" };
    if (eff === "postponed") return { cls: "finished", text: "مؤجلة" };
    const k = parseUtc(m.kickoff);
    const localTime = fmtTime(m.kickoff);
    if (k) {
      const ahead = Math.round((k.getTime() - Date.now()) / 60000);
      if (ahead > 0 && ahead <= 90) return { cls: "upcoming", text: `${localTime} (بعد ${ahead} د)` };
    }
    return { cls: "upcoming", text: localTime };
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  // Theme & Sidebar state
  function applyTheme(t) {
    const theme = t === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#eaf0f7" : "#0c1421");
    $("sideThemeLabel").textContent = theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن";
    try { localStorage.setItem(STORAGE_KEYS.theme, theme); } catch { /* ignore */ }
  }

  function isDesktop() {
    return window.matchMedia("(min-width: 980px)").matches;
  }

  function toggleSidebar() {
    if (isDesktop()) {
      const collapsed = $("appShell").classList.toggle("sidebar-collapsed");
      saveJson(STORAGE_KEYS.sidebarCollapsed, collapsed);
    } else {
      const open = $("sidebar").classList.toggle("mobile-open");
      $("sidebarBackdrop").hidden = !open;
      document.body.style.overflow = open ? "hidden" : "";
    }
  }

  function closeMobileSidebar() {
    $("sidebar").classList.remove("mobile-open");
    $("sidebarBackdrop").hidden = true;
    document.body.style.overflow = "";
  }

  // Favorites
  const makePickKey = (mid, key) => `${mid}::${key}`;
  const isMatchFav = (mid) => state.favMatches.includes(mid);
  const isPickFav = (mid, key) => state.favPicks.includes(makePickKey(mid, key));

  function updateFavBadges() {
    const total = state.favMatches.length + state.favPicks.length;
    $("favCountBadge").textContent = String(total);
    $("favCountBadge").hidden = total === 0;
    $("sideCountFavs").textContent = String(total);
  }

  function toggleFavMatch(mid) {
    const i = state.favMatches.indexOf(mid);
    if (i >= 0) { state.favMatches.splice(i, 1); showToast("تمت إزالة المباراة من المفضلة"); }
    else { state.favMatches.unshift(mid); showToast("تم حفظ المباراة في المفضلة"); }
    saveJson(STORAGE_KEYS.favMatches, state.favMatches);
    updateFavBadges();
    renderMatches();
    renderFavoritesPage();
  }

  function toggleFavPick(mid, key) {
    const k = makePickKey(mid, key);
    const i = state.favPicks.indexOf(k);
    if (i >= 0) { state.favPicks.splice(i, 1); showToast("تمت إزالة الاحتمال من المفضلة"); }
    else { state.favPicks.unshift(k); showToast("تم حفظ الاحتمال في المفضلة"); }
    saveJson(STORAGE_KEYS.favPicks, state.favPicks);
    updateFavBadges();
    renderTopPicks();
    renderFavoritesPage();
    if (state.selectedMatchId === mid) renderMatchModal(mid);
  }

  // Combined markets helper (core + corners + cards)
  function allMarketsForMatch(m) {
    return [...(m.probabilities || []), ...(m.special_markets || [])];
  }

  // Load JSON
  async function loadData() {
    let lastErr = null;
    for (const p of DATA_CANDIDATES) {
      try {
        const res = await fetch(`${p}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) continue;
        const json = await res.json();
        if (json && Array.isArray(json.matches)) return json;
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error("Could not load today_matches.json");
  }

  // Global KPIs & Sidebar Live Summary
  function renderOverviewMeta() {
    const meta = state.dataset.meta || {};
    const matches = state.dataset.matches || [];
    const updated = fmtUpdated(meta.last_updated);

    $("lastUpdatedText").textContent = `آخر تحديث: ${updated}`;
    $("lastUpdatedBadge").title = `آخر تحديث بتوقيتك المحلي: ${fmtFullDt(meta.last_updated)}`;
    $("sideUpdatedText").textContent = `محدّث: ${updated}`;

    const banner = $("noticeBanner");
    if (meta.is_sample_data) {
      banner.hidden = false;
      banner.classList.remove("live-mode");
      $("noticeTag").textContent = "معاينة تجريبية";
      $("noticeText").textContent = meta.note_ar || "";
    } else if (meta.note_ar) {
      banner.hidden = false;
      banner.classList.add("live-mode");
      $("noticeTag").textContent = meta.mode === "light" ? "تحديث خفيف" : "تحديث حي";
      $("noticeText").textContent = meta.note_ar;
    } else {
      banner.hidden = true;
    }

    const q = $("quotaPill");
    if (!meta.is_sample_data && meta.provider === "espn") {
      q.hidden = false;
      q.textContent = "بيانات الموسم الحالي (2026-27)";
    } else if (meta.quota && !meta.is_sample_data) {
      q.hidden = false;
      q.textContent = `استهلاك اليوم: ${meta.quota.requests_used_today}/${meta.quota.daily_budget}`;
    } else {
      q.hidden = true;
    }

    const leagues = new Set(matches.map((m) => m.league?.name_ar).filter(Boolean)).size;
    const liveCount = matches.filter((m) => effStatus(m) === "live").length;
    const highCount = matches.reduce((acc, m) => acc + allMarketsForMatch(m).filter((p) => p.probability >= 80).length, 0);

    const cVals = matches.map((m) => m.stats?.corners?.expected_total).filter((v) => typeof v === "number");
    const yVals = matches.map((m) => m.stats?.cards?.expected_total).filter((v) => typeof v === "number");
    const avgC = cVals.length ? (cVals.reduce((a, b) => a + b, 0) / cVals.length).toFixed(1) : "—";
    const avgY = yVals.length ? (yVals.reduce((a, b) => a + b, 0) / yVals.length).toFixed(1) : "—";

    const tr = state.dataset.track_record || {};
    const rate80 = Number(tr.high_80_total || 0) > 0 ? `${Number(tr.hit_rate_80).toFixed(0)}%` : "—";

    $("kpiTotalMatches").textContent = String(matches.length);
    $("kpiLeaguesSub").textContent = `عبر ${leagues} بطولات`;
    $("kpiHighPicks").textContent = String(highCount);
    $("kpiAvgCorners").textContent = avgC;
    $("kpiAvgCards").textContent = avgY;

    $("sideCountMatches").textContent = String(matches.length);
    $("sideCountStats").textContent = String(cVals.length);
    $("sideTrackRate").textContent = rate80;
    $("sideStatLeagues").textContent = String(leagues);
    $("sideStatLive").textContent = String(liveCount);
    $("sideStatHigh").textContent = String(highCount);
    $("sideStatCorners").textContent = avgC;
    $("sideStatCards").textContent = avgY;
  }

  // Page 1: Matches
  function renderLeagueFilters() {
    const matches = state.dataset.matches || [];
    const prio = new Map();
    const counts = new Map();
    matches.forEach((m) => {
      const name = m.league?.name_ar;
      if (!name) return;
      if (!prio.has(name)) prio.set(name, m.league.priority || 50);
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    const sorted = [...prio.entries()].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    $("leagueFilterGroup").innerHTML = [
      `<button class="pill ${state.leagueFilter === "all" ? "active" : ""}" data-league="all" type="button">كل البطولات <span class="pill-count">${matches.length}</span></button>`,
      ...sorted.map((lg) => `<button class="pill ${state.leagueFilter === lg ? "active" : ""}" data-league="${esc(lg)}" type="button">${esc(lg)} <span class="pill-count">${counts.get(lg) || 0}</span></button>`),
    ].join("");
  }

  function filteredMatches() {
    const q = state.search.trim().toLowerCase();
    return (state.dataset.matches || []).filter((m) => {
      if (state.statusFilter !== "all" && effStatus(m) !== state.statusFilter) return false;
      if (state.leagueFilter !== "all" && m.league?.name_ar !== state.leagueFilter) return false;
      if (q) {
        const hay = [m.home?.name_ar, m.home?.name, m.away?.name_ar, m.away?.name, m.league?.name_ar, m.league?.name].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderMatches() {
    const all = state.dataset.matches || [];
    const list = filteredMatches();
    $("matchesSummaryLine").textContent = list.length === all.length
      ? `عرض جميع مباريات اليوم (${all.length} مباراة)`
      : `عرض ${list.length} من أصل ${all.length} مباراة`;

    if (!list.length) {
      $("matchesGrid").innerHTML = "";
      $("matchesEmpty").hidden = false;
      return;
    }
    $("matchesEmpty").hidden = true;

    $("matchesGrid").innerHTML = list.map((m) => {
      const st = statusLabel(m);
      const eff = effStatus(m);
      const fav = isMatchFav(m.id);
      const top = m.top_pick || (m.probabilities && m.probabilities[0]);
      const tier = top ? probTier(top.probability) : "low";
      const hasScore = m.score && m.score.home !== null && m.score.away !== null;
      const xg = m.stats?.xg_total;
      const cTot = m.stats?.corners?.available ? m.stats.corners.expected_total : null;
      const yTot = m.stats?.cards?.available ? m.stats.cards.expected_total : null;

      const flags = [];
      if (m.stats?.congestion?.any) flags.push(`<span class="flag-pill congestion">⚡ ضغط مباريات</span>`);
      if (m.stats?.h2h?.age_warning) flags.push(`<span class="flag-pill">⏳ مواجهات قديمة</span>`);

      return `
        <article class="match-card" data-match-id="${esc(m.id)}" tabindex="0" role="button">
          <div class="match-card-top">
            <span class="league-tag">${esc(m.league?.name_ar || "")}</span>
            <div class="top-right-group">
              <span class="status-chip ${st.cls}" title="${esc(fmtFullDt(m.kickoff))}">
                ${eff === "live" ? '<span class="live-dot-sm"></span>' : ""}${esc(st.text)}
              </span>
              <button class="fav-star-btn ${fav ? "active" : ""}" data-fav-match="${esc(m.id)}" type="button" aria-label="حفظ المباراة">${starSvg()}</button>
            </div>
          </div>

          <div class="teams-row">
            <div class="team-col">${renderLogo(m.home)}<span class="team-name">${esc(m.home.name_ar)}</span></div>
            <div class="center-score">
              ${hasScore ? `<span class="score-text">${esc(m.score.home)} - ${esc(m.score.away)}</span>` : `<span class="vs-pill">VS</span>`}
            </div>
            <div class="team-col">${renderLogo(m.away)}<span class="team-name">${esc(m.away.name_ar)}</span></div>
          </div>

          <div class="card-mini-stats">
            <div class="mini-stat-chip"><span>⚽ xG</span><strong>${xg != null ? Number(xg).toFixed(1) : "—"}</strong></div>
            <div class="mini-stat-chip"><span>🚩 ركنيات</span><strong class="text-info">${cTot != null ? Number(cTot).toFixed(1) : "—"}</strong></div>
            <div class="mini-stat-chip"><span>🟨 بطاقات</span><strong class="text-amber">${yTot != null ? Number(yTot).toFixed(1) : "—"}</strong></div>
          </div>

          ${flags.length ? `<div class="card-flags">${flags.join("")}</div>` : ""}

          ${top ? `
            <div class="card-top-pick">
              <div class="pick-meta">
                <div class="pick-kicker">
                  <span>أعلى احتمال</span>
                  <span class="conf-badge conf-${esc(top.confidence)}">${esc(top.confidence_ar)}</span>
                </div>
                <span class="pick-label">${esc(top.short_ar)}</span>
              </div>
              <span class="prob-badge prob-${tier}">${esc(top.probability)}%</span>
            </div>` : ""}
        </article>`;
    }).join("");
  }

  // Page 2: Top Picks (including Corners & Cards!)
  function filteredTopPicks() {
    const out = [];
    for (const m of state.dataset.matches || []) {
      for (const p of allMarketsForMatch(m)) {
        if (p.probability < state.threshold) continue;
        if (state.marketFilter !== "all" && p.category !== state.marketFilter) continue;
        out.push({ match: m, pick: p });
      }
    }
    if (state.sortBy === "kickoff") {
      out.sort((a, b) => (a.match.kickoff || "").localeCompare(b.match.kickoff || "") || b.pick.probability - a.pick.probability);
    } else {
      out.sort((a, b) => b.pick.probability - a.pick.probability || (a.match.kickoff || "").localeCompare(b.match.kickoff || ""));
    }
    return out;
  }

  function renderTopPicks() {
    $("thresholdReadout").textContent = `${state.threshold}%`;
    const list = filteredTopPicks();
    $("sideCountPicks").textContent = String(list.length);
    $("picksSummaryBar").textContent = `عرض ${list.length} احتمال بنسبة ${state.threshold}% أو أعلى عبر ${new Set(list.map((x) => x.match.id)).size} مباراة.`;

    if (!list.length) {
      $("topPicksGrid").innerHTML = "";
      $("topPicksEmpty").hidden = false;
      return;
    }
    $("topPicksEmpty").hidden = true;

    $("topPicksGrid").innerHTML = list.map(({ match: m, pick: p }) => {
      const st = statusLabel(m);
      const tier = probTier(p.probability);
      const fav = isPickFav(m.id, p.market_key);
      const catTag = p.category === "corners" ? "🚩 ركنيات" : p.category === "cards" ? "🟨 بطاقات" : "";

      return `
        <article class="pick-card">
          <div class="pick-card-head">
            <div class="pick-teams-inline" data-open-match="${esc(m.id)}">
              <div class="mini-crest-pair">${renderMiniCrest(m.home)}${renderMiniCrest(m.away)}</div>
              <div>
                <h3 class="pick-match-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</h3>
                <div class="pick-match-sub">
                  <span>${esc(m.league?.name_ar || "")}</span>
                  <span>•</span>
                  <span class="status-chip ${st.cls}">${esc(st.text)}</span>
                </div>
              </div>
            </div>
            <button class="fav-star-btn ${fav ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button" aria-label="حفظ الاحتمال">${starSvg()}</button>
          </div>
          <div class="pick-card-mid">
            <div>
              <div class="pick-market-name">${catTag ? `${catTag} • ` : ""}${esc(p.label_ar)}</div>
              <span class="conf-badge conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span>
            </div>
            <span class="prob-badge prob-${tier}">${esc(p.probability)}%</span>
          </div>
          <p class="pick-reason">${esc(p.reason_ar)}</p>
          <div class="pick-card-foot">
            <span class="drawer-item-sub">${m.stats?.h2h?.age_warning ? "⏳ ملاحظة: H2H قديمة" : "✓ بيانات الموسم الحالي"}</span>
            <button class="link-btn" data-open-match="${esc(m.id)}" type="button">تفاصيل المباراة ←</button>
          </div>
        </article>`;
    }).join("");
  }

  // Page 3: Corners & Yellow Cards Dedicated Page
  function renderStatsPage() {
    const matches = (state.dataset.matches || []).filter(
      (m) => m.stats?.corners?.available || m.stats?.cards?.available
    );
    $("statsCoverageText").textContent = `بيانات متاحة لـ ${matches.length} من أصل ${(state.dataset.matches || []).length} مباراة`;

    if (!matches.length) {
      $("statsCardsGrid").innerHTML = "";
      $("statsEmpty").hidden = false;
      return;
    }
    $("statsEmpty").hidden = true;

    const sorted = [...matches];
    if (state.statsSort === "cards") {
      sorted.sort((a, b) => (b.stats?.cards?.expected_total || 0) - (a.stats?.cards?.expected_total || 0));
    } else if (state.statsSort === "kickoff") {
      sorted.sort((a, b) => (a.kickoff || "").localeCompare(b.kickoff || ""));
    } else {
      sorted.sort((a, b) => (b.stats?.corners?.expected_total || 0) - (a.stats?.corners?.expected_total || 0));
    }

    $("statsCardsGrid").innerHTML = sorted.map((m) => {
      const st = statusLabel(m);
      const c = m.stats?.corners || {};
      const y = m.stats?.cards || {};
      const cLines = (m.special_markets || []).filter((x) => x.category === "corners").sort((a, b) => a.market_key.localeCompare(b.market_key));
      const yLines = (m.special_markets || []).filter((x) => x.category === "cards").sort((a, b) => a.market_key.localeCompare(b.market_key));

      return `
        <article class="stat-match-card">
          <div class="pick-card-head">
            <div class="pick-teams-inline" data-open-match="${esc(m.id)}">
              <div class="mini-crest-pair">${renderMiniCrest(m.home)}${renderMiniCrest(m.away)}</div>
              <div>
                <h3 class="pick-match-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</h3>
                <div class="pick-match-sub">
                  <span>${esc(m.league?.name_ar || "")}</span>
                  <span>•</span>
                  <span class="status-chip ${st.cls}">${esc(st.text)}</span>
                </div>
              </div>
            </div>
            <button class="link-btn" data-open-match="${esc(m.id)}" type="button">التفاصيل ←</button>
          </div>

          <div class="stat-card-metrics">
            <div class="discipline-box">
              <div class="discipline-head"><span>🚩 الركنيات</span><strong class="discipline-total text-info">${c.available ? Number(c.expected_total).toFixed(1) : "—"}</strong></div>
              ${c.available ? `
                <div class="discipline-split"><span>${esc(m.home.name_ar)}: <strong>${c.home.avg_for}</strong></span><span>${esc(m.away.name_ar)}: <strong>${c.away.avg_for}</strong></span></div>
                <div class="discipline-lines">${cLines.map((l) => `<span class="line-chip prob-${probTier(l.probability)}">${esc(l.short_ar)}: ${l.probability}%</span>`).join("")}</div>
              ` : `<div class="drawer-item-sub">غير متاحة</div>`}
            </div>

            <div class="discipline-box">
              <div class="discipline-head"><span>🟨 البطاقات الصفراء</span><strong class="discipline-total text-amber">${y.available ? Number(y.expected_total).toFixed(1) : "—"}</strong></div>
              ${y.available ? `
                <div class="discipline-split"><span>${esc(m.home.name_ar)}: <strong>${y.home.avg_for}</strong></span><span>${esc(m.away.name_ar)}: <strong>${y.away.avg_for}</strong></span></div>
                <div class="discipline-lines">${yLines.map((l) => `<span class="line-chip prob-${probTier(l.probability)}">${esc(l.short_ar)}: ${l.probability}%</span>`).join("")}</div>
              ` : `<div class="drawer-item-sub">غير متاحة</div>`}
            </div>
          </div>
        </article>`;
    }).join("");
  }

  // Page 4: Track Record
  function renderTrackPage() {
    const tr = state.dataset.track_record || {};
    const t80 = Number(tr.high_80_total || 0);
    const h80 = Number(tr.high_80_hits || 0);
    const r80 = Number(tr.hit_rate_80 || 0);
    const t65 = Number(tr.medium_65_total || 0);
    const h65 = Number(tr.medium_65_hits || 0);
    const r65 = Number(tr.hit_rate_65 || 0);

    $("trackRate80").textContent = t80 > 0 ? `${r80.toFixed(1)}%` : "—";
    $("trackSummaryText").innerHTML = t80 > 0
      ? `نجح <strong>${h80}</strong> من أصل <strong>${t80}</strong> احتمال فوق 80% في المباريات المنتهية.`
      : "يتم التقييم تلقائياً بعد انتهاء أول دفعة من المباريات.";
    $("trackProgressFill").style.width = `${Math.min(100, Math.max(0, r80))}%`;

    $("trackRate65").textContent = t65 > 0 ? `${r65.toFixed(1)}%` : "—";
    $("trackSummary65Text").innerHTML = t65 > 0
      ? `نجح <strong>${h65}</strong> من أصل <strong>${t65}</strong> احتمال فوق 65%.`
      : "سيبدأ العرض فور اكتمال تقييم المباريات.";
    $("trackProgressFill65").style.width = `${Math.min(100, Math.max(0, r65))}%`;

    const recent = Array.isArray(tr.recent_results) ? tr.recent_results : [];
    $("recentResultsStrip").innerHTML = recent.length
      ? recent.map((item) => `
          <div class="result-chip">
            <div>
              <span class="r-label">${esc(item.match_label)}</span>
              <span class="r-sub">${esc(item.pick_ar)} (${esc(item.probability)}%) • ${esc(item.date || "")}</span>
            </div>
            <span class="result-mark ${item.hit ? "hit" : "miss"}">${item.hit ? "✓" : "✗"}</span>
          </div>`).join("")
      : `<div class="drawer-item-sub">لا توجد نتائج مقيّمة بعد.</div>`;
  }

  // Page 5: Favorites
  function renderFavoritesPage() {
    const body = $("favoritesPageBody");
    const byId = new Map((state.dataset?.matches || []).map((m) => [m.id, m]));

    if (state.favTab === "matches") {
      if (!state.favMatches.length) {
        body.innerHTML = `<div class="empty-state glass-panel" style="grid-column:1/-1"><div class="empty-icon">⭐</div><h3>لا توجد مباريات محفوظة</h3><p>اضغط على النجمة في أي مباراة لحفظها هنا.</p></div>`;
        return;
      }
      body.innerHTML = state.favMatches.map((id) => {
        const m = byId.get(id);
        if (!m) {
          return `<div class="drawer-item"><div><div class="drawer-item-title">مباراة سابقة (${esc(id)})</div><div class="drawer-item-sub">غير مدرجة بجدول اليوم</div></div><button class="icon-btn glass-btn" data-rm-fav-match="${esc(id)}" type="button">✕</button></div>`;
        }
        return `<div class="drawer-item">
          <div class="drawer-item-main" data-open-match="${esc(m.id)}">
            <div class="drawer-item-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</div>
            <div class="drawer-item-sub">${esc(m.league?.name_ar || "")} • ${esc(m.top_pick?.short_ar || "")} (${m.top_pick?.probability || 0}%)</div>
          </div>
          <button class="icon-btn glass-btn" data-rm-fav-match="${esc(id)}" type="button">✕</button>
        </div>`;
      }).join("");
    } else {
      if (!state.favPicks.length) {
        body.innerHTML = `<div class="empty-state glass-panel" style="grid-column:1/-1"><div class="empty-icon">🎯</div><h3>لا توجد احتمالات محفوظة</h3><p>احفظ أي احتمال من صفحة أقوى الاحتمالات أو تفاصيل المباراة.</p></div>`;
        return;
      }
      body.innerHTML = state.favPicks.map((key) => {
        const [mid, mkey] = key.split("::");
        const m = byId.get(mid);
        const p = m ? allMarketsForMatch(m).find((x) => x.market_key === mkey) : null;
        if (!m || !p) {
          return `<div class="drawer-item"><div><div class="drawer-item-title">احتمال سابق (${esc(mkey)})</div><div class="drawer-item-sub">غير متوفر اليوم</div></div><button class="icon-btn glass-btn" data-rm-fav-pick="${esc(key)}" type="button">✕</button></div>`;
        }
        return `<div class="drawer-item">
          <div class="drawer-item-main" data-open-match="${esc(m.id)}">
            <div class="drawer-item-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</div>
            <div class="drawer-item-sub">${esc(p.label_ar)} • <strong class="text-${probTier(p.probability)}">${p.probability}%</strong></div>
          </div>
          <button class="icon-btn glass-btn" data-rm-fav-pick="${esc(key)}" type="button">✕</button>
        </div>`;
      }).join("");
    }
  }

  // Match Detail Modal (with Goals, Form, H2H, Corners, Yellow Cards & All Probabilities)
  function renderFormBox(name, formObj, tag) {
    const pills = (formObj?.pills || []).map((r) => `<span class="form-pill ${r}">${r === "W" ? "ف" : r === "D" ? "ت" : "خ"}</span>`).join("");
    const rows = (formObj?.recent_matches || []).slice(0, 5).map((rm) => `
      <div class="mini-recent-item">
        <span>${esc(rm.opponent)} (${rm.venue === "H" ? "أرض" : "خارج"})</span>
        <strong>${rm.gf}-${rm.ga}</strong>
      </div>`).join("");
    return `
      <div class="form-box">
        <div class="form-box-head"><span>${esc(name)}</span><span class="drawer-item-sub">${esc(tag)}</span></div>
        <div class="form-pills">${pills || `<span class="drawer-item-sub">لا توجد مباريات كافية</span>`}</div>
        <div class="drawer-item-sub" style="margin-bottom:6px">له: <strong>${Number(formObj?.weighted_gf || 0).toFixed(1)}</strong> • عليه: <strong>${Number(formObj?.weighted_ga || 0).toFixed(1)}</strong></div>
        <div class="mini-recent-list">${rows}</div>
      </div>`;
  }

  function renderMatchModal(mid) {
    const m = (state.dataset.matches || []).find((x) => x.id === mid);
    if (!m) return;
    state.selectedMatchId = mid;

    const st = statusLabel(m);
    const hasScore = m.score && m.score.home !== null && m.score.away !== null;
    const stats = m.stats || {};
    const hForm = state.formMode === "split" ? (stats.home_split || stats.home_form) : stats.home_form;
    const aForm = state.formMode === "split" ? (stats.away_split || stats.away_form) : stats.away_form;
    const hGf = Number(hForm?.weighted_gf || 0), aGf = Number(aForm?.weighted_gf || 0);
    const hGa = Number(hForm?.weighted_ga || 0), aGa = Number(aForm?.weighted_ga || 0);
    const maxG = Math.max(2.5, hGf, aGf, hGa, aGa);
    const h2h = stats.h2h || { count: 0, matches: [] };
    const corners = stats.corners || {};
    const cards = stats.cards || {};
    const specials = m.special_markets || [];

    const congestionNotes = [];
    if (stats.congestion?.home?.alert) congestionNotes.push(`إجهاد: ${m.home.name_ar} لعب قبل ${stats.congestion.home.days_rest} يوم/أيام فقط.`);
    if (stats.congestion?.away?.alert) congestionNotes.push(`إجهاد: ${m.away.name_ar} لعب قبل ${stats.congestion.away.days_rest} يوم/أيام فقط.`);

    $("matchModalBody").innerHTML = `
      <div class="modal-hero">
        <div class="modal-league">${esc(m.league?.name_ar || "")} • ${esc(st.text)} • ${esc(TZ_LABEL)}</div>
        <div class="modal-teams">
          <div class="team-col">
            ${renderLogo(m.home)}
            <span class="team-name">${esc(m.home.name_ar)}</span>
            ${m.home.name && m.home.name !== m.home.name_ar ? `<span class="team-name-en">${esc(m.home.name)}</span>` : ""}
          </div>
          <div class="center-score">
            ${hasScore ? `<span class="score-text">${esc(m.score.home)} - ${esc(m.score.away)}</span>` : `<span class="vs-pill">VS</span>`}
            <span class="drawer-item-sub">xG ${Number(stats.xg_home || 0).toFixed(2)} - ${Number(stats.xg_away || 0).toFixed(2)}</span>
          </div>
          <div class="team-col">
            ${renderLogo(m.away)}
            <span class="team-name">${esc(m.away.name_ar)}</span>
            ${m.away.name && m.away.name !== m.away.name_ar ? `<span class="team-name-en">${esc(m.away.name)}</span>` : ""}
          </div>
        </div>
        ${m.ai_summary_ar ? `<div class="modal-ai-summary">✨ ${esc(m.ai_summary_ar)}</div>` : ""}
      </div>

      ${congestionNotes.length ? `<div class="modal-section">${congestionNotes.map((n) => `<div class="h2h-warning" style="background:var(--prob-danger-bg);color:var(--prob-danger);border-color:var(--prob-danger-border)">⚡ ${esc(n)}</div>`).join("")}</div>` : ""}

      ${(corners.available || cards.available) ? `
        <div class="modal-section">
          <div class="modal-section-head"><h3>🚩 الركنيات والبطاقات الصفراء 🟨</h3><span class="disclaimer-chip">متوسط آخر 4 مباريات</span></div>
          <div class="stat-card-metrics">
            ${corners.available ? `
              <div class="discipline-box">
                <div class="discipline-head"><span>🚩 الركنيات المتوقعة</span><strong class="discipline-total text-info">${corners.expected_total}</strong></div>
                <div class="dual-bar">
                  <div class="bar-track left-align"><div class="bar-fill-home" style="width:${Math.min(100, (corners.home.avg_for / 10) * 100)}%"></div></div>
                  <div class="bar-track"><div class="bar-fill-away" style="width:${Math.min(100, (corners.away.avg_for / 10) * 100)}%"></div></div>
                </div>
                <div class="discipline-split"><span>${esc(m.home.name_ar)}: <strong>${corners.home.avg_for}</strong></span><span>${esc(m.away.name_ar)}: <strong>${corners.away.avg_for}</strong></span></div>
              </div>` : ""}
            ${cards.available ? `
              <div class="discipline-box">
                <div class="discipline-head"><span>🟨 البطاقات الصفراء المتوقعة</span><strong class="discipline-total text-amber">${cards.expected_total}</strong></div>
                <div class="dual-bar">
                  <div class="bar-track left-align"><div class="bar-fill-amber" style="width:${Math.min(100, (cards.home.avg_for / 5) * 100)}%"></div></div>
                  <div class="bar-track"><div class="bar-fill-amber" style="width:${Math.min(100, (cards.away.avg_for / 5) * 100)}%"></div></div>
                </div>
                <div class="discipline-split"><span>${esc(m.home.name_ar)}: <strong>${cards.home.avg_for}</strong></span><span>${esc(m.away.name_ar)}: <strong>${cards.away.avg_for}</strong></span></div>
              </div>` : ""}
          </div>
          ${specials.length ? `
            <div class="prob-list" style="margin-top:10px">
              ${specials.map((p) => `
                <div class="prob-row">
                  <div class="prob-row-top">
                    <div class="prob-row-title"><span>${p.category === "corners" ? "🚩" : "🟨"} ${esc(p.label_ar)}</span><span class="conf-badge conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div>
                    <div class="prob-row-right">
                      <span class="prob-badge prob-${probTier(p.probability)}">${p.probability}%</span>
                      <button class="fav-star-btn ${isPickFav(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${starSvg()}</button>
                    </div>
                  </div>
                  <div class="prob-bar-track"><div class="prob-bar-fill ${probTier(p.probability)}" style="width:${p.probability}%"></div></div>
                  <p class="prob-row-reason">${esc(p.reason_ar)}</p>
                </div>`).join("")}
            </div>` : ""}
        </div>` : ""}

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>الأداء في آخر 5 مباريات</h3>
          <div class="split-toggle">
            <button class="${state.formMode === "overall" ? "active" : ""}" data-form-mode="overall" type="button">الشكل العام</button>
            <button class="${state.formMode === "split" ? "active" : ""}" data-form-mode="split" type="button">أرض / خارج الأرض</button>
          </div>
        </div>
        <div class="form-grid">
          ${renderFormBox(m.home.name_ar, hForm, state.formMode === "split" ? "على أرضه" : "آخر 5 مباريات")}
          ${renderFormBox(m.away.name_ar, aForm, state.formMode === "split" ? "خارج أرضه" : "آخر 5 مباريات")}
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head"><h3>مقارنة معدل الأهداف (المسجلة vs المستقبلة)</h3></div>
        <div class="goals-compare">
          <div class="goal-bar-row">
            <div class="goal-bar-labels"><span class="text-high">${esc(m.home.name_ar)}: ${hGf.toFixed(1)}</span><span>متوسط التسجيل</span><span class="text-info">${esc(m.away.name_ar)}: ${aGf.toFixed(1)}</span></div>
            <div class="dual-bar">
              <div class="bar-track left-align"><div class="bar-fill-home" style="width:${(hGf / maxG) * 100}%"></div></div>
              <div class="bar-track"><div class="bar-fill-away" style="width:${(aGf / maxG) * 100}%"></div></div>
            </div>
          </div>
          <div class="goal-bar-row">
            <div class="goal-bar-labels"><span class="text-high">${esc(m.home.name_ar)}: ${hGa.toFixed(1)}</span><span>متوسط الاستقبال</span><span class="text-info">${esc(m.away.name_ar)}: ${aGa.toFixed(1)}</span></div>
            <div class="dual-bar">
              <div class="bar-track left-align"><div class="bar-fill-home" style="width:${(hGa / maxG) * 100}%"></div></div>
              <div class="bar-track"><div class="bar-fill-away" style="width:${(aGa / maxG) * 100}%"></div></div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head"><h3>ملخص المواجهات المباشرة (H2H)</h3></div>
        ${h2h.age_warning ? `<div class="h2h-warning">⏳ ${esc(h2h.age_note_ar || "بعض المواجهات المباشرة قديمة.")}</div>` : ""}
        <div class="h2h-stats-row">
          <div class="h2h-stat"><strong>${h2h.home_wins ?? 0} - ${h2h.draws ?? 0} - ${h2h.away_wins ?? 0}</strong><span>فوز / تعادل / خسارة</span></div>
          <div class="h2h-stat"><strong>${Number(h2h.avg_goals || 0).toFixed(1)}</strong><span>متوسط الأهداف</span></div>
          <div class="h2h-stat"><strong>${h2h.btts_rate ?? 0}%</strong><span>كلاهما يسجل</span></div>
        </div>
        <div class="h2h-list">
          ${(h2h.matches || []).length
            ? h2h.matches.map((hm) => `<div class="h2h-item"><div class="h2h-date"><span>${esc(hm.date)}</span>${hm.is_old ? `<span style="color:var(--prob-med);font-weight:700">قديمة</span>` : ""}</div><span class="h2h-home">${esc(hm.home_name)}</span><span class="h2h-score">${hm.home_goals} - ${hm.away_goals}</span><span class="h2h-away">${esc(hm.away_name)}</span></div>`).join("")
            : `<div class="drawer-item-sub">لا توجد مواجهات مباشرة مسجلة.</div>`}
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head"><h3>احتمالات النتيجة والأهداف المرتّبة</h3><span class="disclaimer-chip">${m.ai_validated ? "مُراجَع عبر Gemini" : "نموذج إحصائي"}</span></div>
        <div class="prob-list">
          ${(m.probabilities || []).map((p) => {
            const tier = probTier(p.probability);
            return `
              <div class="prob-row">
                <div class="prob-row-top">
                  <div class="prob-row-title"><span>${esc(p.label_ar)}</span><span class="conf-badge conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div>
                  <div class="prob-row-right">
                    <span class="prob-badge prob-${tier}">${p.probability}%</span>
                    <button class="fav-star-btn ${isPickFav(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${starSvg()}</button>
                  </div>
                </div>
                <div class="prob-bar-track"><div class="prob-bar-fill ${tier}" style="width:${p.probability}%"></div></div>
                <p class="prob-row-reason">${esc(p.reason_ar)}</p>
              </div>`;
          }).join("")}
        </div>
      </div>`;

    $("matchModalBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    $("matchModalBackdrop").hidden = true;
    state.selectedMatchId = null;
    document.body.style.overflow = "";
  }

  // Page switching
  function switchView(view) {
    state.activeView = view;
    const map = {
      matches: "viewMatches",
      "top-picks": "viewTopPicks",
      stats: "viewStats",
      track: "viewTrack",
      favorites: "viewFavorites",
    };
    Object.entries(map).forEach(([k, id]) => { $(id).hidden = k !== view; });
    $("heroKpiGrid").hidden = view !== "matches";

    const info = PAGE_META[view] || PAGE_META.matches;
    $("activePageTitle").textContent = info.title;
    $("activePageSubtitle").textContent = info.subtitle;

    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    if (!isDesktop()) closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function bindEvents() {
    $("menuToggleBtn").addEventListener("click", toggleSidebar);
    $("closeSidebarMobileBtn").addEventListener("click", closeMobileSidebar);
    $("sidebarBackdrop").addEventListener("click", closeMobileSidebar);

    const doToggleTheme = () => applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    $("themeToggleBtn").addEventListener("click", doToggleTheme);
    $("sideThemeBtn").addEventListener("click", doToggleTheme);
    $("topbarFavBtn").addEventListener("click", () => switchView("favorites"));

    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    $("searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderMatches(); });

    $("statusFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-status]");
      if (!btn) return;
      state.statusFilter = btn.dataset.status;
      document.querySelectorAll("#statusFilterGroup .pill").forEach((p) => p.classList.toggle("active", p === btn));
      renderMatches();
    });

    $("leagueFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-league]");
      if (!btn) return;
      state.leagueFilter = btn.dataset.league;
      document.querySelectorAll("#leagueFilterGroup .pill").forEach((p) => p.classList.toggle("active", p === btn));
      renderMatches();
    });

    $("resetFiltersBtn").addEventListener("click", () => {
      state.search = "";
      state.statusFilter = "all";
      state.leagueFilter = "all";
      $("searchInput").value = "";
      document.querySelectorAll("#statusFilterGroup .pill").forEach((p) => p.classList.toggle("active", p.dataset.status === "all"));
      renderLeagueFilters();
      renderMatches();
    });

    $("thresholdSlider").addEventListener("input", (e) => { state.threshold = Number(e.target.value); renderTopPicks(); });

    $("marketFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-market]");
      if (!btn) return;
      state.marketFilter = btn.dataset.market;
      document.querySelectorAll("#marketFilterGroup .pill").forEach((p) => p.classList.toggle("active", p === btn));
      renderTopPicks();
    });

    document.querySelectorAll(".sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sortBy = btn.dataset.sort;
        document.querySelectorAll(".sort-btn").forEach((b) => b.classList.toggle("active", b === btn));
        renderTopPicks();
      });
    });

    $("statsSortGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-stats-sort]");
      if (!btn) return;
      state.statsSort = btn.dataset.statsSort;
      document.querySelectorAll("#statsSortGroup .pill").forEach((p) => p.classList.toggle("active", p === btn));
      renderStatsPage();
    });

    document.querySelectorAll("[data-fav-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.favTab = btn.dataset.favTab;
        document.querySelectorAll("[data-fav-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        renderFavoritesPage();
      });
    });

    $("clearFavsBtn").addEventListener("click", () => {
      if (state.favTab === "matches") { state.favMatches = []; saveJson(STORAGE_KEYS.favMatches, []); }
      else { state.favPicks = []; saveJson(STORAGE_KEYS.favPicks, []); }
      updateFavBadges();
      renderFavoritesPage();
      renderMatches();
      renderTopPicks();
      showToast("تم مسح القائمة");
    });

    $("matchesGrid").addEventListener("click", (e) => {
      const fav = e.target.closest("[data-fav-match]");
      if (fav) { e.stopPropagation(); toggleFavMatch(fav.dataset.favMatch); return; }
      const card = e.target.closest("[data-match-id]");
      if (card) { state.formMode = "overall"; renderMatchModal(card.dataset.matchId); }
    });

    $("topPicksGrid").addEventListener("click", (e) => {
      const fav = e.target.closest("[data-fav-pick-match]");
      if (fav) { toggleFavPick(fav.dataset.favPickMatch, fav.dataset.favPickKey); return; }
      const open = e.target.closest("[data-open-match]");
      if (open) { state.formMode = "overall"; renderMatchModal(open.dataset.openMatch); }
    });

    $("statsCardsGrid").addEventListener("click", (e) => {
      const open = e.target.closest("[data-open-match]");
      if (open) { state.formMode = "overall"; renderMatchModal(open.dataset.openMatch); }
    });

    $("favoritesPageBody").addEventListener("click", (e) => {
      const rmM = e.target.closest("[data-rm-fav-match]");
      if (rmM) { toggleFavMatch(rmM.dataset.rmFavMatch); return; }
      const rmP = e.target.closest("[data-rm-fav-pick]");
      if (rmP) { const [mid, mk] = rmP.dataset.rmFavPick.split("::"); toggleFavPick(mid, mk); return; }
      const open = e.target.closest("[data-open-match]");
      if (open) { state.formMode = "overall"; renderMatchModal(open.dataset.openMatch); }
    });

    $("closeModalBtn").addEventListener("click", closeModal);
    $("matchModalBackdrop").addEventListener("click", (e) => { if (e.target === $("matchModalBackdrop")) closeModal(); });
    $("matchModalBody").addEventListener("click", (e) => {
      const modeBtn = e.target.closest("[data-form-mode]");
      if (modeBtn) { state.formMode = modeBtn.dataset.formMode; if (state.selectedMatchId) renderMatchModal(state.selectedMatchId); return; }
      const fav = e.target.closest("[data-fav-pick-match]");
      if (fav) toggleFavPick(fav.dataset.favPickMatch, fav.dataset.favPickKey);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("matchModalBackdrop").hidden) closeModal();
        else if ($("sidebar").classList.contains("mobile-open")) closeMobileSidebar();
      }
    });
  }

  async function init() {
    let savedTheme = "dark";
    try { savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || "dark"; } catch { /* ignore */ }
    applyTheme(savedTheme);
    if (isDesktop() && loadJson(STORAGE_KEYS.sidebarCollapsed, false)) {
      $("appShell").classList.add("sidebar-collapsed");
    }
    updateFavBadges();
    bindEvents();

    try {
      state.dataset = await loadData();
      renderOverviewMeta();
      renderLeagueFilters();
      renderMatches();
      renderTopPicks();
      renderStatsPage();
      renderTrackPage();
      renderFavoritesPage();
    } catch (err) {
      console.error(err);
      $("viewMatches").hidden = true;
      $("heroKpiGrid").hidden = true;
      $("loadErrorState").hidden = false;
      $("lastUpdatedText").textContent = "خطأ في التحميل";
    }
  }

  init();
})();
