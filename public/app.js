/* ==========================================================================
   رادار الكرة — Lightweight Vanilla JS Frontend (Zero API Keys)
   Reads ONLY from data/today_matches.json
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "kora_radar_theme",
    favMatches: "kora_radar_fav_matches",
    favPicks: "kora_radar_fav_picks",
  };

  // Prefer ./data/today_matches.json (GitHub Pages / deployed artifact)
  // Fallback to ../data/today_matches.json (local repo-root server: /public/)
  const DATA_CANDIDATES = [
    "./data/today_matches.json",
    "../data/today_matches.json",
  ];

  // Visitor's local browser timezone for UTC -> local conversion
  const USER_TZ = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      return undefined;
    }
  })();

  const TIME_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: USER_TZ,
  });

  const UPDATED_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: USER_TZ,
  });

  const FULL_DATETIME_FMT = new Intl.DateTimeFormat("ar-u-nu-latn", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: USER_TZ,
  });

  const TZ_SHORT_LABEL = (() => {
    try {
      const parts = new Intl.DateTimeFormat("en", {
        timeZone: USER_TZ,
        timeZoneName: "shortOffset",
      }).formatToParts(new Date());
      return parts.find((p) => p.type === "timeZoneName")?.value || "توقيتك المحلي";
    } catch {
      return "توقيتك المحلي";
    }
  })();

  const TEAM_COLORS = [
    "#059669", "#2563eb", "#7c3aed", "#dc2626", "#d97706",
    "#0891b2", "#db2777", "#4f46e5", "#0d9488", "#ea580c",
  ];

  const state = {
    dataset: null,
    activeView: "matches",
    search: "",
    statusFilter: "all",
    leagueFilter: "all",
    threshold: 80,
    marketFilter: "all",
    sortBy: "probability",
    formMode: "overall", // overall | split
    selectedMatchId: null,
    favDrawerTab: "matches",
    favMatches: loadJsonStorage(STORAGE_KEYS.favMatches, []),
    favPicks: loadJsonStorage(STORAGE_KEYS.favPicks, []),
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJsonStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota errors */
    }
  }

  function escapeHtml(str) {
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
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return TEAM_COLORS[Math.abs(h) % TEAM_COLORS.length];
  }

  function teamInitials(nameAr, nameEn) {
    const src = (nameAr || nameEn || "؟").trim().replace(/^ال/, "");
    return src.slice(0, 2);
  }

  function renderTeamLogo(team) {
    const color = hashColor(team.name || team.name_ar);
    const initials = escapeHtml(teamInitials(team.name_ar, team.name));
    if (team.logo) {
      return `<div class="team-logo-wrap">
        <img src="${escapeHtml(team.logo)}" alt="${escapeHtml(team.name_ar)}" loading="lazy"
             onerror="this.parentElement.innerHTML='<span class=&quot;team-monogram&quot; style=&quot;background:${color}&quot;>${initials}</span>'" />
      </div>`;
    }
    return `<div class="team-logo-wrap"><span class="team-monogram" style="background:${color}">${initials}</span></div>`;
  }

  function probTier(pct) {
    if (pct >= 80) return "high";
    if (pct >= 65) return "med";
    if (pct >= 45) return "low";
    return "danger";
  }

  function parseUtcDate(isoStr) {
    if (!isoStr) return null;
    const raw = String(isoStr).trim();
    // Ensure timestamps without explicit offset are treated strictly as UTC
    const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatLocalTime(isoStr) {
    const d = parseUtcDate(isoStr);
    if (!d) return "—";
    try {
      return TIME_FMT.format(d);
    } catch {
      return String(isoStr).slice(11, 16);
    }
  }

  function formatFullLocalDateTime(isoStr) {
    const d = parseUtcDate(isoStr);
    if (!d) return "—";
    try {
      return `${FULL_DATETIME_FMT.format(d)} (${TZ_SHORT_LABEL})`;
    } catch {
      return String(isoStr);
    }
  }

  function formatUpdatedTimestamp(isoStr) {
    const d = parseUtcDate(isoStr);
    if (!d) return "غير معروف";
    try {
      return UPDATED_FMT.format(d);
    } catch {
      return String(isoStr);
    }
  }

  function getEffectiveStatus(match) {
    const raw = match.status || "upcoming";
    if (raw === "live" || raw === "finished" || raw === "postponed") {
      return raw;
    }
    const kickoff = parseUtcDate(match.kickoff);
    if (!kickoff) return raw;
    const diffMin = (Date.now() - kickoff.getTime()) / 60000;
    // During an hourly light-update gap, surface freshly kicked-off matches cleanly under live
    if (diffMin >= 0 && diffMin <= 115) {
      return "live";
    }
    return "upcoming";
  }

  function statusLabel(match) {
    const eff = getEffectiveStatus(match);
    if (eff === "live") {
      if (match.status === "live" && match.minute) {
        return { cls: "live", text: `مباشر ${match.minute}'` };
      }
      return {
        cls: "live",
        text: match.status === "live" ? "مباشر الآن" : `جارية (${formatLocalTime(match.kickoff)})`,
      };
    }
    if (eff === "finished") {
      return { cls: "finished", text: "انتهت" };
    }
    if (eff === "postponed") {
      return { cls: "finished", text: "مؤجلة" };
    }
    const kickoff = parseUtcDate(match.kickoff);
    const localTime = formatLocalTime(match.kickoff);
    if (kickoff) {
      const minsAhead = Math.round((kickoff.getTime() - Date.now()) / 60000);
      if (minsAhead > 0 && minsAhead <= 90) {
        return { cls: "upcoming", text: `${localTime} (بعد ${minsAhead} د)` };
      }
    }
    return { cls: "upcoming", text: localTime };
  }

  function starSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  // Theme management
  function applyTheme(theme) {
    const t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", t === "light" ? "#ebf0f6" : "#0d1522");
    }
    try {
      localStorage.setItem(STORAGE_KEYS.theme, t);
    } catch { /* ignore */ }
  }

  function initTheme() {
    let saved = "dark";
    try {
      saved = localStorage.getItem(STORAGE_KEYS.theme) || "dark";
    } catch { /* ignore */ }
    applyTheme(saved);
  }

  // Favorites management
  function isMatchFav(matchId) {
    return state.favMatches.includes(matchId);
  }

  function makePickKey(matchId, marketKey) {
    return `${matchId}::${marketKey}`;
  }

  function isPickFav(matchId, marketKey) {
    return state.favPicks.includes(makePickKey(matchId, marketKey));
  }

  function updateFavCountBadge() {
    const total = state.favMatches.length + state.favPicks.length;
    const badge = $("favCountBadge");
    badge.textContent = String(total);
    badge.hidden = total === 0;
  }

  function toggleFavMatch(matchId) {
    const idx = state.favMatches.indexOf(matchId);
    if (idx >= 0) {
      state.favMatches.splice(idx, 1);
      showToast("تمت إزالة المباراة من المفضلة");
    } else {
      state.favMatches.unshift(matchId);
      showToast("تم حفظ المباراة في المفضلة");
    }
    saveJsonStorage(STORAGE_KEYS.favMatches, state.favMatches);
    updateFavCountBadge();
    renderMatches();
    if (!$("favDrawerBackdrop").hidden) renderFavDrawer();
  }

  function toggleFavPick(matchId, marketKey) {
    const key = makePickKey(matchId, marketKey);
    const idx = state.favPicks.indexOf(key);
    if (idx >= 0) {
      state.favPicks.splice(idx, 1);
      showToast("تمت إزالة الاحتمال من المفضلة");
    } else {
      state.favPicks.unshift(key);
      showToast("تم حفظ الاحتمال في المفضلة");
    }
    saveJsonStorage(STORAGE_KEYS.favPicks, state.favPicks);
    updateFavCountBadge();
    renderTopPicks();
    if (state.selectedMatchId === matchId) renderMatchModal(matchId);
    if (!$("favDrawerBackdrop").hidden) renderFavDrawer();
  }

  // Fetch data/today_matches.json safely
  async function loadData() {
    let lastError = null;
    for (const path of DATA_CANDIDATES) {
      try {
        const res = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) continue;
        const json = await res.json();
        if (json && Array.isArray(json.matches)) {
          return json;
        }
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("Could not load data/today_matches.json");
  }

  // Render header meta, notice banner & track record
  function renderHeaderAndMeta() {
    const meta = state.dataset.meta || {};
    const updatedLocal = formatUpdatedTimestamp(meta.last_updated);
    $("lastUpdatedText").textContent = `آخر تحديث: ${updatedLocal}`;
    $("lastUpdatedBadge").title = `توقيت التحديث بتوقيتك المحلي: ${formatFullLocalDateTime(meta.last_updated)}`;

    const banner = $("noticeBanner");
    const tag = $("noticeTag");
    const text = $("noticeText");
    const quotaPill = $("quotaPill");

    if (meta.is_sample_data) {
      banner.hidden = false;
      banner.classList.remove("live-mode");
      tag.textContent = "معاينة تجريبية";
      text.textContent = meta.note_ar || "يتم عرض بيانات تجريبية واقعية لحين إضافة مفاتيح API.";
    } else if (meta.note_ar) {
      banner.hidden = false;
      banner.classList.add("live-mode");
      tag.textContent = meta.mode === "light" ? "تحديث خفيف" : "تحديث كامل";
      text.textContent = meta.note_ar;
    } else {
      banner.hidden = true;
    }

    if (meta.quota && !meta.is_sample_data && meta.provider !== "espn") {
      quotaPill.hidden = false;
      quotaPill.textContent = `استهلاك اليوم: ${meta.quota.requests_used_today}/${meta.quota.daily_budget}`;
    } else if (!meta.is_sample_data && meta.provider === "espn") {
      quotaPill.hidden = false;
      quotaPill.textContent = "بيانات الموسم الحالي (2026-27)";
    } else {
      quotaPill.hidden = true;
    }

    renderTrackRecord();
  }

  function renderTrackRecord() {
    const tr = state.dataset.track_record || {};
    const total80 = Number(tr.high_80_total || 0);
    const hits80 = Number(tr.high_80_hits || 0);
    const rate80 = Number(tr.hit_rate_80 || 0);
    const rate65 = Number(tr.hit_rate_65 || 0);

    if (total80 > 0) {
      $("trackSummaryText").innerHTML =
        `نجح <strong>${hits80}</strong> من أصل <strong>${total80}</strong> احتمال فوق 80% في المباريات المنتهية الأخيرة.`;
    } else {
      $("trackSummaryText").textContent =
        "سيبدأ احتساب سجل المصداقية تلقائياً بعد انتهاء أول دفعة من المباريات المحلَّلة.";
    }

    $("trackRate80").textContent = total80 > 0 ? `${rate80.toFixed(1)}%` : "—";
    $("trackRate65").textContent = Number(tr.medium_65_total || 0) > 0 ? `${rate65.toFixed(1)}%` : "—";
    $("trackProgressFill").style.width = `${Math.min(100, Math.max(0, rate80))}%`;

    const strip = $("recentResultsStrip");
    const recent = Array.isArray(tr.recent_results) ? tr.recent_results.slice(0, 8) : [];
    if (!recent.length) {
      strip.innerHTML = `<div class="drawer-item-sub">لا توجد نتائج مقيّمة بعد.</div>`;
    } else {
      strip.innerHTML = recent.map((item) => `
        <div class="result-chip">
          <div>
            <span class="r-label">${escapeHtml(item.match_label)}</span>
            <span class="r-sub">${escapeHtml(item.pick_ar)} (${escapeHtml(item.probability)}%) • ${escapeHtml(item.date || "")}</span>
          </div>
          <span class="result-mark ${item.hit ? "hit" : "miss"}" title="${item.hit ? "تحقق الاحتمال" : "لم يتحقق"}">
            ${item.hit ? "✓" : "✗"}
          </span>
        </div>
      `).join("");
    }
  }

  function renderMiniCrest(team) {
    const color = hashColor(team.name || team.name_ar);
    const initials = escapeHtml(teamInitials(team.name_ar, team.name));
    if (team.logo) {
      return `<span class="mini-crest">
        <img src="${escapeHtml(team.logo)}" alt="${escapeHtml(team.name_ar)}" loading="lazy"
             onerror="this.parentElement.innerHTML='<span class=&quot;team-monogram&quot; style=&quot;font-size:0.62rem;border-radius:6px;background:${color}&quot;>${initials}</span>'" />
      </span>`;
    }
    return `<span class="mini-crest"><span class="team-monogram" style="font-size:0.62rem;border-radius:6px;background:${color}">${initials}</span></span>`;
  }

  // Render league pills dynamically with match counts
  function renderLeagueFilters() {
    const matches = state.dataset.matches || [];
    const seen = new Map();
    const counts = new Map();
    matches.forEach((m) => {
      if (m.league && m.league.name_ar) {
        const name = m.league.name_ar;
        if (!seen.has(name)) {
          seen.set(name, m.league.priority || 50);
        }
        counts.set(name, (counts.get(name) || 0) + 1);
      }
    });
    const sorted = [...seen.entries()].sort((a, b) => a[1] - b[1]).map((x) => x[0]);

    const html = [
      `<button class="pill ${state.leagueFilter === "all" ? "active" : ""}" data-league="all" type="button">كل البطولات <span class="pill-count">${matches.length}</span></button>`,
      ...sorted.map((lg) =>
        `<button class="pill ${state.leagueFilter === lg ? "active" : ""}" data-league="${escapeHtml(lg)}" type="button">${escapeHtml(lg)} <span class="pill-count">${counts.get(lg) || 0}</span></button>`
      ),
    ].join("");
    $("leagueFilterGroup").innerHTML = html;
  }

  // View 1: Filtered Matches
  function getFilteredMatches() {
    const q = state.search.trim().toLowerCase();
    return (state.dataset.matches || []).filter((m) => {
      if (state.statusFilter !== "all" && getEffectiveStatus(m) !== state.statusFilter) return false;
      if (state.leagueFilter !== "all" && m.league?.name_ar !== state.leagueFilter) return false;
      if (q) {
        const hay = [
          m.home?.name_ar, m.home?.name,
          m.away?.name_ar, m.away?.name,
          m.league?.name_ar, m.league?.name,
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderMatches() {
    const allMatches = state.dataset.matches || [];
    $("matchesTabCount").textContent = String(allMatches.length);

    const list = getFilteredMatches();
    const grid = $("matchesGrid");
    const empty = $("matchesEmpty");
    const summaryEl = $("matchesSummaryLine");
    if (summaryEl) {
      summaryEl.textContent = list.length === allMatches.length
        ? `عرض جميع مباريات اليوم (${allMatches.length} مباراة)`
        : `عرض ${list.length} من أصل ${allMatches.length} مباراة`;
    }

    if (!list.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    grid.innerHTML = list.map((m) => {
      const st = statusLabel(m);
      const effStatus = getEffectiveStatus(m);
      const fav = isMatchFav(m.id);
      const top = m.top_pick || (m.probabilities && m.probabilities[0]);
      const tier = top ? probTier(top.probability) : "low";
      const hasScore = m.score && m.score.home !== null && m.score.away !== null;
      const xg = m.stats ? m.stats.xg_total : null;
      const flags = [];
      if (m.stats?.congestion?.any) {
        flags.push(`<span class="flag-pill congestion">⚡ ضغط مباريات (&lt;3 أيام)</span>`);
      }
      if (m.stats?.h2h?.age_warning) {
        flags.push(`<span class="flag-pill">⏳ مواجهات قديمة</span>`);
      }

      return `
        <article class="match-card" data-match-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="تفاصيل مباراة ${escapeHtml(m.home.name_ar)} ضد ${escapeHtml(m.away.name_ar)}">
          <div class="match-card-top">
            <span class="league-tag">${escapeHtml(m.league?.name_ar || "")}</span>
            <div class="top-right-group">
              <span class="status-chip ${st.cls}" title="${escapeHtml(formatFullLocalDateTime(m.kickoff))}">
                ${effStatus === "live" ? '<span class="live-dot-sm"></span>' : ""}
                ${escapeHtml(st.text)}
              </span>
              <button class="fav-star-btn ${fav ? "active" : ""}" data-fav-match="${escapeHtml(m.id)}" type="button" aria-label="حفظ المباراة في المفضلة" title="المفضلة">
                ${starSvg()}
              </button>
            </div>
          </div>

          <div class="teams-row">
            <div class="team-col">
              ${renderTeamLogo(m.home)}
              <span class="team-name">${escapeHtml(m.home.name_ar)}</span>
            </div>

            <div class="center-score">
              ${hasScore
                ? `<span class="score-text">${escapeHtml(m.score.home)} - ${escapeHtml(m.score.away)}</span>`
                : `<span class="vs-pill">VS</span>`
              }
              ${xg !== null && xg !== undefined ? `<span class="xg-mini">xG ${Number(xg).toFixed(1)}</span>` : ""}
            </div>

            <div class="team-col">
              ${renderTeamLogo(m.away)}
              <span class="team-name">${escapeHtml(m.away.name_ar)}</span>
            </div>
          </div>

          ${flags.length ? `<div class="card-flags">${flags.join("")}</div>` : ""}

          ${top ? `
            <div class="card-top-pick">
              <div class="pick-meta">
                <div class="pick-kicker">
                  <span>أعلى احتمال</span>
                  <span class="conf-badge conf-${escapeHtml(top.confidence)}">${escapeHtml(top.confidence_ar)}</span>
                </div>
                <span class="pick-label">${escapeHtml(top.short_ar)}</span>
              </div>
              <span class="prob-badge prob-${tier}">${escapeHtml(top.probability)}%</span>
            </div>
          ` : ""}
        </article>
      `;
    }).join("");
  }

  // View 2: Top Picks of the Day
  function getFilteredTopPicks() {
    const picks = [];
    for (const m of state.dataset.matches || []) {
      for (const p of m.probabilities || []) {
        if (p.probability < state.threshold) continue;
        if (state.marketFilter !== "all" && p.category !== state.marketFilter) continue;
        picks.push({ match: m, pick: p });
      }
    }
    if (state.sortBy === "kickoff") {
      picks.sort((a, b) => (a.match.kickoff || "").localeCompare(b.match.kickoff || "") || b.pick.probability - a.pick.probability);
    } else {
      picks.sort((a, b) => b.pick.probability - a.pick.probability || (a.match.kickoff || "").localeCompare(b.match.kickoff || ""));
    }
    return picks;
  }

  function renderTopPicks() {
    $("thresholdReadout").textContent = `${state.threshold}%`;
    const list = getFilteredTopPicks();
    $("topPicksTabCount").textContent = String(list.length);

    $("picksSummaryBar").textContent =
      `عرض ${list.length} احتمال بنسبة ${state.threshold}% أو أعلى عبر ${new Set(list.map((x) => x.match.id)).size} مباراة.`;

    const grid = $("topPicksGrid");
    const empty = $("topPicksEmpty");

    if (!list.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    grid.innerHTML = list.map(({ match: m, pick: p }) => {
      const st = statusLabel(m);
      const tier = probTier(p.probability);
      const fav = isPickFav(m.id, p.market_key);

      return `
        <article class="pick-card">
          <div class="pick-card-head">
            <div class="pick-teams-inline" data-open-match="${escapeHtml(m.id)}">
              <div class="mini-crest-pair">
                ${renderMiniCrest(m.home)}
                ${renderMiniCrest(m.away)}
              </div>
              <div>
                <h3 class="pick-match-title">${escapeHtml(m.home.name_ar)} × ${escapeHtml(m.away.name_ar)}</h3>
                <div class="pick-match-sub">
                  <span>${escapeHtml(m.league?.name_ar || "")}</span>
                  <span>•</span>
                  <span class="status-chip ${st.cls}">${escapeHtml(st.text)}</span>
                </div>
              </div>
            </div>
            <button class="fav-star-btn ${fav ? "active" : ""}" data-fav-pick-match="${escapeHtml(m.id)}" data-fav-pick-key="${escapeHtml(p.market_key)}" type="button" aria-label="حفظ الاحتمال" title="حفظ الاحتمال">
              ${starSvg()}
            </button>
          </div>

          <div class="pick-card-mid">
            <div>
              <div class="pick-market-name">${escapeHtml(p.label_ar)}</div>
              <span class="conf-badge conf-${escapeHtml(p.confidence)}">${escapeHtml(p.confidence_ar)}</span>
            </div>
            <span class="prob-badge prob-${tier}">${escapeHtml(p.probability)}%</span>
          </div>

          <p class="pick-reason">${escapeHtml(p.reason_ar)}</p>

          <div class="pick-card-foot">
            <span class="drawer-item-sub">
              ${m.stats?.h2h?.age_warning ? "⏳ ملاحظة: بيانات H2H قديمة" : "✓ بيانات محدثة"}
            </span>
            <button class="link-btn" data-open-match="${escapeHtml(m.id)}" type="button">عرض تفاصيل المباراة ←</button>
          </div>
        </article>
      `;
    }).join("");
  }

  // Match Detail Modal
  function renderFormBox(teamName, formObj, venueTag) {
    const pills = (formObj?.pills || []).map((res) => {
      const ar = res === "W" ? "ف" : res === "D" ? "ت" : "خ";
      const title = res === "W" ? "فوز" : res === "D" ? "تعادل" : "خسارة";
      return `<span class="form-pill ${res}" title="${title}">${ar}</span>`;
    }).join("");

    const recentRows = (formObj?.recent_matches || []).slice(0, 5).map((rm) => `
      <div class="mini-recent-item">
        <span>${escapeHtml(rm.opponent)} (${rm.venue === "H" ? "أرض" : "خارج"})</span>
        <strong>${rm.gf}-${rm.ga}</strong>
      </div>
    `).join("");

    return `
      <div class="form-box">
        <div class="form-box-head">
          <span>${escapeHtml(teamName)}</span>
          <span class="drawer-item-sub">${escapeHtml(venueTag)}</span>
        </div>
        <div class="form-pills">${pills || `<span class="drawer-item-sub">لا توجد مباريات كافية</span>`}</div>
        <div class="drawer-item-sub" style="margin-bottom:6px">
          له: <strong>${Number(formObj?.weighted_gf || 0).toFixed(1)}</strong> • عليه: <strong>${Number(formObj?.weighted_ga || 0).toFixed(1)}</strong> (معدل مرجّح)
        </div>
        <div class="mini-recent-list">${recentRows}</div>
      </div>
    `;
  }

  function renderMatchModal(matchId) {
    const m = (state.dataset.matches || []).find((x) => x.id === matchId);
    if (!m) return;
    state.selectedMatchId = matchId;

    const st = statusLabel(m);
    const hasScore = m.score && m.score.home !== null && m.score.away !== null;
    const stats = m.stats || {};
    const homeFormData = state.formMode === "split" ? (stats.home_split || stats.home_form) : stats.home_form;
    const awayFormData = state.formMode === "split" ? (stats.away_split || stats.away_form) : stats.away_form;

    const hGf = Number(homeFormData?.weighted_gf || 0);
    const aGf = Number(awayFormData?.weighted_gf || 0);
    const hGa = Number(homeFormData?.weighted_ga || 0);
    const aGa = Number(awayFormData?.weighted_ga || 0);
    const maxGoalScale = Math.max(2.5, hGf, aGf, hGa, aGa);

    const h2h = stats.h2h || { count: 0, matches: [] };
    const congestionNotes = [];
    if (stats.congestion?.home?.alert) {
      congestionNotes.push(`تنبيه إجهاد: ${m.home.name_ar} لعب قبل ${stats.congestion.home.days_rest} يوم/أيام فقط.`);
    }
    if (stats.congestion?.away?.alert) {
      congestionNotes.push(`تنبيه إجهاد: ${m.away.name_ar} لعب قبل ${stats.congestion.away.days_rest} يوم/أيام فقط.`);
    }

    const html = `
      <div class="modal-hero">
        <div class="modal-league">${escapeHtml(m.league?.name_ar || "")} • <span title="${escapeHtml(formatFullLocalDateTime(m.kickoff))}">${escapeHtml(st.text)}</span> • ${escapeHtml(TZ_SHORT_LABEL)}</div>
        <div class="modal-teams">
          <div class="team-col">
            ${renderTeamLogo(m.home)}
            <span class="team-name">${escapeHtml(m.home.name_ar)}</span>
            ${m.home.name && m.home.name !== m.home.name_ar ? `<span class="team-name-en">${escapeHtml(m.home.name)}</span>` : ""}
          </div>
          <div class="center-score">
            ${hasScore
              ? `<span class="score-text">${escapeHtml(m.score.home)} - ${escapeHtml(m.score.away)}</span>`
              : `<span class="vs-pill">VS</span>`
            }
            <span class="xg-mini">الأهداف المتوقعة: ${Number(stats.xg_home || 0).toFixed(2)} - ${Number(stats.xg_away || 0).toFixed(2)}</span>
          </div>
          <div class="team-col">
            ${renderTeamLogo(m.away)}
            <span class="team-name">${escapeHtml(m.away.name_ar)}</span>
            ${m.away.name && m.away.name !== m.away.name_ar ? `<span class="team-name-en">${escapeHtml(m.away.name)}</span>` : ""}
          </div>
        </div>
        ${m.ai_summary_ar ? `<div class="modal-ai-summary">✨ ${escapeHtml(m.ai_summary_ar)}</div>` : ""}
      </div>

      ${congestionNotes.length ? `
        <div class="modal-section">
          ${congestionNotes.map((n) => `<div class="h2h-warning" style="background:var(--prob-danger-bg);color:var(--prob-danger);border-color:rgba(244,63,94,.3)">⚡ ${escapeHtml(n)}</div>`).join("")}
        </div>
      ` : ""}

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>الأداء في آخر 5 مباريات</h3>
          <div class="split-toggle" role="group" aria-label="عرض الأداء">
            <button class="${state.formMode === "overall" ? "active" : ""}" data-form-mode="overall" type="button">الشكل العام</button>
            <button class="${state.formMode === "split" ? "active" : ""}" data-form-mode="split" type="button">أرض / خارج الأرض</button>
          </div>
        </div>
        <div class="form-grid">
          ${renderFormBox(m.home.name_ar, homeFormData, state.formMode === "split" ? "على أرضه" : "آخر 5 مباريات")}
          ${renderFormBox(m.away.name_ar, awayFormData, state.formMode === "split" ? "خارج أرضه" : "آخر 5 مباريات")}
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>مقارنة معدل الأهداف (المسجلة vs المستقبلة)</h3>
        </div>
        <div class="goals-compare">
          <div class="goal-bar-row">
            <div class="goal-bar-labels">
              <span style="color:#10b981">${m.home.name_ar}: ${hGf.toFixed(1)}</span>
              <span>متوسط التسجيل</span>
              <span style="color:#3b82f6">${m.away.name_ar}: ${aGf.toFixed(1)}</span>
            </div>
            <div class="dual-bar">
              <div class="bar-track left-align"><div class="bar-fill-home" style="width:${(hGf / maxGoalScale) * 100}%"></div></div>
              <div class="bar-track"><div class="bar-fill-away" style="width:${(aGf / maxGoalScale) * 100}%"></div></div>
            </div>
          </div>
          <div class="goal-bar-row">
            <div class="goal-bar-labels">
              <span style="color:#10b981">${m.home.name_ar}: ${hGa.toFixed(1)}</span>
              <span>متوسط الاستقبال</span>
              <span style="color:#3b82f6">${m.away.name_ar}: ${aGa.toFixed(1)}</span>
            </div>
            <div class="dual-bar">
              <div class="bar-track left-align"><div class="bar-fill-home" style="width:${(hGa / maxGoalScale) * 100}%"></div></div>
              <div class="bar-track"><div class="bar-fill-away" style="width:${(aGa / maxGoalScale) * 100}%"></div></div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>ملخص المواجهات المباشرة (H2H)</h3>
        </div>
        ${h2h.age_warning ? `<div class="h2h-warning">⏳ ${escapeHtml(h2h.age_note_ar || "بعض المواجهات المباشرة قديمة.")}</div>` : ""}
        <div class="h2h-stats-row">
          <div class="h2h-stat"><strong>${h2h.home_wins ?? 0} - ${h2h.draws ?? 0} - ${h2h.away_wins ?? 0}</strong><span>فوز / تعادل / خسارة</span></div>
          <div class="h2h-stat"><strong>${Number(h2h.avg_goals || 0).toFixed(1)}</strong><span>متوسط الأهداف</span></div>
          <div class="h2h-stat"><strong>${h2h.btts_rate ?? 0}%</strong><span>كلاهما يسجل</span></div>
        </div>
        <div class="h2h-list">
          ${(h2h.matches || []).length
            ? h2h.matches.map((hm) => `
              <div class="h2h-item">
                <div class="h2h-date">
                  <span>${escapeHtml(hm.date)}</span>
                  ${hm.is_old ? `<span style="color:var(--prob-med);font-weight:700">قديمة</span>` : ""}
                </div>
                <span class="h2h-home">${escapeHtml(hm.home_name)}</span>
                <span class="h2h-score">${escapeHtml(hm.home_goals)} - ${escapeHtml(hm.away_goals)}</span>
                <span class="h2h-away">${escapeHtml(hm.away_name)}</span>
              </div>
            `).join("")
            : `<div class="drawer-item-sub">لا توجد مواجهات مباشرة مسجلة.</div>`
          }
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>الاحتمالات المرتّبة من الأعلى إلى الأقل</h3>
          <span class="disclaimer-chip">${m.ai_validated ? "مُراجَع عبر Gemini" : "نموذج إحصائي"}</span>
        </div>
        <div class="prob-list">
          ${(m.probabilities || []).map((p) => {
            const tier = probTier(p.probability);
            const fav = isPickFav(m.id, p.market_key);
            return `
              <div class="prob-row">
                <div class="prob-row-top">
                  <div class="prob-row-title">
                    <span>${escapeHtml(p.label_ar)}</span>
                    <span class="conf-badge conf-${escapeHtml(p.confidence)}">${escapeHtml(p.confidence_ar)}</span>
                  </div>
                  <div class="prob-row-right">
                    <span class="prob-badge prob-${tier}">${escapeHtml(p.probability)}%</span>
                    <button class="fav-star-btn ${fav ? "active" : ""}" data-fav-pick-match="${escapeHtml(m.id)}" data-fav-pick-key="${escapeHtml(p.market_key)}" type="button" aria-label="حفظ الاحتمال">
                      ${starSvg()}
                    </button>
                  </div>
                </div>
                <div class="prob-bar-track">
                  <div class="prob-bar-fill ${tier}" style="width:${p.probability}%"></div>
                </div>
                <p class="prob-row-reason">${escapeHtml(p.reason_ar)}</p>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    $("matchModalBody").innerHTML = html;
    $("matchModalBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeMatchModal() {
    $("matchModalBackdrop").hidden = true;
    state.selectedMatchId = null;
    document.body.style.overflow = "";
  }

  // Favorites Drawer
  function renderFavDrawer() {
    const body = $("favDrawerBody");
    const matchesById = new Map((state.dataset.matches || []).map((m) => [m.id, m]));

    if (state.favDrawerTab === "matches") {
      if (!state.favMatches.length) {
        body.innerHTML = `<div class="empty-state"><div class="empty-icon">⭐</div><h3>لا توجد مباريات محفوظة</h3><p>اضغط على أيقونة النجمة في أي مباراة لإضافتها إلى قائمتك.</p></div>`;
        return;
      }
      body.innerHTML = state.favMatches.map((id) => {
        const m = matchesById.get(id);
        if (!m) {
          return `<div class="drawer-item">
            <div><div class="drawer-item-title">مباراة سابقة (${escapeHtml(id)})</div><div class="drawer-item-sub">ليست ضمن جدول اليوم</div></div>
            <button class="icon-btn" data-remove-fav-match="${escapeHtml(id)}" type="button" title="إزالة">✕</button>
          </div>`;
        }
        return `<div class="drawer-item">
          <div class="drawer-item-main" data-open-match-close-drawer="${escapeHtml(m.id)}">
            <div class="drawer-item-title">${escapeHtml(m.home.name_ar)} × ${escapeHtml(m.away.name_ar)}</div>
            <div class="drawer-item-sub">${escapeHtml(m.league?.name_ar || "")} • ${escapeHtml(m.top_pick?.short_ar || "")} (${m.top_pick?.probability || 0}%)</div>
          </div>
          <button class="icon-btn" data-remove-fav-match="${escapeHtml(id)}" type="button" title="إزالة">✕</button>
        </div>`;
      }).join("");
    } else {
      if (!state.favPicks.length) {
        body.innerHTML = `<div class="empty-state"><div class="empty-icon">🎯</div><h3>لا توجد احتمالات محفوظة</h3><p>يمكنك حفظ أي احتمال من قسم أقوى الاحتمالات أو من تفاصيل المباراة.</p></div>`;
        return;
      }
      body.innerHTML = state.favPicks.map((key) => {
        const [mid, mkey] = key.split("::");
        const m = matchesById.get(mid);
        const p = m ? (m.probabilities || []).find((x) => x.market_key === mkey) : null;
        if (!m || !p) {
          return `<div class="drawer-item">
            <div><div class="drawer-item-title">احتمال محفوظ (${escapeHtml(mkey)})</div><div class="drawer-item-sub">غير متوفر في بيانات اليوم</div></div>
            <button class="icon-btn" data-remove-fav-pick="${escapeHtml(key)}" type="button" title="إزالة">✕</button>
          </div>`;
        }
        const tier = probTier(p.probability);
        return `<div class="drawer-item">
          <div class="drawer-item-main" data-open-match-close-drawer="${escapeHtml(m.id)}">
            <div class="drawer-item-title">${escapeHtml(m.home.name_ar)} × ${escapeHtml(m.away.name_ar)}</div>
            <div class="drawer-item-sub">${escapeHtml(p.short_ar)} • <strong class="prob-${tier}" style="background:none;border:none;padding:0">${p.probability}%</strong></div>
          </div>
          <button class="icon-btn" data-remove-fav-pick="${escapeHtml(key)}" type="button" title="إزالة">✕</button>
        </div>`;
      }).join("");
    }
  }

  function openFavDrawer() {
    renderFavDrawer();
    $("favDrawerBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeFavDrawer() {
    $("favDrawerBackdrop").hidden = true;
    document.body.style.overflow = "";
  }

  // View switching
  function switchView(view) {
    state.activeView = view;
    $("viewMatches").hidden = view !== "matches";
    $("viewTopPicks").hidden = view !== "top-picks";
    document.querySelectorAll(".tab-btn, .mnav-btn[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Wire Event Listeners
  function bindEvents() {
    $("themeToggleBtn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });

    $("toggleRecentResultsBtn").addEventListener("click", () => {
      const strip = $("recentResultsStrip");
      const btn = $("toggleRecentResultsBtn");
      const nextHidden = !strip.hidden;
      strip.hidden = nextHidden;
      btn.setAttribute("aria-expanded", String(!nextHidden));
    });

    document.querySelectorAll(".tab-btn, .mnav-btn[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    $("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderMatches();
    });

    $("statusFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-status]");
      if (!btn) return;
      state.statusFilter = btn.dataset.status;
      document.querySelectorAll("#statusFilterGroup .pill").forEach((p) => {
        p.classList.toggle("active", p === btn);
      });
      renderMatches();
    });

    $("leagueFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-league]");
      if (!btn) return;
      state.leagueFilter = btn.dataset.league;
      document.querySelectorAll("#leagueFilterGroup .pill").forEach((p) => {
        p.classList.toggle("active", p === btn);
      });
      renderMatches();
    });

    $("resetFiltersBtn").addEventListener("click", () => {
      state.search = "";
      state.statusFilter = "all";
      state.leagueFilter = "all";
      $("searchInput").value = "";
      document.querySelectorAll("#statusFilterGroup .pill").forEach((p) => {
        p.classList.toggle("active", p.dataset.status === "all");
      });
      renderLeagueFilters();
      renderMatches();
    });

    // Top picks controls
    $("thresholdSlider").addEventListener("input", (e) => {
      state.threshold = Number(e.target.value);
      renderTopPicks();
    });

    $("marketFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-market]");
      if (!btn) return;
      state.marketFilter = btn.dataset.market;
      document.querySelectorAll("#marketFilterGroup .pill").forEach((p) => {
        p.classList.toggle("active", p === btn);
      });
      renderTopPicks();
    });

    document.querySelectorAll(".sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sortBy = btn.dataset.sort;
        document.querySelectorAll(".sort-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        renderTopPicks();
      });
    });

    // Delegated clicks for cards, stars, modal triggers
    $("matchesGrid").addEventListener("click", (e) => {
      const favBtn = e.target.closest("[data-fav-match]");
      if (favBtn) {
        e.stopPropagation();
        toggleFavMatch(favBtn.dataset.favMatch);
        return;
      }
      const card = e.target.closest("[data-match-id]");
      if (card) {
        state.formMode = "overall";
        renderMatchModal(card.dataset.matchId);
      }
    });

    $("matchesGrid").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest("[data-match-id]");
        if (card) {
          e.preventDefault();
          state.formMode = "overall";
          renderMatchModal(card.dataset.matchId);
        }
      }
    });

    $("topPicksGrid").addEventListener("click", (e) => {
      const favBtn = e.target.closest("[data-fav-pick-match]");
      if (favBtn) {
        toggleFavPick(favBtn.dataset.favPickMatch, favBtn.dataset.favPickKey);
        return;
      }
      const openBtn = e.target.closest("[data-open-match]");
      if (openBtn) {
        state.formMode = "overall";
        renderMatchModal(openBtn.dataset.openMatch);
      }
    });

    // Modal controls
    $("closeModalBtn").addEventListener("click", closeMatchModal);
    $("matchModalBackdrop").addEventListener("click", (e) => {
      if (e.target === $("matchModalBackdrop")) closeMatchModal();
    });
    $("matchModalBody").addEventListener("click", (e) => {
      const modeBtn = e.target.closest("[data-form-mode]");
      if (modeBtn) {
        state.formMode = modeBtn.dataset.formMode;
        if (state.selectedMatchId) renderMatchModal(state.selectedMatchId);
        return;
      }
      const favBtn = e.target.closest("[data-fav-pick-match]");
      if (favBtn) {
        toggleFavPick(favBtn.dataset.favPickMatch, favBtn.dataset.favPickKey);
      }
    });

    // Favorites Drawer
    $("openFavoritesBtn").addEventListener("click", openFavDrawer);
    $("mobileFavBtn").addEventListener("click", openFavDrawer);
    $("closeFavDrawerBtn").addEventListener("click", closeFavDrawer);
    $("favDrawerBackdrop").addEventListener("click", (e) => {
      if (e.target === $("favDrawerBackdrop")) closeFavDrawer();
    });
    document.querySelectorAll(".drawer-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.favDrawerTab = tab.dataset.favTab;
        document.querySelectorAll(".drawer-tab").forEach((t) => t.classList.toggle("active", t === tab));
        renderFavDrawer();
      });
    });
    $("favDrawerBody").addEventListener("click", (e) => {
      const rmM = e.target.closest("[data-remove-fav-match]");
      if (rmM) {
        toggleFavMatch(rmM.dataset.removeFavMatch);
        return;
      }
      const rmP = e.target.closest("[data-remove-fav-pick]");
      if (rmP) {
        const [mid, mkey] = rmP.dataset.removeFavPick.split("::");
        toggleFavPick(mid, mkey);
        return;
      }
      const openM = e.target.closest("[data-open-match-close-drawer]");
      if (openM) {
        closeFavDrawer();
        state.formMode = "overall";
        renderMatchModal(openM.dataset.openMatchCloseDrawer);
      }
    });
    $("clearFavsBtn").addEventListener("click", () => {
      if (state.favDrawerTab === "matches") {
        state.favMatches = [];
        saveJsonStorage(STORAGE_KEYS.favMatches, []);
      } else {
        state.favPicks = [];
        saveJsonStorage(STORAGE_KEYS.favPicks, []);
      }
      updateFavCountBadge();
      renderFavDrawer();
      renderMatches();
      renderTopPicks();
      showToast("تم مسح القائمة");
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("matchModalBackdrop").hidden) closeMatchModal();
        if (!$("favDrawerBackdrop").hidden) closeFavDrawer();
      }
    });
  }

  // Bootstrap
  async function init() {
    initTheme();
    updateFavCountBadge();
    bindEvents();

    try {
      state.dataset = await loadData();
      renderHeaderAndMeta();
      renderLeagueFilters();
      renderMatches();
      renderTopPicks();
    } catch (err) {
      console.error(err);
      $("viewMatches").hidden = true;
      $("viewTopPicks").hidden = true;
      $("trackRecordSection").hidden = true;
      $("loadErrorState").hidden = false;
      $("lastUpdatedText").textContent = "خطأ في التحميل";
    }
  }

  init();
})();
