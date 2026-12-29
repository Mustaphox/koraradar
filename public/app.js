/* ==========================================================================
   رادار الكرة v2 — Floating Command Header, Bento Spotlight & Crisp SVG UI
   Reads ONLY from data/today_matches.json (zero API keys)
   ========================================================================== */

(() => {
  "use strict";

  const STORE = {
    theme: "kora_radar_theme",
    collapsed: "kora_radar_sidebar_collapsed",
    favMatches: "kora_radar_fav_matches",
    favPicks: "kora_radar_fav_picks",
    favCoupons: "kora_radar_fav_coupons",
    myPicks: "kora_radar_my_picks",
    customCoupons: "kora_radar_custom_coupons",
    couponDraft: "kora_radar_coupon_draft",
    scheduledRefresh: "kora_radar_scheduled_refresh",
    pollMinutes: "kora_radar_poll_min",
    ghToken: "kora_radar_gh_token",
  };

  const DATA_URLS = ["./data/today_matches.json", "../data/today_matches.json"];
  const STANDINGS_URLS = ["./data/standings.json", "../data/standings.json"];

  const PAGES = {
    matches: { title: "مباريات اليوم", sub: "تحليل إحصائي شامل للأهداف والركنيات وترتيب الدوريات" },
    "top-picks": { title: "أقوى الاحتمالات", sub: "تصفية تفاعلية عبر جميع الأسواق والمباريات" },
    coupons: { title: "الكوبونات الذكية", sub: "3 كوبونات يومية محسوبة بدقة رياضية ومُراجَعة بالذكاء الاصطناعي" },
    "my-picks": { title: "سجلّي والتعلم الذاتي", sub: "تتبع توقعاتك الشخصية وتقييمها تلقائياً مع معايرة النظام" },
    stats: { title: "الركنيات وهدف الشوط الأول", sub: "متوسطات حقيقية مستخرجة من أحدث مباريات الموسم" },
    standings: { title: "ترتيب الدوريات", sub: "جداول الترتيب الكاملة لأهم الدوريات العربية والأوروبية" },
    track: { title: "سجل المصداقية", sub: "تتبع شفاف لمعدلات التحقق التاريخية ومنهجية الحساب" },
    favorites: { title: "المفضلة", sub: "مبارياتك واحتمالاتك وكوبوناتك المحفوظة تلقائياً في متصفحك" },
  };

  const COLORS = ["#249e79", "#3b74c9", "#6f5ec0", "#bd5165", "#c78b32", "#288f9e", "#ad5481", "#5262b8"];

  const USER_TZ = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
  })();
  const FMT_TIME = new Intl.DateTimeFormat("ar-u-nu-latn", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const FMT_UPD = new Intl.DateTimeFormat("ar-u-nu-latn", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const FMT_DATE = new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "short", day: "numeric", month: "short", timeZone: USER_TZ });
  const FMT_FULL = new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: USER_TZ });
  const TZ_TAG = (() => {
    try {
      const p = new Intl.DateTimeFormat("en", { timeZone: USER_TZ, timeZoneName: "shortOffset" }).formatToParts(new Date());
      return p.find((x) => x.type === "timeZoneName")?.value || "محلي";
    } catch { return "محلي"; }
  })();

  // Crisp inline SVG icon helpers (zero emoji clutter)
  const ICO = {
    star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9 2.9-6z"/></svg>`,
    target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>`,
    flag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M5 20V4.5l10 3.5L5 11.5"/></svg>`,
    card: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="6.5" y="3.5" width="11" height="17" rx="2" fill="currentColor" opacity="0.22"/><rect x="6.5" y="3.5" width="11" height="17" rx="2"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 1.8"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3z"/></svg>`,
    copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>`,
  };

  const state = {
    data: null,
    view: "matches",
    search: "",
    status: "all",
    league: "all",
    threshold: 80,
    market: "all",
    sortBy: "probability",
    statsSort: "corners",
    formMode: "overall",
    selectedId: null,
    favTab: "matches",
    favMatches: readJson(STORE.favMatches, []),
    favPicks: readJson(STORE.favPicks, []),
    favCoupons: readJson(STORE.favCoupons, []),
    myPicks: readJson(STORE.myPicks, []),
    myPicksFilter: "all",
    customCoupons: readJson(STORE.customCoupons, []),
    couponDraft: readJson(STORE.couponDraft, []),
    standingsData: null,
    standingsLeague: "eng.1",
    standingsGroup: "1",
    standingsSearch: "",
    scheduledRefresh: readJson(STORE.scheduledRefresh, null),
    pollMinutes: Number(readJson(STORE.pollMinutes, 5)),
    refreshBusy: false,
  };

  const $ = (id) => document.getElementById(id);

  function readJson(k, fb) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; }
  }
  function writeJson(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ }
  }
  function esc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function hashClr(name) {
    let h = 0; const s = String(name || "FC");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return COLORS[Math.abs(h) % COLORS.length];
  }
  function ini(ar, en) { return (ar || en || "؟").trim().replace(/^ال/, "").slice(0, 2); }

  function crest(team) {
    const c = hashClr(team.name || team.name_ar);
    const t = esc(ini(team.name_ar, team.name));
    if (team.logo) {
      return `<div class="team-crest"><img src="${esc(team.logo)}" alt="${esc(team.name_ar)}" loading="lazy" onerror="this.parentElement.innerHTML='<span class=&quot;team-mono&quot; style=&quot;background:${c}&quot;>${t}</span>'" /></div>`;
    }
    return `<div class="team-crest"><span class="team-mono" style="background:${c}">${t}</span></div>`;
  }

  function miniCrest(team) {
    const c = hashClr(team.name || team.name_ar);
    const t = esc(ini(team.name_ar, team.name));
    if (team.logo) {
      return `<span class="mini-crest"><img src="${esc(team.logo)}" alt="${esc(team.name_ar)}" loading="lazy" onerror="this.parentElement.innerHTML='<span class=&quot;team-mono&quot; style=&quot;font-size:.6rem;border-radius:6px;background:${c}&quot;>${t}</span>'" /></span>`;
    }
    return `<span class="mini-crest"><span class="team-mono" style="font-size:.6rem;border-radius:6px;background:${c}">${t}</span></span>`;
  }

  function tier(pct) { return pct >= 80 ? "high" : pct >= 65 ? "med" : pct >= 45 ? "low" : "danger"; }
  function ringColor(pct) { return pct >= 80 ? "var(--emerald)" : pct >= 65 ? "var(--amber)" : "var(--ink-3)"; }

  function ringSvg(pct) {
    const r = 19, circ = 2 * Math.PI * r, off = circ * (1 - Math.min(100, Math.max(0, pct)) / 100);
    return `<div class="ring-wrap">
      <svg class="ring" viewBox="0 0 46 46">
        <circle class="ring-bg" cx="23" cy="23" r="${r}" />
        <circle class="ring-fg" cx="23" cy="23" r="${r}" stroke="${ringColor(pct)}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" />
      </svg>
      <span class="ring-val">${pct}%</span>
    </div>`;
  }

  function parseUtc(iso) {
    if (!iso) return null;
    const raw = String(iso).trim();
    const norm = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
    const d = new Date(norm);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const fmtTime = (iso) => { const d = parseUtc(iso); return d ? FMT_TIME.format(d) : "—"; };
  const fmtUpd = (iso) => { const d = parseUtc(iso); return d ? FMT_UPD.format(d) : "—"; };
  const fmtDate = (iso) => { const d = parseUtc(iso); return d ? FMT_DATE.format(d) : "—"; };
  const fmtFull = (iso) => { const d = parseUtc(iso); return d ? `${FMT_FULL.format(d)} (${TZ_TAG})` : "—"; };

  function effStatus(m) {
    const r = m.status || "upcoming";
    if (r === "live" || r === "finished" || r === "postponed") return r;
    const k = parseUtc(m.kickoff);
    if (!k) return r;
    const diff = (Date.now() - k.getTime()) / 60000;
    return diff >= 0 && diff <= 115 ? "live" : "upcoming";
  }

  function stLabel(m) {
    const eff = effStatus(m);
    if (eff === "live") return { cls: "live", text: m.status === "live" && m.minute ? `مباشر ${m.minute}'` : "مباشر الآن" };
    if (eff === "finished") return { cls: "finished", text: "انتهت" };
    if (eff === "postponed") return { cls: "finished", text: "مؤجلة" };
    const k = parseUtc(m.kickoff);
    const t = fmtTime(m.kickoff);
    if (k) {
      const ahead = Math.round((k.getTime() - Date.now()) / 60000);
      if (ahead > 0 && ahead <= 90) return { cls: "upcoming", text: `${t} · بعد ${ahead} د` };
    }
    return { cls: "upcoming", text: t };
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("toast"); el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2000);
  }

  // Theme & Sidebar
  function applyTheme(t) {
    const theme = t === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", theme === "light" ? "#eef2f7" : "#0b111c");
    $("sideThemeLabel").textContent = theme === "dark" ? "المظهر الفاتح" : "المظهر الداكن";
    try { localStorage.setItem(STORE.theme, theme); } catch { /* ignore */ }
  }

  const isDesktop = () => window.matchMedia("(min-width: 1024px)").matches;
  function toggleSidebar() {
    if (isDesktop()) {
      const c = $("appShell").classList.toggle("sidebar-collapsed");
      writeJson(STORE.collapsed, c);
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
  const pickKey = (mid, mk) => `${mid}::${mk}`;
  const isFavMatch = (mid) => state.favMatches.includes(mid);
  const isFavPick = (mid, mk) => state.favPicks.includes(pickKey(mid, mk));
  const couponSaveKey = (c) => `${state.data?.meta?.date || "today"}::${c.id}`;
  const isFavCoupon = (c) => state.favCoupons.some((x) => x.key === couponSaveKey(c));
  function updateFavCount() {
    const n = state.favMatches.length + state.favPicks.length + state.favCoupons.length;
    $("favCountBadge").textContent = String(n);
    $("favCountBadge").hidden = n === 0;
    $("sideCountFavs").textContent = String(n);
  }
  function toggleFavCoupon(cid) {
    const c = (state.data?.coupons || []).find((x) => x.id === cid);
    if (!c) return;
    const k = couponSaveKey(c);
    const idx = state.favCoupons.findIndex((x) => x.key === k);
    if (idx >= 0) {
      state.favCoupons.splice(idx, 1);
      toast("أُزيل الكوبون من المفضلة");
    } else {
      state.favCoupons.unshift({
        key: k,
        id: c.id,
        title_ar: c.title_ar,
        date: state.data?.meta?.date || "",
        match_count: c.match_count,
        average_probability: c.average_probability,
        combined_probability: c.combined_probability,
        picks_text: (c.picks || []).map((p) => `${p.home_name_ar} × ${p.away_name_ar} (${p.market_short_ar})`).join(" | "),
      });
      toast("حُفظ الكوبون في المفضلة");
    }
    writeJson(STORE.favCoupons, state.favCoupons);
    updateFavCount();
    renderCoupons();
    renderFavorites();
  }
  function copyCouponText(cid) {
    const c = (state.data?.coupons || []).find((x) => x.id === cid);
    if (!c) return;
    const lines = [
      `🎯 ${c.title_ar} (${c.badge_ar}) — رادار الكرة`,
      `📅 ${fmtDate(state.data?.meta?.date || state.data?.meta?.last_updated)}`,
      ...((c.picks || []).map((p, i) => `${i + 1}. ${p.home_name_ar} × ${p.away_name_ar} | ${p.market_short_ar} (${p.probability}%) | ${fmtTime(p.kickoff)}`)),
      `📊 متوسط النسبة: ${c.average_probability}% | النسبة المجمّعة الحقيقية: ${c.combined_probability}%`,
      `ℹ️ ${c.summary_ar}`,
      "ملاحظة: احتمالات إحصائية تاريخية وليست ضماناً للنتائج.",
    ];
    const txt = lines.join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast("تم نسخ الكوبون بنجاح")).catch(() => fallbackCopy(txt));
    } else {
      fallbackCopy(txt);
    }
  }
  function fallbackCopy(txt) {
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("تم نسخ الكوبون بنجاح"); } catch { toast("تعذر النسخ التلقائي"); }
    document.body.removeChild(ta);
  }
  function toggleFavMatch(mid) {
    const i = state.favMatches.indexOf(mid);
    if (i >= 0) { state.favMatches.splice(i, 1); toast("أُزيلت المباراة من المفضلة"); }
    else { state.favMatches.unshift(mid); toast("حُفظت المباراة في المفضلة"); }
    writeJson(STORE.favMatches, state.favMatches);
    updateFavCount(); renderMatches(); renderFavorites();
  }
  function toggleFavPick(mid, mk) {
    const k = pickKey(mid, mk);
    const i = state.favPicks.indexOf(k);
    if (i >= 0) { state.favPicks.splice(i, 1); toast("أُزيل الاحتمال من المفضلة"); }
    else { state.favPicks.unshift(k); toast("حُفظ الاحتمال في المفضلة"); }
    writeJson(STORE.favPicks, state.favPicks);
    updateFavCount(); renderTopPicks(); renderFavorites();
    if (state.selectedId === mid) renderModal(mid);
  }

  const allMarkets = (m) => [...(m.probabilities || []), ...(m.special_markets || []).filter((x) => x.category !== "cards")];

  // Exact market evaluator matching backend Python rules (goals, results, corners & yellow cards)
  function evalMarketOutcome(marketKey, hg, ag, actualStats = null) {
    const tot = hg + ag;
    switch (marketKey) {
      case "home_win": return hg > ag;
      case "draw": return hg === ag;
      case "away_win": return ag > hg;
      case "double_chance_1x": return hg >= ag;
      case "double_chance_x2": return ag >= hg;
      case "over_15": return tot >= 2;
      case "over_25": return tot >= 3;
      case "under_35": return tot <= 3;
      case "btts_yes": return hg > 0 && ag > 0;
      case "btts_no": return hg === 0 || ag === 0;
      case "corners_over_75": return actualStats?.corners_total != null ? actualStats.corners_total >= 8 : null;
      case "corners_over_85": return actualStats?.corners_total != null ? actualStats.corners_total >= 9 : null;
      case "corners_over_95": return actualStats?.corners_total != null ? actualStats.corners_total >= 10 : null;
      default: return null;
    }
  }

  function myPickId(matchId, marketKey) {
    return `${matchId}::${marketKey}`;
  }
  function isInMyPicks(matchId, marketKey) {
    const id = myPickId(matchId, marketKey);
    return state.myPicks.some((x) => x.id === id);
  }
  function updateMyPicksBadge() {
    $("sideCountMyPicks").textContent = String(state.myPicks.length);
  }
  function toggleMyPick(matchId, marketKey) {
    const id = myPickId(matchId, marketKey);
    const idx = state.myPicks.findIndex((x) => x.id === id);
    if (idx >= 0) {
      state.myPicks.splice(idx, 1);
      toast("أُزيل من سجلّ توقعاتك");
    } else {
      const m = (state.data?.matches || []).find((x) => x.id === matchId);
      const p = m ? allMarkets(m).find((x) => x.market_key === marketKey) : null;
      if (!m || !p) { toast("تعذر إضافة الاختيار"); return; }
      const hit = (m.status === "finished" && m.score?.home != null && m.score?.away != null)
        ? evalMarketOutcome(marketKey, +m.score.home, +m.score.away, m.actual_stats || null)
        : null;
      state.myPicks.unshift({
        id,
        match_id: m.id,
        home: m.home?.name_ar || m.home?.name || "",
        away: m.away?.name_ar || m.away?.name || "",
        league_ar: m.league?.name_ar || "",
        kickoff_utc: m.kickoff || "",
        market_key: p.market_key,
        market_label: p.short_ar || p.label_ar,
        predicted_prob: Number(p.probability || 0),
        added_at: new Date().toISOString(),
        status: hit === true ? "won" : hit === false ? "lost" : "pending",
        final_score: (m.score?.home != null && m.score?.away != null) ? `${m.score.home}-${m.score.away}` : "",
        note: "",
      });
      toast("تمت الإضافة إلى سجلّي");
    }
    writeJson(STORE.myPicks, state.myPicks);
    updateMyPicksBadge();
    renderMyPicks();
    renderTopPicks();
    renderCoupons();
    if (state.selectedId === matchId) renderModal(matchId);
  }

  function autoGradeMyPicks() {
    const matches = state.data?.matches || [];
    if (!matches.length || !state.myPicks.length) return;
    const byId = new Map(matches.map((m) => [m.id, m]));
    let graded = 0;
    for (const pick of state.myPicks) {
      if (pick.status !== "pending") continue;
      const m = byId.get(pick.match_id);
      if (!m || m.status !== "finished") continue;
      if (m.score?.home == null || m.score?.away == null) continue;
      const hg = +m.score.home, ag = +m.score.away;
      const hit = evalMarketOutcome(pick.market_key, hg, ag, m.actual_stats || null);
      if (hit === null) continue;
      pick.status = hit ? "won" : "lost";
      pick.final_score = `${hg}-${ag}`;
      graded++;
    }
    if (graded > 0) {
      writeJson(STORE.myPicks, state.myPicks);
      toast(`تم تقييم ${graded} من توقعاتك تلقائياً`);
    }
  }

  async function loadData() {
    let lastErr = null;
    for (const url of DATA_URLS) {
      try {
        const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) continue;
        const j = await res.json();
        if (j && Array.isArray(j.matches)) return j;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("Data load failed");
  }

  // Spotlight Featured Match + Header + KPIs
  function renderSpotlight() {
    const matches = state.data.matches || [];
    const card = $("spotlightCard");
    if (!matches.length) { card.hidden = true; return; }
    card.hidden = false;

    // Pick best upcoming/live high-confidence match from top leagues
    const ranked = [...matches].sort((a, b) => {
      const aLive = effStatus(a) === "live" ? 0 : effStatus(a) === "upcoming" ? 1 : 2;
      const bLive = effStatus(b) === "live" ? 0 : effStatus(b) === "upcoming" ? 1 : 2;
      if (aLive !== bLive) return aLive - bLive;
      const aScore = (a.top_pick?.probability || 0) - (a.league?.priority || 20) * 1.1;
      const bScore = (b.top_pick?.probability || 0) - (b.league?.priority || 20) * 1.1;
      return bScore - aScore;
    });
    const m = ranked[0];
    const st = stLabel(m);
    const top = m.top_pick || (m.probabilities && m.probabilities[0]);
    const hasScore = m.score && m.score.home != null && m.score.away != null;
    const cTot = m.stats?.corners?.available ? m.stats.corners.expected_total : "—";
    const yTot = m.stats?.cards?.available ? m.stats.cards.expected_total : "—";

    card.dataset.openMatch = m.id;
    card.innerHTML = `
      <div class="spot-top">
        <span class="spot-kicker">${ICO.spark} أبرز قراءة اليوم</span>
        <span class="spot-league">${esc(m.league?.name_ar || "")}</span>
      </div>
      <div class="spot-body">
        <div class="spot-team">${crest(m.home)}<strong>${esc(m.home.name_ar)}</strong></div>
        <div class="spot-center">
          ${hasScore ? `<span class="spot-score">${m.score.home} - ${m.score.away}</span>` : `<span class="mc-vs">VS</span>`}
          <span class="spot-time">${esc(st.text)}</span>
        </div>
        <div class="spot-team">${crest(m.away)}<strong>${esc(m.away.name_ar)}</strong></div>
      </div>
      <div class="spot-footer">
        <div>
          <div class="spot-pick-label">${esc(top ? top.label_ar : "تحليل المباراة")}</div>
          <div class="spot-pick-sub">xG ${Number(m.stats?.xg_total || 0).toFixed(1)} · ركنيات ${cTot}</div>
        </div>
        ${top ? `<div class="spot-ring-wrap">${ringSvg(top.probability)}</div>` : ""}
      </div>`;
  }

  function renderMeta() {
    const meta = state.data.meta || {};
    const matches = state.data.matches || [];
    const upd = fmtUpd(meta.last_updated);

    $("hdrDateChip").textContent = fmtDate(meta.date || meta.last_updated);
    $("lastUpdatedText").textContent = upd;
    $("lastUpdatedBadge").title = `آخر تحديث بتوقيتك المحلي: ${fmtFull(meta.last_updated)}`;
    $("sideUpdatedText").textContent = `محدّث ${upd}`;

    const leagues = new Set(matches.map((m) => m.league?.name_ar).filter(Boolean)).size;
    const liveN = matches.filter((m) => effStatus(m) === "live").length;
    const highN = matches.reduce((a, m) => a + allMarkets(m).filter((p) => p.probability >= 80).length, 0);
    const cArr = matches.map((m) => m.stats?.corners?.expected_total).filter((v) => typeof v === "number");
    const xgArr = matches.map((m) => m.stats?.xg_total).filter((v) => typeof v === "number");
    const avgC = cArr.length ? (cArr.reduce((a, b) => a + b, 0) / cArr.length).toFixed(1) : "—";
    const avgXg = xgArr.length ? (xgArr.reduce((a, b) => a + b, 0) / xgArr.length).toFixed(2) : "—";
    const tr = state.data.track_record || {};
    const r80 = Number(tr.high_80_total || 0) > 0 ? `${Number(tr.hit_rate_80).toFixed(0)}%` : "—";

    $("hdrLivePill").hidden = liveN === 0;
    $("hdrLiveText").textContent = `${liveN} مباشر`;

    $("kpiTotalMatches").textContent = String(matches.length);
    $("kpiLeaguesSub").textContent = `عبر ${leagues} بطولات`;
    $("kpiHighPicks").textContent = String(highN);
    $("kpiSourceSub").textContent = meta.provider === "espn" ? "بيانات الموسم الحالي 2026-27" : "محرك Dixon-Coles + Gemini";
    $("kpiAvgCorners").textContent = avgC;
    $("kpiAvgXg").textContent = avgXg;

    $("sideCountMatches").textContent = String(matches.length);
    $("sideCountCoupons").textContent = String((state.data.coupons || []).length);
    $("sideCountStats").textContent = String(cArr.length);
    $("sideTrackRate").textContent = r80;
    $("sideStatLeagues").textContent = String(leagues);
    $("sideStatLive").textContent = String(liveN);
    $("sideStatHigh").textContent = String(highN);
    $("sideStatCorners").textContent = avgC;
    $("sideStatXg").textContent = avgXg;

    const nb = $("noticeBanner");
    if (meta.is_sample_data || meta.note_ar) {
      nb.hidden = false;
      $("noticeTag").textContent = meta.is_sample_data ? "معاينة تجريبية" : meta.mode === "light" ? "تحديث خفيف" : "تحديث حي";
      $("noticeText").textContent = meta.note_ar || "";
      const qp = $("quotaPill");
      if (!meta.is_sample_data && meta.provider === "espn") {
        qp.hidden = false; qp.textContent = meta.gemini_used ? "تحليل Gemini مفعّل" : "حساب محلي";
      } else { qp.hidden = true; }
    } else { nb.hidden = true; }

    renderSpotlight();
  }

  // Strict display ordering: Major Leagues first -> Other European -> Arab & African Leagues below
  const LEAGUE_DISPLAY_ORDER = {
    "uefa.champions": { rank: 1, tier: "major", label: "بطولات كبرى" },
    "uefa.europa": { rank: 2, tier: "major", label: "بطولات كبرى" },
    "uefa.europa.conf": { rank: 3, tier: "major", label: "بطولات كبرى" },
    "eng.1": { rank: 4, tier: "major", label: "بطولات كبرى" },
    "esp.1": { rank: 5, tier: "major", label: "بطولات كبرى" },
    "ita.1": { rank: 6, tier: "major", label: "بطولات كبرى" },
    "ger.1": { rank: 7, tier: "major", label: "بطولات كبرى" },
    "fra.1": { rank: 8, tier: "major", label: "بطولات كبرى" },
    "ned.1": { rank: 21, tier: "euro", label: "دوريات أوروبية" },
    "bel.1": { rank: 22, tier: "euro", label: "دوريات أوروبية" },
    "por.1": { rank: 23, tier: "euro", label: "دوريات أوروبية" },
    "tur.1": { rank: 24, tier: "euro", label: "دوريات أوروبية" },
    "eng.fa": { rank: 25, tier: "euro", label: "دوريات أوروبية" },
    "esp.copa_del_rey": { rank: 26, tier: "euro", label: "دوريات أوروبية" },
    "ita.coppa_italia": { rank: 27, tier: "euro", label: "دوريات أوروبية" },
    "ksa.1": { rank: 41, tier: "arab", label: "الدوريات العربية" },
    "alg.1": { rank: 42, tier: "arab", label: "الدوريات العربية" },
    "alg.2": { rank: 43, tier: "arab", label: "الدوريات العربية" },
    "mar.1": { rank: 44, tier: "arab", label: "الدوريات العربية" },
    "tun.1": { rank: 45, tier: "arab", label: "الدوريات العربية" },
    "egy.1": { rank: 46, tier: "arab", label: "الدوريات العربية" },
    "caf.champions": { rank: 47, tier: "arab", label: "بطولات أفريقيا" },
    "caf.confed": { rank: 48, tier: "arab", label: "بطولات أفريقيا" },
    "afc.champions": { rank: 49, tier: "arab", label: "بطولات آسيا" },
  };
  function leagueMeta(lg) {
    const id = String(lg?.id || "");
    const name = String(lg?.name_ar || "");
    if (id === "alg.2") {
      if (name.includes("شرق") || lg?.group_name_ar === "شرق") return { rank: 43, tier: "arab", label: "الدرجة 2 — شرق" };
      if (name.includes("غرب") || lg?.group_name_ar === "غرب") return { rank: 43.2, tier: "arab", label: "الدرجة 2 — غرب" };
      return LEAGUE_DISPLAY_ORDER[id];
    }
    if (LEAGUE_DISPLAY_ORDER[id]) return LEAGUE_DISPLAY_ORDER[id];
    if (/السعود|الجزائر|المغرب|تونس|مصر|أفريقيا|الكونفيدرالية/.test(name)) {
      return { rank: 55, tier: "arab", label: "الدوريات العربية" };
    }
    return { rank: 30 + Number(lg?.priority || 20), tier: "euro", label: "بطولات أخرى" };
  }

  function renderLeagueFilters() {
    const matches = state.data.matches || [];
    const metaMap = new Map(), cnt = new Map();
    matches.forEach((m) => {
      const n = m.league?.name_ar; if (!n) return;
      if (!metaMap.has(n)) metaMap.set(n, leagueMeta(m.league));
      cnt.set(n, (cnt.get(n) || 0) + 1);
    });
    const sorted = [...metaMap.entries()].sort((a, b) => a[1].rank - b[1].rank).map((x) => x[0]);
    $("leagueFilterGroup").innerHTML = [
      `<button class="pill ${state.league === "all" ? "active" : ""}" data-league="all" type="button">الكل <span class="pill-n">${matches.length}</span></button>`,
      ...sorted.map((lg) => `<button class="pill ${state.league === lg ? "active" : ""}" data-league="${esc(lg)}" type="button">${esc(lg)} <span class="pill-n">${cnt.get(lg)}</span></button>`),
    ].join("");
  }

  function matchList() {
    const q = state.search.trim().toLowerCase();
    return (state.data.matches || []).filter((m) => {
      if (state.status !== "all" && effStatus(m) !== state.status) return false;
      if (state.league !== "all" && m.league?.name_ar !== state.league) return false;
      if (q) {
        const hay = [m.home?.name_ar, m.home?.name, m.away?.name_ar, m.away?.name, m.league?.name_ar, m.league?.name].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function matchCardHtml(m) {
    const st = stLabel(m);
    const eff = effStatus(m);
    const top = m.top_pick || (m.probabilities && m.probabilities[0]);
    const t = top ? tier(top.probability) : "low";
    const hasScore = m.score && m.score.home != null && m.score.away != null;
    const xg = m.stats?.xg_total;
    const act = m.actual_stats || null;
    const cTot = act?.corners_total != null ? act.corners_total : (m.stats?.corners?.available ? m.stats.corners.expected_total : null);
    const cDisp = act?.corners_home != null && act?.corners_away != null ? `${act.corners_home}-${act.corners_away}` : (cTot != null ? Number(cTot).toFixed(1) : "—");
    const cLbl = act?.corners_total != null ? "ركنيات فعلي" : "ركنيات";
    const htPick = (m.special_markets || []).find((x) => x.market_key === "ht_over_05");
    const htDisp = htPick ? `${htPick.probability}%` : "—";
    const flags = [];
    if (m.stats?.no_bet?.flagged) flags.push(`<span class="micro-flag nobet">حذر عالٍ</span>`);
    if (m.stats?.congestion?.any) flags.push(`<span class="micro-flag alert">${ICO.bolt} ضغط مباريات</span>`);
    if (m.stats?.h2h?.age_warning) flags.push(`<span class="micro-flag">${ICO.clock} مواجهات قديمة</span>`);
    if (m.stats?.lineups?.confirmed) flags.push(`<span class="micro-flag ok">تشكيلة مؤكدة</span>`);
    const stnd = m.stats?.standings?.available ? m.stats.standings : null;
    const hRank = stnd?.home?.rank ? `<span class="rank-pill">#${stnd.home.rank}</span>` : "";
    const aRank = stnd?.away?.rank ? `<span class="rank-pill">#${stnd.away.rank}</span>` : "";

    return `
      <article class="match-card" data-match-id="${esc(m.id)}" tabindex="0" role="button">
        <div class="mc-head">
          <span class="mc-league">${esc(m.league?.name_ar || "")}</span>
          <div class="mc-head-end">
            <span class="status-tag ${st.cls}" title="${esc(fmtFull(m.kickoff))}">${eff === "live" ? '<span class="live-beacon sm"></span>' : ""}${esc(st.text)}</span>
            <button class="star-btn ${isFavMatch(m.id) ? "active" : ""}" data-fav-match="${esc(m.id)}" type="button" aria-label="المفضلة">${ICO.star}</button>
          </div>
        </div>

        <div class="mc-stage">
          <div class="mc-team">${crest(m.home)}<span class="mc-team-name">${esc(m.home.name_ar)} ${hRank}</span></div>
          <div class="mc-center">${hasScore ? `<span class="mc-score">${m.score.home} - ${m.score.away}</span>` : `<span class="mc-vs">VS</span>`}</div>
          <div class="mc-team">${crest(m.away)}<span class="mc-team-name">${esc(m.away.name_ar)} ${aRank}</span></div>
        </div>

        <div class="mc-metrics-row">
          <span class="mc-metric">${ICO.target} xG <strong>${xg != null ? Number(xg).toFixed(1) : "—"}</strong></span>
          <span class="mc-metric c-sky">${ICO.flag} ${cLbl} <strong>${cDisp}</strong></span>
          <span class="mc-metric c-emerald">${ICO.clock} هدف ش1 <strong>${htDisp}</strong></span>
        </div>

        ${flags.length ? `<div class="mc-flags">${flags.join("")}</div>` : ""}

        ${top ? `
          <div class="mc-pick">
            <div class="mc-pick-top">
              <div class="mc-pick-info">
                <div class="mc-pick-kicker">أعلى احتمال <span class="conf-tag conf-${esc(top.confidence)}">${esc(top.confidence_ar)}</span></div>
                <div class="mc-pick-label">${esc(top.short_ar)}</div>
              </div>
              <span class="prob-chip prob-${t}">${top.probability}%</span>
            </div>
            <div class="meter-track"><div class="meter-fill ${t}" style="width:${top.probability}%"></div></div>
          </div>` : ""}
      </article>`;
  }

  function renderMatches() {
    const all = state.data.matches || [];
    const list = matchList();
    $("matchesSummaryLine").textContent = list.length === all.length
      ? `${all.length} مباراة اليوم`
      : `${list.length} من أصل ${all.length} مباراة`;

    if (!list.length) {
      $("matchesGrid").innerHTML = "";
      $("matchesEmpty").hidden = false;
      return;
    }
    $("matchesEmpty").hidden = true;

    // Group strictly by league: Major Leagues -> Other European -> Arab/African Leagues
    const stOrd = { live: 0, upcoming: 1, finished: 2, postponed: 3 };
    const groups = new Map();
    for (const m of list) {
      const name = m.league?.name_ar || "بطولات أخرى";
      if (!groups.has(name)) {
        groups.set(name, { name, meta: leagueMeta(m.league), matches: [] });
      }
      groups.get(name).matches.push(m);
    }
    const orderedGroups = [...groups.values()].sort((a, b) => a.meta.rank - b.meta.rank || a.name.localeCompare(b.name, "ar"));

    $("matchesGrid").innerHTML = orderedGroups.map((g) => {
      g.matches.sort((a, b) => (stOrd[effStatus(a)] ?? 4) - (stOrd[effStatus(b)] ?? 4) || (a.kickoff || "").localeCompare(b.kickoff || ""));
      const liveCnt = g.matches.filter((m) => effStatus(m) === "live").length;
      const cntLbl = g.matches.length === 1 ? "مباراة واحدة" : g.matches.length === 2 ? "مباراتان" : `${g.matches.length} مباريات`;
      return `
        <div class="league-group">
          <div class="league-group-head tier-${g.meta.tier}">
            <div class="lg-head-start">
              <span class="lg-tier-dot ${g.meta.tier}"></span>
              <h2 class="lg-group-title">${esc(g.name)}</h2>
              <span class="lg-tier-badge ${g.meta.tier}">${esc(g.meta.label)}</span>
            </div>
            <div class="lg-head-end">
              ${liveCnt > 0 ? `<span class="lg-live-chip"><span class="live-beacon sm"></span>${liveCnt} مباشر</span>` : ""}
              <span class="lg-count-chip">${cntLbl}</span>
            </div>
          </div>
          <div class="matches-grid">
            ${g.matches.map(matchCardHtml).join("")}
          </div>
        </div>`;
    }).join("");
  }

  function renderTopPicks() {
    $("thresholdReadout").textContent = `${state.threshold}%`;
    const list = [];
    for (const m of state.data.matches || []) {
      for (const p of allMarkets(m)) {
        if (p.probability < state.threshold) continue;
        if (state.market !== "all" && p.category !== state.market) continue;
        list.push({ m, p });
      }
    }
    list.sort((a, b) => state.sortBy === "kickoff"
      ? (a.m.kickoff || "").localeCompare(b.m.kickoff || "") || b.p.probability - a.p.probability
      : b.p.probability - a.p.probability || (a.m.kickoff || "").localeCompare(b.m.kickoff || ""));

    $("sideCountPicks").textContent = String(list.length);
    $("picksSummaryBar").textContent = `عرض ${list.length} احتمال بنسبة ${state.threshold}% فأعلى عبر ${new Set(list.map((x) => x.m.id)).size} مباراة.`;

    if (!list.length) {
      $("topPicksGrid").innerHTML = ""; $("topPicksEmpty").hidden = false; return;
    }
    $("topPicksEmpty").hidden = true;

    $("topPicksGrid").innerHTML = list.map(({ m, p }) => {
      const st = stLabel(m);
      const t = tier(p.probability);
      const cat = p.category === "corners" ? "الركنيات · " : "";
      return `
        <article class="pick-card">
          <div class="pair-head">
            <div class="pair-click" data-open-match="${esc(m.id)}">
              <div class="mini-pair">${miniCrest(m.home)}${miniCrest(m.away)}</div>
              <div>
                <h3 class="pair-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</h3>
                <div class="pair-sub"><span>${esc(m.league?.name_ar || "")}</span><span class="status-tag ${st.cls}">${esc(st.text)}</span></div>
              </div>
            </div>
            <button class="star-btn ${isFavPick(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${ICO.star}</button>
          </div>
          <div class="pick-market-bar">
            <div><div class="pick-market-title">${cat}${esc(p.label_ar)}</div><span class="conf-tag conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div>
            <span class="prob-chip prob-${t}">${p.probability}%</span>
          </div>
          <p class="pick-reason">${esc(p.reason_ar)}</p>
          <div class="pick-foot">
            <button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓ في سجلّي" : "+ أضف لتوقعاتي"}</button>
            <button class="text-link" data-open-match="${esc(m.id)}" type="button">تفاصيل المباراة</button>
          </div>
        </article>`;
    }).join("");
  }

  function computeCouponMath(legs) {
    if (!legs || !legs.length) return { avg: 0, combined: 0 };
    const avg = legs.reduce((s, p) => s + Number(p.probability || 0), 0) / legs.length;
    const prod = legs.reduce((acc, p) => acc * (Number(p.probability || 0) / 100), 1) * 100;
    return { avg: Number(avg.toFixed(1)), combined: Number(prod.toFixed(1)) };
  }

  function computeCouponStatus(legs) {
    if (!legs || !legs.length) return "pending";
    const anyLost = legs.some((p) => p.hit === false);
    if (anyLost) return "lost";
    const allWon = legs.every((p) => p.hit === true);
    if (allWon) return "won";
    const anyLive = legs.some((p) => p.status === "live");
    if (anyLive) return "live";
    return "pending";
  }

  function isLegInCouponDraft(matchId, marketKey) {
    return state.couponDraft.some((x) => x.match_id === matchId && x.market_key === marketKey);
  }

  function toggleDraftLeg(matchId, marketKey) {
    const idx = state.couponDraft.findIndex((x) => x.match_id === matchId);
    if (idx >= 0 && state.couponDraft[idx].market_key === marketKey) {
      state.couponDraft.splice(idx, 1);
      toast("أُزيل الاختيار من مسودة كوبونك");
    } else {
      const m = (state.data?.matches || []).find((x) => x.id === matchId);
      const p = m ? allMarkets(m).find((x) => x.market_key === marketKey) : null;
      if (!m || !p) { toast("تعذر إضافة الاختيار"); return; }
      const leg = {
        match_id: m.id,
        kickoff: m.kickoff || "",
        league_ar: m.league?.name_ar || "",
        home_name_ar: m.home?.name_ar || m.home?.name || "",
        away_name_ar: m.away?.name_ar || m.away?.name || "",
        home_logo: m.home?.logo || "",
        away_logo: m.away?.logo || "",
        market_key: p.market_key,
        market_short_ar: p.short_ar || p.label_ar,
        market_label_ar: p.label_ar || p.short_ar,
        probability: Number(p.probability || 0),
        status: m.status || "upcoming",
        score: m.score ? { ...m.score } : null,
        hit: null,
      };
      if (m.status === "finished" && m.score?.home != null && m.score?.away != null) {
        leg.hit = evalMarketOutcome(p.market_key, +m.score.home, +m.score.away, m.actual_stats || null);
      }
      if (idx >= 0) {
        state.couponDraft[idx] = leg;
        toast(`تم استبدال توقع المباراة في المسودة (${state.couponDraft.length})`);
      } else {
        state.couponDraft.push(leg);
        toast(`أُضيف لمسودة كوبونك (${state.couponDraft.length})`);
      }
    }
    writeJson(STORE.couponDraft, state.couponDraft);
    renderCustomCouponBuilder();
    if (state.selectedId === matchId) renderModal(matchId);
  }

  function autoGradeCustomCoupons() {
    const matches = state.data?.matches || [];
    if (!matches.length || !state.customCoupons.length) return;
    const byId = new Map(matches.map((m) => [m.id, m]));
    let changed = false;
    for (const c of state.customCoupons) {
      const prevSt = c.status;
      for (const leg of (c.picks || [])) {
        const m = byId.get(leg.match_id);
        if (!m) continue;
        const newSt = m.status || leg.status;
        if (leg.status !== newSt) { leg.status = newSt; changed = true; }
        if (m.score && m.score.home != null && m.score.away != null) {
          const scoreStr = `${m.score.home}-${m.score.away}`;
          if (leg.final_score !== scoreStr) { leg.final_score = scoreStr; changed = true; }
          leg.score = { home: +m.score.home, away: +m.score.away };
          if (m.status === "finished" && !leg.manual_override) {
            const hit = evalMarketOutcome(leg.market_key, +m.score.home, +m.score.away, m.actual_stats || null);
            if (hit !== null && leg.hit !== hit) { leg.hit = hit; changed = true; }
          }
        }
      }
      const nextSt = computeCouponStatus(c.picks || []);
      if (c.status !== nextSt) { c.status = nextSt; changed = true; }
      if (prevSt !== nextSt && (nextSt === "won" || nextSt === "lost")) {
        toast(nextSt === "won" ? `مبروك! تحقق كوبونك «${c.title_ar}»` : `انتهى كوبونك «${c.title_ar}»`);
      }
    }
    if (changed) writeJson(STORE.customCoupons, state.customCoupons);
  }

  function copyCustomCouponText(cid) {
    const c = state.customCoupons.find((x) => x.id === cid);
    if (!c) return;
    const stTxt = c.status === "won" ? "ناجح" : c.status === "lost" ? "لم يتحقق" : c.status === "live" ? "جارٍ الآن" : "قيد الانتظار";
    const lines = [
      `🎯 ${c.title_ar} (كوبون خاص · ${stTxt}) — رادار الكرة`,
      ...((c.picks || []).map((p, i) => {
        const mark = p.hit === true ? "✓" : p.hit === false ? "✗" : "⏳";
        return `${i + 1}. ${mark} ${p.home_name_ar} × ${p.away_name_ar} | ${p.market_short_ar} (${p.probability}%)${p.final_score ? ` [${p.final_score}]` : ""}`;
      })),
      `📊 متوسط النسبة: ${c.average_probability}% | النسبة المجمّعة الحقيقية: ${c.combined_probability}%`,
      "ملاحظة: احتمالات إحصائية تاريخية وليست ضماناً للنتائج.",
    ];
    const txt = lines.join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast("تم نسخ كوبونك الخاص")).catch(() => fallbackCopy(txt));
    } else {
      fallbackCopy(txt);
    }
  }

  function populateBuilderMarkets(matchId) {
    const sel = $("cbMarketSelect");
    const m = (state.data?.matches || []).find((x) => x.id === matchId);
    if (!m) { sel.innerHTML = ""; return; }
    const probs = m.probabilities || [];
    const specs = m.special_markets || [];
    const opt = (p) => `<option value="${esc(p.market_key)}">${esc(p.short_ar || p.label_ar)} (${p.probability}%)</option>`;
    sel.innerHTML =
      (probs.length ? `<optgroup label="الأهداف والنتائج">${probs.map(opt).join("")}</optgroup>` : "") +
      (specs.length ? `<optgroup label="الركنيات وهدف الشوط الأول">${specs.filter((x) => x.category !== "cards").map(opt).join("")}</optgroup>` : "");
  }

  function renderCustomCouponBuilder() {
    const matches = state.data?.matches || [];
    const mSel = $("cbMatchSelect");
    const prevVal = mSel.value;
    mSel.innerHTML = matches.length
      ? matches.map((m) => `<option value="${esc(m.id)}">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)} (${esc(fmtTime(m.kickoff))})</option>`).join("")
      : `<option value="">لا توجد مباريات متاحة</option>`;
    if (prevVal && matches.some((m) => m.id === prevVal)) mSel.value = prevVal;
    if (mSel.value) populateBuilderMarkets(mSel.value);
    else $("cbMarketSelect").innerHTML = "";

    const draft = state.couponDraft || [];
    const math = computeCouponMath(draft);
    $("cbDraftCount").textContent = draft.length
      ? `المسودة الحالية (${draft.length} ${draft.length === 1 ? "مباراة" : draft.length === 2 ? "مباراتان" : "مباريات"})`
      : "المسودة فارغة (0 مباريات)";
    $("cbDraftAvg").textContent = draft.length ? `${math.avg.toFixed(1)}%` : "—";
    $("cbDraftCombined").textContent = draft.length ? `${math.combined.toFixed(1)}%` : "—";
    $("cbSaveBtn").disabled = draft.length === 0;
    $("cbDraftList").innerHTML = draft.length
      ? draft.map((p) => `
          <div class="cb-draft-item">
            <div class="cb-draft-info">
              <strong>${esc(p.home_name_ar)} × ${esc(p.away_name_ar)}</strong>
              <span>${esc(p.market_short_ar)} · ${esc(fmtTime(p.kickoff))}</span>
            </div>
            <div class="cb-draft-right">
              <span class="prob-chip prob-${tier(p.probability)}" style="padding:2px 7px;font-size:.76rem">${p.probability}%</span>
              <button class="cb-rem-btn" data-cb-remove="${esc(p.match_id)}" type="button" title="إزالة">×</button>
            </div>
          </div>`).join("")
      : `<div class="track-desc">لم تتم إضافة أي مباراة بعد — اختر مباراة وسوقاً بالأعلى ثم اضغط «إضافة للكوبون».</div>`;
  }

  function renderCustomCoupons() {
    const list = state.customCoupons || [];
    const kpiWrap = $("customCouponsKpis");
    if (list.length) {
      const won = list.filter((c) => c.status === "won").length;
      const lost = list.filter((c) => c.status === "lost").length;
      const graded = won + lost;
      kpiWrap.hidden = false;
      $("ccTotal").textContent = String(list.length);
      $("ccWon").textContent = String(won);
      $("ccLost").textContent = String(lost);
      $("ccRate").textContent = graded > 0 ? `${((won / graded) * 100).toFixed(0)}%` : "—";
    } else {
      kpiWrap.hidden = true;
    }

    if (!list.length) {
      $("customCouponsGrid").innerHTML = "";
      $("customCouponsEmpty").hidden = false;
      return;
    }
    $("customCouponsEmpty").hidden = true;

    $("customCouponsGrid").innerHTML = list.map((c) => {
      const picks = c.picks || [];
      const done = picks.filter((p) => p.hit !== null && p.hit !== undefined).length;
      const hitCnt = picks.filter((p) => p.hit === true).length;
      const stTxt = c.status === "won" ? "ناجح" : c.status === "lost" ? "لم يتحقق" : c.status === "live" ? "جارٍ الآن" : "قيد الانتظار";
      const stCls = c.status === "won" ? "prob-high" : c.status === "lost" ? "prob-danger" : c.status === "live" ? "prob-med" : "prob-low";
      return `
        <article class="coupon-card type-custom">
          <div class="coupon-head">
            <div class="coupon-title-wrap">
              <div class="coupon-title-row">
                <h3>${esc(c.title_ar)}</h3>
                <span class="coupon-type-badge custom">خاص</span>
              </div>
              <div class="coupon-meta-badges">
                <span>${picks.length} ${picks.length === 1 ? "مباراة" : "مباريات"}</span>
                ${done > 0 ? `<span>· تحقق ${hitCnt}/${picks.length}</span>` : ""}
                <span>· ${esc(fmtDate(c.created_at))}</span>
              </div>
            </div>
            <span class="conf-tag ${stCls}">${stTxt}</span>
          </div>

          <div class="coupon-kpis">
            <div class="coupon-kpi">
              <span>متوسط النسبة</span>
              <strong class="c-sky">${Number(c.average_probability || 0).toFixed(1)}%</strong>
            </div>
            <div class="coupon-kpi">
              <span>النسبة المجمّعة الحقيقية</span>
              <strong class="${Number(c.combined_probability || 0) >= 50 ? "c-emerald" : "c-amber"}">${Number(c.combined_probability || 0).toFixed(1)}%</strong>
            </div>
          </div>

          <div class="coupon-picks-list">
            ${picks.map((p, idx) => {
              const t = tier(p.probability);
              const scoreTxt = p.final_score ? ` · ${p.final_score}` : "";
              const pStatus = p.status === "live" ? "مباشر" : p.status === "finished" ? "انتهت" : fmtTime(p.kickoff);
              const hitMark = p.hit === true
                ? `<span class="coupon-hit-mark hit" title="تحقق">✓</span>`
                : p.hit === false
                  ? `<span class="coupon-hit-mark miss" title="لم يتحقق">✗</span>`
                  : `<span class="coupon-hit-mark wait" title="قيد الانتظار">•</span>`;
              return `
                <div class="coupon-pick-row custom-leg-row">
                  <div class="mini-pair">
                    ${miniCrest({ name: p.home_name_ar, name_ar: p.home_name_ar, logo: p.home_logo })}
                    ${miniCrest({ name: p.away_name_ar, name_ar: p.away_name_ar, logo: p.away_logo })}
                  </div>
                  <div class="coupon-pick-main" data-open-match="${esc(p.match_id)}" role="button" tabindex="0">
                    <div class="coupon-pick-teams">${esc(p.home_name_ar)} × ${esc(p.away_name_ar)}</div>
                    <div class="coupon-pick-sub">
                      <span>${esc(p.market_short_ar)}</span>
                      <span>·</span>
                      <span>${esc(pStatus)}${esc(scoreTxt)}</span>
                    </div>
                  </div>
                  <div class="coupon-pick-right">
                    <span class="prob-chip prob-${t}" style="padding:3px 8px;font-size:.78rem">${p.probability}%</span>
                    <div class="cc-leg-manual">
                      <button class="cc-manual-btn ${p.hit === true ? "hit" : ""}" data-cc-set="${esc(c.id)}" data-cc-leg="${idx}" data-cc-val="true" type="button" title="تحديد كناجح">✓</button>
                      <button class="cc-manual-btn ${p.hit === false ? "miss" : ""}" data-cc-set="${esc(c.id)}" data-cc-leg="${idx}" data-cc-val="false" type="button" title="تحديد كخاسر">✗</button>
                    </div>
                    ${hitMark}
                  </div>
                </div>`;
            }).join("")}
          </div>

          <div class="coupon-actions">
            <button class="coupon-action-btn primary" data-cc-copy="${esc(c.id)}" type="button">${ICO.copy} نسخ الكوبون</button>
            <button class="coupon-action-btn danger-btn" data-cc-del="${esc(c.id)}" type="button">حذف الكوبون</button>
          </div>
        </article>`;
    }).join("");
  }

  function renderCoupons() {
    const coupons = state.data.coupons || [];
    $("sideCountCoupons").textContent = String(coupons.length + (state.customCoupons?.length || 0));
    renderCustomCouponBuilder();
    renderCustomCoupons();
    const tr = state.data.track_record || {};
    const cTot = Number(tr.coupons_total || 0);
    const cHits = Number(tr.coupons_hits || 0);
    const cPill = $("couponsTrackPill");
    if (cTot > 0) {
      cPill.hidden = false;
      cPill.textContent = `سجل الكوبونات: ${cHits}/${cTot} (${Number(tr.coupons_hit_rate || 0).toFixed(0)}%) ←`;
    } else {
      cPill.hidden = false;
      cPill.textContent = "سجل نجاح الكوبونات ←";
    }

    if (!coupons.length) {
      $("couponsGrid").innerHTML = "";
      $("couponsEmpty").hidden = false;
      return;
    }
    $("couponsEmpty").hidden = true;

    $("couponsGrid").innerHTML = coupons.map((c) => {
      const saved = isFavCoupon(c);
      const countLbl = c.match_count === 3 ? "3 مباريات" : `${c.match_count} مباريات`;
      const doneLegs = (c.picks || []).filter((p) => p.hit !== null && p.hit !== undefined);
      const wonLegs = doneLegs.filter((p) => p.hit === true).length;
      const legProgress = doneLegs.length > 0 ? ` · تحقق ${wonLegs}/${c.match_count}` : "";
      const stTxt = c.status === "won" ? "ناجح" : c.status === "lost" ? "لم يتحقق" : c.status === "live" ? "جارٍ الآن" : "قيد الانتظار";
      const stCls = c.status === "won" ? "prob-high" : c.status === "lost" ? "prob-danger" : c.status === "live" ? "prob-med" : "prob-low";

      return `
        <article class="coupon-card type-${esc(c.id)}">
          <div class="coupon-head">
            <div class="coupon-title-wrap">
              <div class="coupon-title-row">
                <h3>${esc(c.title_ar)}</h3>
                <span class="coupon-type-badge ${esc(c.id)}">${esc(c.badge_ar)}</span>
              </div>
              <div class="coupon-meta-badges">
                <span>${esc(countLbl)}${esc(legProgress)}</span>
                <span>·</span>
                <span class="conf-tag conf-${esc(c.confidence)}">${esc(c.confidence_ar)}</span>
                ${c.ai_validated ? `<span>· مُراجَع بـ Gemini</span>` : ""}
              </div>
            </div>
            <span class="conf-tag ${stCls}">${stTxt}</span>
          </div>

          <p class="coupon-reason">${esc(c.summary_ar)}</p>

          <div class="coupon-kpis">
            <div class="coupon-kpi">
              <span>متوسط النسبة</span>
              <strong class="c-sky">${Number(c.average_probability).toFixed(1)}%</strong>
            </div>
            <div class="coupon-kpi">
              <span>النسبة المجمّعة الحقيقية</span>
              <strong class="${c.combined_probability >= 58 ? "c-emerald" : "c-amber"}">${Number(c.combined_probability).toFixed(1)}%</strong>
            </div>
          </div>

          <div class="coupon-picks-list">
            ${(c.picks || []).map((p) => {
              const t = tier(p.probability);
              const hitHtml = p.hit === true
                ? `<span class="coupon-hit-mark hit" title="تحقق">✓</span>`
                : p.hit === false
                  ? `<span class="coupon-hit-mark miss" title="لم يتحقق">✗</span>`
                  : "";
              const pStatus = p.status === "live" ? "مباشر" : p.status === "finished" ? "انتهت" : fmtTime(p.kickoff);
              return `
                <div class="coupon-pick-row" data-open-match="${esc(p.match_id)}" role="button" tabindex="0">
                  <div class="mini-pair">
                    ${miniCrest({ name: p.home_name_ar, name_ar: p.home_name_ar, logo: p.home_logo })}
                    ${miniCrest({ name: p.away_name_ar, name_ar: p.away_name_ar, logo: p.away_logo })}
                  </div>
                  <div class="coupon-pick-main">
                    <div class="coupon-pick-teams">${esc(p.home_name_ar)} × ${esc(p.away_name_ar)}</div>
                    <div class="coupon-pick-sub">
                      <span>${esc(p.market_short_ar)}</span>
                      <span>·</span>
                      <span>${esc(pStatus)}</span>
                    </div>
                  </div>
                  <div class="coupon-pick-right">
                    <span class="prob-chip prob-${t}" style="padding:3px 8px;font-size:.8rem">${p.probability}%</span>
                    <button class="coupon-pick-track ${isInMyPicks(p.match_id, p.market_key) ? "added" : ""}" data-track-match="${esc(p.match_id)}" data-track-key="${esc(p.market_key)}" type="button" title="${isInMyPicks(p.match_id, p.market_key) ? "في سجلّي" : "أضف لتوقعاتي"}">${isInMyPicks(p.match_id, p.market_key) ? "✓" : "+"}</button>
                    ${hitHtml}
                  </div>
                </div>`;
            }).join("")}
          </div>

          <div class="coupon-actions">
            <button class="coupon-action-btn primary" data-copy-coupon="${esc(c.id)}" type="button">${ICO.copy} نسخ الكوبون</button>
            <button class="coupon-action-btn ${saved ? "saved" : ""}" data-fav-coupon="${esc(c.id)}" type="button">${ICO.star} ${saved ? "محفوظ" : "حفظ الكوبون"}</button>
          </div>
        </article>`;
    }).join("");
  }

  function renderMyPicks() {
    updateMyPicksBadge();
    const all = state.myPicks || [];
    const won = all.filter((x) => x.status === "won").length;
    const lost = all.filter((x) => x.status === "lost").length;
    const pend = all.filter((x) => x.status === "pending").length;
    const graded = won + lost;
    $("mpTotal").textContent = String(all.length);
    $("mpWon").textContent = String(won);
    $("mpLost").textContent = String(lost);
    $("mpPending").textContent = String(pend);
    $("mpRate").textContent = graded > 0 ? `${((won / graded) * 100).toFixed(1)}%` : "—";

    // Render "ماذا تعلّم النظام؟" from meta.learning_summary
    const ls = state.data?.meta?.learning_summary || {};
    const totalGraded = Number(ls.total_graded || 0);
    const activeCount = Number(ls.active_markets || 0);
    const minSamples = Number(ls.min_samples || 20);
    $("learningStatusChip").textContent = activeCount > 0
      ? `المعايرة مفعّلة (${activeCount} أسواق)`
      : `${totalGraded} نتيجة مقيّمة · التفعيل عند ${minSamples}/سوق`;
    $("learningReflection").textContent = ls.reflection_ar
      || `يراقب النظام دقة التوقعات يومياً ولا يفعّل التعديل التلقائي (بحد أقصى ±${ls.max_adjustment || 6}%) إلا بعد ${minSamples} مباراة مقيّمة لكل سوق.`;

    const hiParts = [];
    if (ls.brier_score != null) {
      const bVal = Number(ls.brier_score).toFixed(3);
      const bCls = ls.brier_score <= 0.21 ? "pos" : ls.brier_score <= 0.25 ? "" : "neg";
      hiParts.push(`<div class="learn-hi-box"><div><small>جودة المعايرة (Brier Score)</small><strong>${esc(ls.calibration_grade || "—")}</strong></div><span class="lm-offset brier-chip ${bCls}">${bVal}</span></div>`);
    }
    if (ls.log_loss != null || ls.logit_temp != null) {
      const llTxt = ls.log_loss != null ? Number(ls.log_loss).toFixed(3) : "—";
      const tTxt = ls.logit_temp != null ? `T=${Number(ls.logit_temp).toFixed(2)}` : "";
      hiParts.push(`<div class="learn-hi-box"><div><small>Log-Loss / مقياس الحرارة</small><strong>${esc(tTxt || "معاير")}</strong></div><span class="lm-offset brier-chip">${llTxt}</span></div>`);
    }
    if (ls.ensemble) {
      const mw = Math.round(Number(ls.ensemble.model_weight || 0.75) * 100);
      const kw = Math.round(Number(ls.ensemble.market_weight || 0.25) * 100);
      hiParts.push(`<div class="learn-hi-box"><div><small>أوزان الدمج التكيّفي</small><strong>نموذجنا ${mw}% · السوق ${kw}%</strong></div><span class="lm-offset">${Number(ls.ensemble.pair_count || 0)} مقارنة</span></div>`);
    }
    if (ls.strongest_market) {
      const s = ls.strongest_market;
      hiParts.push(`<div class="learn-hi-box"><div><small>أقوى سوق حالياً</small><strong>${esc(s.label_ar)}</strong></div><span class="lm-offset pos">${s.actual_rate}% (${s.bias >= 0 ? "+" : ""}${s.bias})</span></div>`);
    }
    if (ls.weakest_market && (!ls.strongest_market || ls.weakest_market.market_key !== ls.strongest_market.market_key)) {
      const w = ls.weakest_market;
      hiParts.push(`<div class="learn-hi-box"><div><small>سوق يحتاج حذراً</small><strong>${esc(w.label_ar)}</strong></div><span class="lm-offset ${w.bias < 0 ? "neg" : ""}">${w.actual_rate}% (${w.bias >= 0 ? "+" : ""}${w.bias})</span></div>`);
    }
    $("learningHighlights").innerHTML = hiParts.join("");

    const lm = Array.isArray(ls.markets) ? ls.markets : [];
    $("learningMarketsGrid").innerHTML = lm.map((m) => {
      const adj = Number(m.calibration_adjustment || 0);
      const cls = !m.calibration_active ? "" : adj > 0 ? "pos" : adj < 0 ? "neg" : "";
      const tag = !m.calibration_active ? `${m.count}/${minSamples}` : adj === 0 ? "متوازن" : `${adj > 0 ? "+" : ""}${adj}%`;
      return `<div class="lm-card">
        <div class="lm-head"><span>${esc(m.label_ar)}</span><span class="lm-offset ${cls}">${tag}</span></div>
        <div class="lm-meta"><span>توقع ${m.avg_predicted}%</span><span>فعلي ${m.actual_rate}%</span><span>${m.hits}/${m.count}</span></div>
      </div>`;
    }).join("");

    // Personal market breakdown
    const mStats = new Map();
    for (const p of all) {
      if (p.status !== "won" && p.status !== "lost") continue;
      const cur = mStats.get(p.market_key) || { label: p.market_label, total: 0, won: 0 };
      cur.total++;
      if (p.status === "won") cur.won++;
      mStats.set(p.market_key, cur);
    }
    if (mStats.size > 0) {
      $("myMarketsCard").hidden = false;
      const arr = [...mStats.values()].sort((a, b) => (b.won / b.total) - (a.won / a.total));
      $("myMarketsBreakdown").innerHTML = arr.map((x) => {
        const rate = (x.won / x.total) * 100;
        return `<div class="ctype-box">
          <div class="ctype-head"><span>${esc(x.label)}</span></div>
          <div class="ctype-stats"><strong>${rate.toFixed(0)}%</strong><small>${x.won}/${x.total} ناجح</small></div>
          <div class="meter-track"><div class="meter-fill ${rate >= 65 ? "emerald" : rate >= 45 ? "amber" : "danger"}" style="width:${rate}%"></div></div>
        </div>`;
      }).join("");
    } else {
      $("myMarketsCard").hidden = true;
    }

    // Filtered chronological picks list
    const filtered = all.filter((x) => state.myPicksFilter === "all" || x.status === state.myPicksFilter);
    if (!filtered.length) {
      $("myPicksList").innerHTML = "";
      $("myPicksEmpty").hidden = false;
      return;
    }
    $("myPicksEmpty").hidden = true;
    $("myPicksList").innerHTML = filtered.map((p) => {
      const stTxt = p.status === "won" ? "نجح" : p.status === "lost" ? "لم ينجح" : "قيد الانتظار";
      const stCls = p.status === "won" ? "prob-high" : p.status === "lost" ? "prob-danger" : "prob-med";
      return `
        <article class="mp-card">
          <div class="mp-card-top">
            <div>
              <h3 class="mp-title">${esc(p.home)} × ${esc(p.away)}</h3>
              <div class="mp-sub">${esc(p.league_ar || "")} · ${fmtFull(p.kickoff_utc)}</div>
            </div>
            <span class="conf-tag ${stCls}">${stTxt}</span>
          </div>
          <div class="mp-mid">
            <span><strong>${esc(p.market_label)}</strong>${p.final_score ? ` · النتيجة ${esc(p.final_score)}` : ""}</span>
            <span class="prob-chip prob-${tier(p.predicted_prob)}" style="padding:2px 8px;font-size:.78rem">${p.predicted_prob}%</span>
          </div>
          ${p.note ? `<p class="mp-note">${esc(p.note)}</p>` : ""}
          <div class="mp-actions">
            <div class="mp-status-btns">
              <button class="mp-mini-btn ${p.status === "won" ? "active-won" : ""}" data-mp-set="${esc(p.id)}" data-mp-val="won" type="button">✓ نجح</button>
              <button class="mp-mini-btn ${p.status === "lost" ? "active-lost" : ""}" data-mp-set="${esc(p.id)}" data-mp-val="lost" type="button">✗ خسر</button>
              <button class="mp-mini-btn" data-mp-set="${esc(p.id)}" data-mp-val="pending" type="button">↺ انتظار</button>
            </div>
            <div class="mp-status-btns">
              <button class="mp-mini-btn" data-mp-note="${esc(p.id)}" type="button">ملاحظة</button>
              <button class="mp-mini-btn danger" data-mp-del="${esc(p.id)}" type="button">حذف</button>
            </div>
          </div>
        </article>`;
    }).join("");
  }

  function renderStats() {
    const items = (state.data.matches || []).filter((m) => m.stats?.corners?.available || m.stats?.cards?.available);
    $("statsCoverageText").textContent = `${items.length} من أصل ${(state.data.matches || []).length} مباراة`;
    if (!items.length) { $("statsCardsGrid").innerHTML = ""; $("statsEmpty").hidden = false; return; }
    $("statsEmpty").hidden = true;

    const sorted = [...items].sort((a, b) => {
      if (state.statsSort === "ht") {
        const ah = (a.special_markets || []).find((x) => x.market_key === "ht_over_05")?.probability || 0;
        const bh = (b.special_markets || []).find((x) => x.market_key === "ht_over_05")?.probability || 0;
        return bh - ah;
      }
      if (state.statsSort === "kickoff") return (a.kickoff || "").localeCompare(b.kickoff || "");
      return (b.stats?.corners?.expected_total || 0) - (a.stats?.corners?.expected_total || 0);
    });

    $("statsCardsGrid").innerHTML = sorted.map((m) => {
      const st = stLabel(m), c = m.stats?.corners || {}, act = m.actual_stats || null;
      const cL = (m.special_markets || []).filter((x) => x.category === "corners").sort((a, b) => a.market_key.localeCompare(b.market_key));
      const htP = (m.special_markets || []).find((x) => x.market_key === "ht_over_05");
      const hitMark = (x) => x.hit === true ? " ✓" : x.hit === false ? " ✗" : "";
      return `
        <article class="stat-card">
          <div class="pair-head">
            <div class="pair-click" data-open-match="${esc(m.id)}">
              <div class="mini-pair">${miniCrest(m.home)}${miniCrest(m.away)}</div>
              <div>
                <h3 class="pair-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</h3>
                <div class="pair-sub"><span>${esc(m.league?.name_ar || "")}</span><span class="status-tag ${st.cls}">${esc(st.text)}</span></div>
              </div>
            </div>
            <button class="text-link" data-open-match="${esc(m.id)}" type="button">التفاصيل</button>
          </div>
          <div class="dual-stat-boxes">
            <div class="disc-box">
              <div class="disc-top"><span>${act?.corners_total != null ? "الركنيات (فعلي)" : "الركنيات المتوقعة"}</span><strong class="c-sky">${act?.corners_total != null ? `${act.corners_total} (${act.corners_home}-${act.corners_away})` : (c.available ? c.expected_total : "—")}</strong></div>
              ${c.available ? `<div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${c.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${c.away.avg_for}</b></span></div>
              <div class="disc-lines">${cL.map((l) => `<span class="line-tag ${l.hit === true ? "prob-high" : l.hit === false ? "prob-danger" : `prob-${tier(l.probability)}`}">${esc(l.short_ar)} · ${l.probability}%${hitMark(l)}</span>`).join("")}</div>` : `<small class="track-desc">غير متاحة</small>`}
            </div>
            <div class="disc-box">
              <div class="disc-top"><span>هدف الشوط الأول (+0.5 HT)</span><strong class="c-emerald">${htP ? `${htP.probability}%` : "—"}</strong></div>
              <div class="disc-split"><span>xG متوقع: <b>${Number(m.stats?.xg_total || 0).toFixed(2)}</b></span><span>${htP ? esc(htP.confidence_ar) : "—"}</span></div>
              ${htP ? `<p class="track-desc" style="margin:6px 0 0;font-size:.7rem">${esc(htP.reason_ar)}</p>` : ""}
            </div>
          </div>
        </article>`;
    }).join("");
  }

  function renderTrack() {
    const tr = state.data.track_record || {};
    const t80 = +tr.high_80_total || 0, h80 = +tr.high_80_hits || 0, r80 = +tr.hit_rate_80 || 0;
    const t65 = +tr.medium_65_total || 0, h65 = +tr.medium_65_hits || 0, r65 = +tr.hit_rate_65 || 0;
    $("trackRate80").textContent = t80 ? `${r80.toFixed(1)}%` : "—";
    $("trackSummaryText").textContent = t80 ? `تحقق ${h80} من أصل ${t80} احتمال في المباريات المنتهية.` : "يبدأ التقييم تلقائياً بعد انتهاء أول مباريات اليوم.";
    $("trackProgressFill").style.width = `${Math.min(100, r80)}%`;
    $("trackRate65").textContent = t65 ? `${r65.toFixed(1)}%` : "—";
    $("trackSummary65Text").textContent = t65 ? `تحقق ${h65} من أصل ${t65} احتمال ضمن عينة أوسع.` : "يبدأ التقييم تلقائياً بعد انتهاء أول مباريات اليوم.";
    $("trackProgressFill65").style.width = `${Math.min(100, r65)}%`;
    const list = Array.isArray(tr.recent_results) ? tr.recent_results : [];
    $("recentResultsStrip").innerHTML = list.length
      ? list.map((it) => `<div class="result-item"><div><strong>${esc(it.match_label)}</strong><small>${esc(it.pick_ar)} (${it.probability}%) · ${esc(it.date || "")}</small></div><span class="res-dot ${it.hit ? "hit" : "miss"}">${it.hit ? "✓" : "✗"}</span></div>`).join("")
      : `<div class="track-desc">لا توجد نتائج مقيّمة بعد.</div>`;

    // Dedicated Coupon Success Record
    const cTot = +tr.coupons_total || 0, cHits = +tr.coupons_hits || 0, cRate = +tr.coupons_hit_rate || 0;
    $("couponRecordTotalChip").textContent = `${cTot} كوبون مقيّم`;
    $("couponRecordRate").textContent = cTot ? `${cRate.toFixed(1)}%` : "—";
    $("couponRecordSummary").textContent = cTot
      ? `نجح ${cHits} من أصل ${cTot} كوبون مكتمل (يشترط تحقق جميع مباريات الكوبون).`
      : "سيُحفظ كل كوبون وتُحسب نسبة نجاحه تلقائياً بمجرد انتهاء جميع مبارياته اليومية.";
    $("couponRecordFill").style.width = `${Math.min(100, cRate)}%`;

    const byType = tr.coupons_by_type || {};
    const typeDefs = [
      { id: "safe", title: "الكوبون الآمن", badge: "آمن" },
      { id: "goals", title: "كوبون الأهداف", badge: "أهداف" },
      { id: "balanced", title: "الكوبون المتوازن", badge: "متوازن" },
    ];
    $("couponTypesBreakdown").innerHTML = typeDefs.map((td) => {
      const b = byType[td.id] || { total: 0, hits: 0, hit_rate: 0 };
      const tot = +b.total || 0, hits = +b.hits || 0, rate = +b.hit_rate || 0;
      return `
        <div class="ctype-box">
          <div class="ctype-head"><span>${td.title}</span><span class="coupon-type-badge ${td.id}">${td.badge}</span></div>
          <div class="ctype-stats"><strong>${tot ? `${rate.toFixed(0)}%` : "—"}</strong><small>${hits}/${tot} ناجح</small></div>
          <div class="meter-track"><div class="meter-fill ${td.id === "safe" ? "emerald" : td.id === "balanced" ? "amber" : "low"}" style="width:${tot ? Math.min(100, rate) : 0}%"></div></div>
        </div>`;
    }).join("");

    const cHist = Array.isArray(tr.recent_coupons) ? tr.recent_coupons : [];
    $("couponHistoryList").innerHTML = cHist.length
      ? cHist.map((ch) => `
          <div class="chist-card">
            <div class="chist-head">
              <div>
                <div class="chist-title">
                  <span>${esc(ch.title_ar)}</span>
                  <span class="coupon-type-badge ${esc(ch.id)}">${esc(ch.badge_ar)}</span>
                </div>
                <div class="chist-meta">${esc(ch.date)} · تحقق ${ch.hits_count}/${ch.match_count} · مجمّعة ${Number(ch.combined_probability).toFixed(1)}%</div>
              </div>
              <span class="conf-tag ${ch.won ? "prob-high" : "prob-danger"}">${ch.won ? "ناجح ✓" : "لم يتحقق ✗"}</span>
            </div>
            <div class="chist-legs">
              ${(ch.picks || []).map((lg) => `
                <div class="chist-leg">
                  <span class="chist-leg-main">${esc(lg.match_label)} ${lg.score ? `(${esc(lg.score)})` : ""} · ${esc(lg.market_short_ar)}</span>
                  <span class="chist-leg-end">
                    <span>${lg.probability}%</span>
                    <span class="coupon-hit-mark ${lg.hit ? "hit" : "miss"}" style="width:17px;height:17px;font-size:.62rem">${lg.hit ? "✓" : "✗"}</span>
                  </span>
                </div>`).join("")}
            </div>
          </div>`).join("")
      : `<div class="track-desc">لم يُكتمل أي كوبون يومي بعد — ستظهر البطاقات المؤرشفة هنا فور انتهاء مباريات الكوبون.</div>`;
  }

  function renderFavorites() {
    const el = $("favoritesPageBody");
    const byId = new Map((state.data?.matches || []).map((m) => [m.id, m]));
    if (state.favTab === "matches") {
      if (!state.favMatches.length) {
        el.innerHTML = `<div class="empty-card glass-surface" style="grid-column:1/-1"><h3>لا توجد مباريات محفوظة</h3><p>اضغط على النجمة لحفظ أي مباراة للرجوع إليها سريعاً.</p></div>`;
        return;
      }
      el.innerHTML = state.favMatches.map((id) => {
        const m = byId.get(id);
        return m
          ? `<div class="fav-item"><div class="fav-item-main" data-open-match="${esc(m.id)}"><div class="fav-item-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</div><div class="fav-item-sub">${esc(m.league?.name_ar || "")} · ${esc(m.top_pick?.short_ar || "")} (${m.top_pick?.probability || 0}%)</div></div><button class="icon-btn" data-rm-fav-match="${esc(id)}" type="button">✕</button></div>`
          : `<div class="fav-item"><div><div class="fav-item-title">مباراة سابقة</div><div class="fav-item-sub">${esc(id)}</div></div><button class="icon-btn" data-rm-fav-match="${esc(id)}" type="button">✕</button></div>`;
      }).join("");
    } else if (state.favTab === "picks") {
      if (!state.favPicks.length) {
        el.innerHTML = `<div class="empty-card glass-surface" style="grid-column:1/-1"><h3>لا توجد احتمالات محفوظة</h3><p>احفظ أي احتمال من صفحة أقوى الاحتمالات أو تفاصيل المباراة.</p></div>`;
        return;
      }
      el.innerHTML = state.favPicks.map((key) => {
        const [mid, mk] = key.split("::");
        const m = byId.get(mid);
        const p = m ? allMarkets(m).find((x) => x.market_key === mk) : null;
        return m && p
          ? `<div class="fav-item"><div class="fav-item-main" data-open-match="${esc(m.id)}"><div class="fav-item-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</div><div class="fav-item-sub">${esc(p.label_ar)} · ${p.probability}%</div></div><button class="icon-btn" data-rm-fav-pick="${esc(key)}" type="button">✕</button></div>`
          : `<div class="fav-item"><div><div class="fav-item-title">احتمال سابق</div><div class="fav-item-sub">${esc(mk)}</div></div><button class="icon-btn" data-rm-fav-pick="${esc(key)}" type="button">✕</button></div>`;
      }).join("");
    } else {
      if (!state.favCoupons.length) {
        el.innerHTML = `<div class="empty-card glass-surface" style="grid-column:1/-1"><h3>لا توجد كوبونات محفوظة</h3><p>اضغط على زر "حفظ الكوبون" في صفحة الكوبونات الذكية.</p></div>`;
        return;
      }
      el.innerHTML = state.favCoupons.map((fc) => `
        <div class="fav-item">
          <div class="fav-item-main" data-goto-coupons="1">
            <div class="fav-item-title">${esc(fc.title_ar)} (${esc(fc.date)})</div>
            <div class="fav-item-sub">متوسط ${fc.average_probability}% · مجمّعة ${fc.combined_probability}% · ${fc.match_count} مباريات</div>
            <div class="fav-item-sub" style="margin-top:3px">${esc(fc.picks_text)}</div>
          </div>
          <button class="icon-btn" data-rm-fav-coupon="${esc(fc.key)}" type="button">✕</button>
        </div>`).join("");
    }
  }

  function formBox(name, f, tag) {
    const pills = (f?.pills || []).map((r) => `<span class="f-pill ${r}">${r === "W" ? "ف" : r === "D" ? "ت" : "خ"}</span>`).join("");
    const rows = (f?.recent_matches || []).slice(0, 5).map((r) => `<div class="recent-row"><span>${esc(r.opponent)} (${r.venue === "H" ? "أرض" : "خارج"})</span><strong>${r.gf}-${r.ga}</strong></div>`).join("");
    return `<div class="form-box"><div class="form-top"><span>${esc(name)}</span><small class="track-desc">${esc(tag)}</small></div><div class="form-pills">${pills || `<small class="track-desc">—</small>`}</div><div class="track-desc" style="margin-bottom:6px">له <b>${Number(f?.weighted_gf || 0).toFixed(1)}</b> · عليه <b>${Number(f?.weighted_ga || 0).toFixed(1)}</b></div>${rows}</div>`;
  }

  function renderModal(mid) {
    const m = (state.data.matches || []).find((x) => x.id === mid);
    if (!m) return;
    state.selectedId = mid;
    const st = stLabel(m), s = m.stats || {};
    const hF = state.formMode === "split" ? (s.home_split || s.home_form) : s.home_form;
    const aF = state.formMode === "split" ? (s.away_split || s.away_form) : s.away_form;
    const hGf = +hF?.weighted_gf || 0, aGf = +aF?.weighted_gf || 0, hGa = +hF?.weighted_ga || 0, aGa = +aF?.weighted_ga || 0;
    const mx = Math.max(2.5, hGf, aGf, hGa, aGa);
    const hasScore = m.score && m.score.home != null && m.score.away != null;
    const c = s.corners || {}, y = s.cards || {}, h2h = s.h2h || { count: 0, matches: [] };
    const specials = m.special_markets || [];
    const stnd = s.standings?.available ? s.standings : null;
    const hRankBadge = stnd?.home?.rank ? `<span class="rank-pill">#${stnd.home.rank} · ${stnd.home.points} ن</span>` : "";
    const aRankBadge = stnd?.away?.rank ? `<span class="rank-pill">#${stnd.away.rank} · ${stnd.away.points} ن</span>` : "";
    const mc = s.market_consensus?.available ? s.market_consensus : null;
    const lu = s.lineups?.confirmed ? s.lineups : null;
    const sot = s.shots_on_target?.available ? s.shots_on_target : null;
    const adv = s.advanced_metrics?.available ? s.advanced_metrics : null;
    const sosH = s.sos?.home?.available ? s.sos.home : null;
    const sosA = s.sos?.away?.available ? s.sos.away : null;
    const sb = s.season_baseline?.available ? s.season_baseline : null;
    const inj = s.injuries && (s.injuries.available || s.injuries.referee) ? s.injuries : null;
    const elo = s.elo && s.elo.home != null && s.elo.away != null ? s.elo : null;
    const nb = s.no_bet?.flagged ? s.no_bet : null;
    const alerts = [];
    if (nb && (nb.reasons_ar || []).length) alerts.push(`تحذير تذبذب عالٍ: ${nb.reasons_ar.join(" · ")}.`);
    if (s.congestion?.home?.alert) alerts.push(`إجهاد: ${m.home.name_ar} لعب قبل ${s.congestion.home.days_rest} أيام فقط.`);
    if (s.congestion?.away?.alert) alerts.push(`إجهاد: ${m.away.name_ar} لعب قبل ${s.congestion.away.days_rest} أيام فقط.`);

    $("matchModalBody").innerHTML = `
      <div class="modal-hero">
        <div class="modal-league">${esc(m.league?.name_ar || "")} · ${esc(st.text)} · ${esc(TZ_TAG)}${s.model_engine === "ml_ensemble_v6" ? ` · ML v6${s.mle_active ? "+MLE" : ""}` : s.model_engine === "dixon_coles_v5" ? " · Dixon-Coles v5" : s.model_engine === "dixon_coles_v4" ? " · Dixon-Coles v4" : ""}${inj?.venue ? ` · ${esc(inj.venue)}` : ""}</div>
        <div class="modal-teams">
          <div class="mc-team">${crest(m.home)}<span class="mc-team-name">${esc(m.home.name_ar)}</span>${hRankBadge}${m.home.name !== m.home.name_ar ? `<span class="mc-team-en">${esc(m.home.name)}</span>` : ""}</div>
          <div class="mc-center">${hasScore ? `<span class="mc-score">${m.score.home} - ${m.score.away}</span>` : `<span class="mc-vs">VS</span>`}<small class="track-desc">xG ${Number(s.xg_home || 0).toFixed(2)} - ${Number(s.xg_away || 0).toFixed(2)}</small>${elo ? `<small class="track-desc">Elo ${elo.home} - ${elo.away}</small>` : ""}${sot ? `<small class="track-desc">تسديدات/مرمى ${sot.home} - ${sot.away}</small>` : ""}</div>
          <div class="mc-team">${crest(m.away)}<span class="mc-team-name">${esc(m.away.name_ar)}</span>${aRankBadge}${m.away.name !== m.away.name_ar ? `<span class="mc-team-en">${esc(m.away.name)}</span>` : ""}</div>
        </div>
        ${Array.isArray(s.top_scores) && s.top_scores.length ? `<div class="top-scores-strip"><span class="ts-label">أكثر النتائج ترجيحاً:</span>${s.top_scores.map((x) => `<span class="ts-chip"><strong>${esc(x.score)}</strong> ${Number(x.pct).toFixed(1)}%</span>`).join("")}</div>` : ""}
        ${m.ai_summary_ar ? `<div class="modal-ai">${esc(m.ai_summary_ar)}</div>` : ""}
      </div>

      ${alerts.length ? `<div class="modal-sec">${alerts.map((t) => `<div class="h2h-alert" style="background:var(--rose-soft);color:var(--rose);border-color:var(--rose-line)">${esc(t)}</div>`).join("")}</div>` : ""}

      ${(inj?.available || inj?.referee) ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>الغيابات والحكم</h3>${inj.referee ? `<span class="chip-muted">الحكم: ${esc(inj.referee)}</span>` : ""}</div>
          ${inj.available ? `<div class="lineups-grid">
            <div class="lineup-card"><div class="lineup-head"><strong>${esc(m.home.name_ar)}</strong><span class="rank-pill">${(inj.home || []).length} غياب</span></div><div class="lineup-players">${(inj.home || []).length ? inj.home.map((n) => `<span>${esc(n)}</span>`).join("") : `<small class="track-desc">لا توجد غيابات مسجلة</small>`}</div></div>
            <div class="lineup-card"><div class="lineup-head"><strong>${esc(m.away.name_ar)}</strong><span class="rank-pill">${(inj.away || []).length} غياب</span></div><div class="lineup-players">${(inj.away || []).length ? inj.away.map((n) => `<span>${esc(n)}</span>`).join("") : `<small class="track-desc">لا توجد غيابات مسجلة</small>`}</div></div>
          </div>` : ""}
        </div>` : ""}

      ${lu ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>التشكيلة الأساسية المؤكدة</h3><span class="chip-muted">${lu.home_starters} vs ${lu.away_starters} أساسي</span></div>
          <div class="lineups-grid">
            <div class="lineup-card">
              <div class="lineup-head"><strong>${esc(m.home.name_ar)}</strong>${lu.home_formation ? `<span class="rank-pill">${esc(lu.home_formation)}</span>` : ""}</div>
              ${(lu.home_key_players || []).length ? `<div class="lineup-players">${lu.home_key_players.map((n) => `<span>${esc(n)}</span>`).join("")}</div>` : `<small class="track-desc">التشكيلة الأساسية منشورة</small>`}
            </div>
            <div class="lineup-card">
              <div class="lineup-head"><strong>${esc(m.away.name_ar)}</strong>${lu.away_formation ? `<span class="rank-pill">${esc(lu.away_formation)}</span>` : ""}</div>
              ${(lu.away_key_players || []).length ? `<div class="lineup-players">${lu.away_key_players.map((n) => `<span>${esc(n)}</span>`).join("")}</div>` : `<small class="track-desc">التشكيلة الأساسية منشورة</small>`}
            </div>
          </div>
        </div>` : ""}

      ${mc ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>مقارنة النموذج مع إجماع السوق</h3><span class="chip-muted">${esc(mc.provider || "Market")} · بعد إزالة الهامش</span></div>
          <div class="market-compare-grid">
            ${mc.home_pct != null ? `<div class="market-compare-box"><small>فوز ${esc(m.home.name_ar)}</small><strong>${mc.home_pct}%</strong>${mc.move_home_pct ? `<em class="mv-tag ${mc.move_home_pct > 0 ? "up" : "dn"}">${mc.move_home_pct > 0 ? "+" : ""}${mc.move_home_pct}%</em>` : ""}</div>` : ""}
            ${mc.draw_pct != null ? `<div class="market-compare-box"><small>تعادل</small><strong>${mc.draw_pct}%</strong>${mc.move_draw_pct ? `<em class="mv-tag ${mc.move_draw_pct > 0 ? "up" : "dn"}">${mc.move_draw_pct > 0 ? "+" : ""}${mc.move_draw_pct}%</em>` : ""}</div>` : ""}
            ${mc.away_pct != null ? `<div class="market-compare-box"><small>فوز ${esc(m.away.name_ar)}</small><strong>${mc.away_pct}%</strong>${mc.move_away_pct ? `<em class="mv-tag ${mc.move_away_pct > 0 ? "up" : "dn"}">${mc.move_away_pct > 0 ? "+" : ""}${mc.move_away_pct}%</em>` : ""}</div>` : ""}
            ${mc.over_under_line != null && mc.over_pct != null ? `<div class="market-compare-box"><small>أكثر من ${mc.over_under_line}</small><strong>${mc.over_pct}%</strong>${mc.move_over_pct ? `<em class="mv-tag ${mc.move_over_pct > 0 ? "up" : "dn"}">${mc.move_over_pct > 0 ? "+" : ""}${mc.move_over_pct}%</em>` : ""}</div>` : ""}
          </div>
          ${mc.movement_signal_ar ? `<div class="h2h-alert" style="margin-top:8px;background:var(--sky-soft);color:var(--sky);border-color:var(--sky-line)">حركة السوق: ${esc(mc.movement_signal_ar)}</div>` : ""}
        </div>` : ""}

      ${(sb || sosH || sosA) ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>معدل الموسم وصعوبة الجدول</h3><span class="chip-muted">من جدول الدوري الكامل</span></div>
          <div class="lineups-grid">
            <div class="lineup-card">
              <div class="lineup-head"><strong>${esc(m.home.name_ar)}</strong>${sosH ? `<span class="rank-pill">${esc(sosH.label_ar)}</span>` : ""}</div>
              <div class="track-desc">${sb?.home ? `الموسم (${sb.home.gp} مباراة): له <b>${sb.home.gf_pg}</b> · عليه <b>${sb.home.ga_pg}</b> · PPG <b>${sb.home.ppg}</b>` : "معدل الموسم قيد التجميع"}</div>
              ${sosH ? `<div class="track-desc">معدل قوة آخر ${sosH.sample} خصوم: <b>${sosH.avg_opp_ppg}</b> PPG</div>` : ""}
            </div>
            <div class="lineup-card">
              <div class="lineup-head"><strong>${esc(m.away.name_ar)}</strong>${sosA ? `<span class="rank-pill">${esc(sosA.label_ar)}</span>` : ""}</div>
              <div class="track-desc">${sb?.away ? `الموسم (${sb.away.gp} مباراة): له <b>${sb.away.gf_pg}</b> · عليه <b>${sb.away.ga_pg}</b> · PPG <b>${sb.away.ppg}</b>` : "معدل الموسم قيد التجميع"}</div>
              ${sosA ? `<div class="track-desc">معدل قوة آخر ${sosA.sample} خصوم: <b>${sosA.avg_opp_ppg}</b> PPG</div>` : ""}
            </div>
          </div>
        </div>` : ""}

      ${adv ? (() => {
        const h = adv.home || {}, a = adv.away || {};
        const row = (lbl, hv, av, suf = "", maxRef = null) => {
          if (hv == null && av == null) return "";
          const hn = hv ?? 0, an = av ?? 0, mxA = maxRef || Math.max(1, hn + an);
          return `<div><div class="gbar-labels"><span>${hv != null ? hv + suf : "—"}</span><span>${lbl}</span><span>${av != null ? av + suf : "—"}</span></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-em" style="width:${Math.min(100, (hn / mxA) * 100)}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${Math.min(100, (an / mxA) * 100)}%"></div></div></div></div>`;
        };
        return `<div class="modal-sec">
          <div class="modal-sec-head"><h3>مؤشرات الأداء والسيطرة</h3><span class="chip-muted">متوسط آخر ${adv.sample_size || 6} مباريات</span></div>
          <div class="goals-card">
            ${row("xG تقديري (التسديدات)", h.proxy_xg, a.proxy_xg)}
            ${row("الاستحواذ", h.possession_pct, a.possession_pct, "%", 100)}
            ${row("دقة التمرير", h.pass_pct, a.pass_pct, "%", 100)}
            ${row("إجمالي التسديدات", h.total_shots, a.total_shots)}
            ${row("الأخطاء المرتكبة", h.fouls, a.fouls)}
            ${row("هدف في الشوط الأول", h.first_half_goal_rate, a.first_half_goal_rate, "%", 100)}
            ${row("التسجيل أولاً", h.scored_first_rate, a.scored_first_rate, "%", 100)}
          </div>
        </div>`;
      })() : ""}

      ${m.actual_stats ? (() => {
        const a = m.actual_stats;
        const bar = (lbl, hv, av, cls) => {
          if (hv == null && av == null) return "";
          const h = hv ?? 0, w = av ?? 0, tot = Math.max(1, h + w);
          return `<div><div class="gbar-labels"><span>${h}</span><span>${lbl}</span><span>${w}</span></div><div class="dual-bar"><div class="b-track rtl-end"><div class="${cls}" style="width:${(h / tot) * 100}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${(w / tot) * 100}%"></div></div></div></div>`;
        };
        return `<div class="modal-sec">
          <div class="modal-sec-head"><h3>إحصاءات المباراة الفعلية</h3><span class="chip-muted">${a.is_final ? "نهائي" : "مباشر"}</span></div>
          <div class="goals-card">
            ${bar("الركنيات", a.corners_home, a.corners_away, "b-fill-em")}
            ${bar("التسديدات على المرمى", a.shots_on_target_home, a.shots_on_target_away, "b-fill-em")}
            ${a.possession_home != null ? bar("الاستحواذ %", a.possession_home, a.possession_away, "b-fill-em") : ""}
          </div>
        </div>`;
      })() : ""}

      ${(c.available || specials.some((x) => x.category !== "cards")) ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>الركنيات وهدف الشوط الأول</h3><span class="chip-muted">متوسط آخر 6 مباريات</span></div>
          ${c.available ? `<div class="disc-box" style="margin-bottom:9px"><div class="disc-top"><span>الركنيات المتوقعة</span><strong class="c-sky">${c.expected_total}</strong></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-em" style="width:${Math.min(100, c.home.avg_for * 10)}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${Math.min(100, c.away.avg_for * 10)}%"></div></div></div><div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${c.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${c.away.avg_for}</b></span></div></div>` : ""}
          ${specials.filter((x) => x.category !== "cards").length ? `<div class="prob-stack">${specials.filter((x) => x.category !== "cards").map((p) => { const t = tier(p.probability); const inDr = isLegInCouponDraft(m.id, p.market_key); return `<div class="prob-item"><div class="prob-top"><div class="prob-name"><span>${esc(p.label_ar)}</span><span class="conf-tag conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div><div class="prob-end"><button class="track-pick-btn ${inDr ? "added" : ""}" data-draft-match="${esc(m.id)}" data-draft-key="${esc(p.market_key)}" type="button" title="إضافة لمسودة كوبونك الخاص">${inDr ? "✓ بالكوبون" : "+ كوبون"}</button><button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓" : "+ أضف"}</button><span class="prob-chip prob-${t}">${p.probability}%</span><button class="star-btn ${isFavPick(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${ICO.star}</button></div></div><div class="meter-track"><div class="meter-fill ${t}" style="width:${p.probability}%"></div></div><p class="prob-why">${esc(p.reason_ar)}</p></div>`; }).join("")}</div>` : ""}
        </div>` : ""}

      <div class="modal-sec">
        <div class="modal-sec-head">
          <h3>الأداء في آخر 5 مباريات</h3>
          <div class="segmented-control compact">
            <button class="seg-btn ${state.formMode === "overall" ? "active" : ""}" data-form-mode="overall" type="button">عام</button>
            <button class="seg-btn ${state.formMode === "split" ? "active" : ""}" data-form-mode="split" type="button">أرض / خارج</button>
          </div>
        </div>
        <div class="form-grid">${formBox(m.home.name_ar, hF, state.formMode === "split" ? "على أرضه" : "آخر 5")}${formBox(m.away.name_ar, aF, state.formMode === "split" ? "خارج أرضه" : "آخر 5")}</div>
      </div>

      <div class="modal-sec">
        <div class="modal-sec-head"><h3>مقارنة الأهداف (مسجلة vs مستقبلة)</h3></div>
        <div class="goals-card">
          <div><div class="gbar-labels"><span class="c-emerald">${esc(m.home.name_ar)}: ${hGf.toFixed(1)}</span><span>التسجيل</span><span class="c-sky">${esc(m.away.name_ar)}: ${aGf.toFixed(1)}</span></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-em" style="width:${(hGf / mx) * 100}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${(aGf / mx) * 100}%"></div></div></div></div>
          <div><div class="gbar-labels"><span class="c-emerald">${esc(m.home.name_ar)}: ${hGa.toFixed(1)}</span><span>الاستقبال</span><span class="c-sky">${esc(m.away.name_ar)}: ${aGa.toFixed(1)}</span></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-em" style="width:${(hGa / mx) * 100}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${(aGa / mx) * 100}%"></div></div></div></div>
        </div>
      </div>

      <div class="modal-sec">
        <div class="modal-sec-head"><h3>المواجهات المباشرة (H2H)</h3></div>
        ${h2h.age_warning ? `<div class="h2h-alert">${esc(h2h.age_note_ar || "بعض المواجهات قديمة.")}</div>` : ""}
        <div class="h2h-kpi">
          <div><strong>${h2h.home_wins ?? 0} - ${h2h.draws ?? 0} - ${h2h.away_wins ?? 0}</strong><span>فوز / تعادل / خسارة</span></div>
          <div><strong>${Number(h2h.avg_goals || 0).toFixed(1)}</strong><span>متوسط الأهداف</span></div>
          <div><strong>${h2h.btts_rate ?? 0}%</strong><span>كلاهما يسجل</span></div>
        </div>
        ${(h2h.matches || []).length ? h2h.matches.map((h) => `<div class="h2h-row"><span class="track-desc">${esc(h.date)}</span><span style="text-align:end;font-weight:700">${esc(h.home_name)}</span><span class="h2h-score">${h.home_goals}-${h.away_goals}</span><span style="font-weight:700">${esc(h.away_name)}</span></div>`).join("") : `<div class="track-desc">لا توجد مواجهات مسجلة.</div>`}
      </div>

      <div class="modal-sec">
        <div class="modal-sec-head"><h3>احتمالات النتيجة والأهداف المرتّبة</h3><span class="chip-muted">${m.ai_validated ? "مُراجَع بـ Gemini" : "محلي"}</span></div>
        <div class="prob-stack">
          ${(m.probabilities || []).map((p) => { const t = tier(p.probability); const inDr = isLegInCouponDraft(m.id, p.market_key); const edge = p.value_edge != null && p.value_edge >= 4 ? `<span class="value-pill" title="فارق إيجابي مقارنة بسعر السوق (${p.market_implied_pct}%)">قيمة +${p.value_edge}%</span>` : ""; return `<div class="prob-item"><div class="prob-top"><div class="prob-name"><span>${esc(p.label_ar)}</span><span class="conf-tag conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span>${edge}</div><div class="prob-end"><button class="track-pick-btn ${inDr ? "added" : ""}" data-draft-match="${esc(m.id)}" data-draft-key="${esc(p.market_key)}" type="button" title="إضافة لمسودة كوبونك الخاص">${inDr ? "✓ بالكوبون" : "+ كوبون"}</button><button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓ في سجلّي" : "+ أضف لتوقعاتي"}</button><span class="prob-chip prob-${t}">${p.probability}%</span><button class="star-btn ${isFavPick(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${ICO.star}</button></div></div><div class="meter-track"><div class="meter-fill ${t}" style="width:${p.probability}%"></div></div><p class="prob-why">${esc(p.reason_ar)}</p></div>`; }).join("")}
        </div>
      </div>`;
    $("matchModalBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    $("matchModalBackdrop").hidden = true;
    state.selectedId = null;
    document.body.style.overflow = "";
  }

  function injectSportsEventsSchema(matches) {
    try {
      const old = document.getElementById("dynamicEventsLd");
      if (old) old.remove();
      const events = (matches || []).slice(0, 12).map((m) => ({
        "@type": "SportsEvent",
        name: `${m.home?.name_ar || ""} ضد ${m.away?.name_ar || ""}`,
        sport: "Soccer",
        startDate: m.kickoff || undefined,
        eventStatus: m.status === "finished"
          ? "https://schema.org/EventCompleted"
          : m.status === "postponed"
            ? "https://schema.org/EventPostponed"
            : "https://schema.org/EventScheduled",
        homeTeam: { "@type": "SportsTeam", name: m.home?.name_ar || m.home?.name || "" },
        awayTeam: { "@type": "SportsTeam", name: m.away?.name_ar || m.away?.name || "" },
      }));
      if (!events.length) return;
      const sc = document.createElement("script");
      sc.type = "application/ld+json";
      sc.id = "dynamicEventsLd";
      sc.textContent = JSON.stringify({ "@context": "https://schema.org", "@graph": events });
      document.head.appendChild(sc);
    } catch { /* ignore schema errors */ }
  }

  async function loadStandings() {
    if (state.standingsData) return state.standingsData;
    for (const url of STANDINGS_URLS) {
      try {
        const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) continue;
        const j = await res.json();
        if (j && Array.isArray(j.leagues) && j.leagues.length) {
          state.standingsData = j;
          return j;
        }
      } catch { /* try next URL */ }
    }
    return null;
  }

  async function renderStandings() {
    const data = await loadStandings();
    const leagues = data?.leagues || [];
    $("sideCountStandings").textContent = String(leagues.length || 0);
    if (!leagues.length) {
      $("standingsEmpty").hidden = false;
      $("standingsTableBody").innerHTML = "";
      $("standingsUpdatedText").textContent = "غير متاح";
      return;
    }
    $("standingsEmpty").hidden = true;
    if (!leagues.some((l) => l.id === state.standingsLeague)) {
      state.standingsLeague = leagues[0].id;
    }
    $("standingsUpdatedText").textContent = `آخر تحديث: ${fmtUpd(data.meta?.last_updated)}`;
    $("standingsLeaguePills").innerHTML = leagues.map((l) =>
      `<button class="pill ${l.id === state.standingsLeague ? "active" : ""}" data-st-league="${esc(l.id)}" type="button">${esc(l.name_ar)}</button>`
    ).join("");

    const activeLg = leagues.find((l) => l.id === state.standingsLeague) || leagues[0];
    const lgGroups = Array.isArray(activeLg.groups) && activeLg.groups.length >= 2 ? activeLg.groups : null;
    const grpWrapId = "standingsGroupTabs";
    let grpWrap = document.getElementById(grpWrapId);
    if (lgGroups) {
      if (!grpWrap) {
        grpWrap = document.createElement("div");
        grpWrap.id = grpWrapId;
        grpWrap.className = "st-group-tabs";
        $("standingsTableTitle").parentElement.insertAdjacentElement("afterend", grpWrap);
        grpWrap.addEventListener("click", (e) => {
          const b = e.target.closest("[data-st-group]");
          if (!b) return;
          state.standingsGroup = b.dataset.stGroup;
          renderStandings();
        });
      }
      grpWrap.hidden = false;
      if (!lgGroups.some((g) => String(g.num) === String(state.standingsGroup))) {
        state.standingsGroup = String(lgGroups[0].num);
      }
      grpWrap.innerHTML = lgGroups.map((g) =>
        `<button class="pill ${String(g.num) === String(state.standingsGroup) ? "active" : ""}" data-st-group="${g.num}" type="button">${esc(g.name_ar)} <span class="pill-n">${(g.teams || []).length}</span></button>`
      ).join("");
    } else if (grpWrap) {
      grpWrap.hidden = true;
    }

    const activeGroup = lgGroups ? (lgGroups.find((g) => String(g.num) === String(state.standingsGroup)) || lgGroups[0]) : null;
    const displayTeams = activeGroup ? (activeGroup.teams || []) : (activeLg.teams || []);
    $("standingsTableTitle").textContent = activeGroup
      ? `${activeLg.name_ar} — ${activeGroup.name_ar}`
      : `${activeLg.name_ar} · متوسط الأهداف ${Number(activeLg.avg_gf || 0).toFixed(2)}/فريق`;
    const q = (state.standingsSearch || "").trim().toLowerCase();
    const rows = displayTeams.filter((t) =>
      !q || (t.name_ar || "").toLowerCase().includes(q) || (t.name || "").toLowerCase().includes(q)
    );
    const totalTeams = displayTeams.length;
    $("standingsTableBody").innerHTML = rows.map((t) => {
      const rank = Number(t.rank || 0);
      const zoneCls = rank >= 1 && rank <= 4 ? "zone-top" : (totalTeams >= 12 && rank > totalTeams - 3 ? "zone-rel" : "");
      const gd = Number(t.gd || 0);
      const gdCls = gd > 0 ? "c-emerald" : gd < 0 ? "c-rose" : "";
      const chg = Number(t.rank_change || 0);
      const chgHtml = chg > 0 ? `<small class="st-chg up">▲${chg}</small>` : chg < 0 ? `<small class="st-chg dn">▼${Math.abs(chg)}</small>` : "";
      return `
        <tr class="${zoneCls}">
          <td class="st-sticky-rank"><span class="st-rank-badge ${zoneCls}">${rank}</span>${chgHtml}</td>
          <td class="st-sticky-team">
            <div class="st-team-cell">
              ${miniCrest({ name: t.name, name_ar: t.name_ar, logo: t.logo })}
              <div><strong>${esc(t.name_ar || t.name)}</strong>${t.name && t.name_ar && t.name !== t.name_ar ? `<small>${esc(t.name)}</small>` : ""}</div>
            </div>
          </td>
          <td>${t.gp}</td>
          <td>${t.wins}</td>
          <td>${t.draws}</td>
          <td>${t.losses}</td>
          <td>${t.gf}</td>
          <td>${t.ga}</td>
          <td class="${gdCls}">${gd > 0 ? "+" : ""}${gd}</td>
          <td class="st-ppg">${Number(t.ppg || 0).toFixed(2)}</td>
          <td><strong class="st-pts">${t.points}</strong></td>
        </tr>`;
    }).join("");
  }

  function switchView(v, updateHash = true) {
    state.view = v;
    const map = { matches: "viewMatches", "top-picks": "viewTopPicks", coupons: "viewCoupons", "my-picks": "viewMyPicks", stats: "viewStats", standings: "viewStandings", track: "viewTrack", favorites: "viewFavorites" };
    Object.entries(map).forEach(([k, id]) => { $(id).hidden = k !== v; });
    if (v === "standings") renderStandings();
    $("heroBento").hidden = v !== "matches";
    const info = PAGES[v] || PAGES.matches;
    $("activePageTitle").textContent = info.title;
    $("activePageSubtitle").textContent = info.sub;
    document.title = v === "matches"
      ? "رادار الكرة | احتمالات مباريات اليوم والركنيات والكوبونات"
      : `${info.title} | رادار الكرة`;
    if (updateHash) {
      const targetHash = `#${v}`;
      if (window.location.hash !== targetHash) {
        try { history.replaceState(null, "", targetHash); } catch { /* ignore */ }
      }
    }
    document.querySelectorAll(".nav-link[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
    if (!isDesktop()) closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function onSearchInput(val) {
    state.search = val;
    if ($("globalSearchInput").value !== val) $("globalSearchInput").value = val;
    if ($("mobileSearchInput").value !== val) $("mobileSearchInput").value = val;
    if (val.trim() && state.view !== "matches") switchView("matches");
    renderMatches();
  }

  function bindEvents() {
    $("menuToggleBtn").addEventListener("click", toggleSidebar);
    $("closeSidebarMobileBtn").addEventListener("click", closeMobileSidebar);
    $("sidebarBackdrop").addEventListener("click", closeMobileSidebar);
    $("brandHomeLink").addEventListener("click", (e) => { e.preventDefault(); switchView("matches"); });

    const flipTheme = () => applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    $("themeToggleBtn").addEventListener("click", flipTheme);
    $("sideThemeBtn").addEventListener("click", flipTheme);
    $("topbarFavBtn").addEventListener("click", () => switchView("favorites"));
    $("couponsTrackPill").addEventListener("click", () => switchView("track"));

    $("globalSearchInput").addEventListener("input", (e) => onSearchInput(e.target.value));
    $("mobileSearchInput").addEventListener("input", (e) => onSearchInput(e.target.value));
    $("mobileSearchToggleBtn").addEventListener("click", () => {
      const bar = $("mobileSearchBar");
      bar.hidden = !bar.hidden;
      if (!bar.hidden) $("mobileSearchInput").focus();
    });
    $("mobileSearchCloseBtn").addEventListener("click", () => {
      $("mobileSearchBar").hidden = true;
      onSearchInput("");
    });

    document.querySelectorAll(".nav-link[data-view]").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));

    $("spotlightCard").addEventListener("click", () => {
      const id = $("spotlightCard").dataset.openMatch;
      if (id) { state.formMode = "overall"; renderModal(id); }
    });

    $("statusFilterGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-status]"); if (!b) return;
      state.status = b.dataset.status;
      document.querySelectorAll("#statusFilterGroup .seg-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderMatches();
    });

    $("leagueFilterGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-league]"); if (!b) return;
      state.league = b.dataset.league;
      document.querySelectorAll("#leagueFilterGroup .pill").forEach((x) => x.classList.toggle("active", x === b));
      renderMatches();
    });

    $("resetFiltersBtn").addEventListener("click", () => {
      state.status = "all"; state.league = "all"; onSearchInput("");
      document.querySelectorAll("#statusFilterGroup .seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.status === "all"));
      renderLeagueFilters(); renderMatches();
    });

    $("thresholdSlider").addEventListener("input", (e) => { state.threshold = +e.target.value; renderTopPicks(); });
    $("marketFilterGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-market]"); if (!b) return;
      state.market = b.dataset.market;
      document.querySelectorAll("#marketFilterGroup .pill").forEach((x) => x.classList.toggle("active", x === b));
      renderTopPicks();
    });
    document.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
      state.sortBy = b.dataset.sort;
      document.querySelectorAll("[data-sort]").forEach((x) => x.classList.toggle("active", x === b));
      renderTopPicks();
    }));

    $("statsSortGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-stats-sort]"); if (!b) return;
      state.statsSort = b.dataset.statsSort;
      document.querySelectorAll("#statsSortGroup .seg-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderStats();
    });

    $("standingsLeaguePills").addEventListener("click", (e) => {
      const b = e.target.closest("[data-st-league]"); if (!b) return;
      state.standingsLeague = b.dataset.stLeague;
      renderStandings();
    });
    $("standingsSearchInput").addEventListener("input", (e) => {
      state.standingsSearch = e.target.value;
      renderStandings();
    });

    document.querySelectorAll("[data-fav-tab]").forEach((b) => b.addEventListener("click", () => {
      state.favTab = b.dataset.favTab;
      document.querySelectorAll("[data-fav-tab]").forEach((x) => x.classList.toggle("active", x === b));
      renderFavorites();
    }));
    $("clearFavsBtn").addEventListener("click", () => {
      if (state.favTab === "matches") { state.favMatches = []; writeJson(STORE.favMatches, []); }
      else if (state.favTab === "picks") { state.favPicks = []; writeJson(STORE.favPicks, []); }
      else { state.favCoupons = []; writeJson(STORE.favCoupons, []); }
      updateFavCount(); renderFavorites(); renderMatches(); renderTopPicks(); renderCoupons(); toast("تم مسح القائمة");
    });

    $("couponsGrid").addEventListener("click", (e) => {
      const tr = e.target.closest("[data-track-match]"); if (tr) { e.stopPropagation(); toggleMyPick(tr.dataset.trackMatch, tr.dataset.trackKey); return; }
      const cp = e.target.closest("[data-copy-coupon]"); if (cp) { copyCouponText(cp.dataset.copyCoupon); return; }
      const fv = e.target.closest("[data-fav-coupon]"); if (fv) { toggleFavCoupon(fv.dataset.favCoupon); return; }
      const o = e.target.closest("[data-open-match]"); if (o) { state.formMode = "overall"; renderModal(o.dataset.openMatch); }
    });

    // Custom Coupon Builder & Saved Custom Coupons
    $("toggleCustomBuilderBtn").addEventListener("click", () => {
      const b = $("customCouponBuilder");
      b.hidden = !b.hidden;
      if (!b.hidden) { renderCustomCouponBuilder(); b.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
    });
    $("closeCustomBuilderBtn").addEventListener("click", () => { $("customCouponBuilder").hidden = true; });
    $("cbMatchSelect").addEventListener("change", (e) => populateBuilderMarkets(e.target.value));
    $("cbAddLegBtn").addEventListener("click", () => {
      const mid = $("cbMatchSelect").value;
      const mk = $("cbMarketSelect").value;
      if (!mid || !mk) { toast("اختر مباراة وسوقاً أولاً"); return; }
      toggleDraftLeg(mid, mk);
    });
    $("cbDraftList").addEventListener("click", (e) => {
      const rem = e.target.closest("[data-cb-remove]"); if (!rem) return;
      state.couponDraft = state.couponDraft.filter((x) => x.match_id !== rem.dataset.cbRemove);
      writeJson(STORE.couponDraft, state.couponDraft);
      renderCustomCouponBuilder();
    });
    $("cbClearDraftBtn").addEventListener("click", () => {
      state.couponDraft = [];
      writeJson(STORE.couponDraft, state.couponDraft);
      renderCustomCouponBuilder();
      toast("تم مسح مسودة الكوبون");
    });
    $("cbSaveBtn").addEventListener("click", () => {
      if (!state.couponDraft.length) return;
      const picks = state.couponDraft.map((p) => ({ ...p }));
      const math = computeCouponMath(picks);
      const customName = $("cbTitleInput").value.trim() || `كوبوني الخاص #${state.customCoupons.length + 1}`;
      state.customCoupons.unshift({
        id: `cc-${Date.now()}`,
        title_ar: customName,
        created_at: new Date().toISOString(),
        match_count: picks.length,
        average_probability: math.avg,
        combined_probability: math.combined,
        status: computeCouponStatus(picks),
        picks,
      });
      state.couponDraft = [];
      $("cbTitleInput").value = "";
      writeJson(STORE.customCoupons, state.customCoupons);
      writeJson(STORE.couponDraft, state.couponDraft);
      renderCoupons();
      $("customCouponBuilder").hidden = true;
      toast("تم حفظ كوبونك الخاص بنجاح");
    });
    $("customCouponsGrid").addEventListener("click", (e) => {
      const man = e.target.closest("[data-cc-set]");
      if (man) {
        const c = state.customCoupons.find((x) => x.id === man.dataset.ccSet);
        const leg = c?.picks?.[Number(man.dataset.ccLeg)];
        if (c && leg) {
          const val = man.dataset.ccVal === "true";
          leg.hit = leg.hit === val ? null : val;
          leg.manual_override = leg.hit !== null;
          c.status = computeCouponStatus(c.picks);
          writeJson(STORE.customCoupons, state.customCoupons);
          renderCustomCoupons();
          toast("تم تحديث نتيجة التوقع");
        }
        return;
      }
      const cp = e.target.closest("[data-cc-copy]"); if (cp) { copyCustomCouponText(cp.dataset.ccCopy); return; }
      const del = e.target.closest("[data-cc-del]");
      if (del) {
        state.customCoupons = state.customCoupons.filter((x) => x.id !== del.dataset.ccDel);
        writeJson(STORE.customCoupons, state.customCoupons);
        renderCoupons();
        toast("تم حذف الكوبون الخاص");
        return;
      }
      const o = e.target.closest("[data-open-match]");
      if (o && (state.data?.matches || []).some((m) => m.id === o.dataset.openMatch)) {
        state.formMode = "overall"; renderModal(o.dataset.openMatch);
      }
    });

    // My Picks filter, manual toggle, note, delete & JSON backup
    $("myPicksFilterGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mp-filter]"); if (!b) return;
      state.myPicksFilter = b.dataset.mpFilter;
      document.querySelectorAll("#myPicksFilterGroup .seg-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderMyPicks();
    });
    $("myPicksList").addEventListener("click", (e) => {
      const setB = e.target.closest("[data-mp-set]");
      if (setB) {
        const it = state.myPicks.find((x) => x.id === setB.dataset.mpSet);
        if (it) { it.status = setB.dataset.mpVal; writeJson(STORE.myPicks, state.myPicks); renderMyPicks(); toast("تم تحديث حالة التوقع"); }
        return;
      }
      const noteB = e.target.closest("[data-mp-note]");
      if (noteB) {
        const it = state.myPicks.find((x) => x.id === noteB.dataset.mpNote);
        if (it) {
          const val = window.prompt("أضف ملاحظة شخصية لهذا التوقع:", it.note || "");
          if (val !== null) { it.note = val.trim(); writeJson(STORE.myPicks, state.myPicks); renderMyPicks(); toast("تم حفظ الملاحظة"); }
        }
        return;
      }
      const delB = e.target.closest("[data-mp-del]");
      if (delB) {
        state.myPicks = state.myPicks.filter((x) => x.id !== delB.dataset.mpDel);
        writeJson(STORE.myPicks, state.myPicks); renderMyPicks(); renderTopPicks(); renderCoupons(); toast("تم حذف التوقع");
      }
    });
    $("exportMyPicksBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ app: "kora-radar", version: 1, exported_at: new Date().toISOString(), picks: state.myPicks }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `kora-radar-my-picks-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
      toast("تم تصدير النسخة الاحتياطية");
    });
    $("importMyPicksBtn").addEventListener("click", () => $("importMyPicksInput").click());
    $("importMyPicksInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || "{}"));
          const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.picks) ? parsed.picks : null);
          if (!arr) throw new Error("Invalid format");
          const byId = new Map(state.myPicks.map((x) => [x.id, x]));
          arr.forEach((p) => { if (p && p.id && p.match_id && p.market_key) byId.set(p.id, p); });
          state.myPicks = [...byId.values()].sort((a, b) => (b.added_at || "").localeCompare(a.added_at || ""));
          writeJson(STORE.myPicks, state.myPicks);
          renderMyPicks(); renderTopPicks(); renderCoupons();
          toast(`تم استيراد ${arr.length} توقع بنجاح`);
        } catch { toast("ملف JSON غير صالح"); }
        e.target.value = "";
      };
      reader.readAsText(file);
    });

    $("matchesGrid").addEventListener("click", (e) => {
      const f = e.target.closest("[data-fav-match]");
      if (f) { e.stopPropagation(); toggleFavMatch(f.dataset.favMatch); return; }
      const c = e.target.closest("[data-match-id]");
      if (c) { state.formMode = "overall"; renderModal(c.dataset.matchId); }
    });
    $("topPicksGrid").addEventListener("click", (e) => {
      const tr = e.target.closest("[data-track-match]");
      if (tr) { toggleMyPick(tr.dataset.trackMatch, tr.dataset.trackKey); return; }
      const f = e.target.closest("[data-fav-pick-match]");
      if (f) { toggleFavPick(f.dataset.favPickMatch, f.dataset.favPickKey); return; }
      const o = e.target.closest("[data-open-match]");
      if (o) { state.formMode = "overall"; renderModal(o.dataset.openMatch); }
    });
    $("statsCardsGrid").addEventListener("click", (e) => {
      const o = e.target.closest("[data-open-match]");
      if (o) { state.formMode = "overall"; renderModal(o.dataset.openMatch); }
    });
    $("favoritesPageBody").addEventListener("click", (e) => {
      const rmM = e.target.closest("[data-rm-fav-match]"); if (rmM) { toggleFavMatch(rmM.dataset.rmFavMatch); return; }
      const rmP = e.target.closest("[data-rm-fav-pick]"); if (rmP) { const [mid, mk] = rmP.dataset.rmFavPick.split("::"); toggleFavPick(mid, mk); return; }
      const rmC = e.target.closest("[data-rm-fav-coupon]"); if (rmC) { state.favCoupons = state.favCoupons.filter((x) => x.key !== rmC.dataset.rmFavCoupon); writeJson(STORE.favCoupons, state.favCoupons); updateFavCount(); renderFavorites(); renderCoupons(); toast("أُزيل الكوبون من المفضلة"); return; }
      const gc = e.target.closest("[data-goto-coupons]"); if (gc) { switchView("coupons"); return; }
      const o = e.target.closest("[data-open-match]"); if (o) { state.formMode = "overall"; renderModal(o.dataset.openMatch); }
    });

    $("closeModalBtn").addEventListener("click", closeModal);
    $("matchModalBackdrop").addEventListener("click", (e) => { if (e.target === $("matchModalBackdrop")) closeModal(); });

    // Manual Refresh & Schedule Control Modal
    $("refreshBtn").addEventListener("click", openRefreshModal);
    $("lastUpdatedBadge").addEventListener("click", openRefreshModal);
    $("closeRefreshModalBtn").addEventListener("click", closeRefreshModal);
    $("refreshModalBackdrop").addEventListener("click", (e) => { if (e.target === $("refreshModalBackdrop")) closeRefreshModal(); });
    $("doManualRefreshBtn").addEventListener("click", () => performRefresh({ manual: true }));
    $("setScheduledRefreshBtn").addEventListener("click", () => {
      const val = ($("scheduledRefreshTime").value || "").trim();
      if (!val || !/^\d{2}:\d{2}$/.test(val)) { toast("اختر ساعة تحديث صحيحة"); return; }
      const [hh, mm] = val.split(":").map(Number);
      const target = new Date();
      target.setHours(hh, mm, 0, 0);
      if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
      state.scheduledRefresh = { time: val, target_ts: target.getTime(), fired: false };
      writeJson(STORE.scheduledRefresh, state.scheduledRefresh);
      renderRefreshModalState();
      toast(`تم جدولة التحديث عند الساعة ${val}`);
    });
    $("clearScheduledRefreshBtn").addEventListener("click", () => {
      state.scheduledRefresh = null;
      writeJson(STORE.scheduledRefresh, null);
      renderRefreshModalState();
      toast("تم إلغاء التحديث المجدول");
    });
    $("pollIntervalGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-poll-min]"); if (!b) return;
      state.pollMinutes = Number(b.dataset.pollMin);
      writeJson(STORE.pollMinutes, state.pollMinutes);
      restartPollTimer();
      renderRefreshModalState();
      toast(state.pollMinutes > 0 ? `تم ضبط التحديث التلقائي كل ${state.pollMinutes} دقائق` : "تم إيقاف التحديث التلقائي");
    });

    // Direct GitHub Actions workflow_dispatch trigger (owner PAT stored strictly in browser localStorage)
    $("saveGhTokenBtn").addEventListener("click", () => {
      const tok = ($("ghTokenInput").value || "").trim();
      if (!tok || tok.length < 15) { toast("أدخل GitHub Token صحيحاً"); return; }
      try { localStorage.setItem(STORE.ghToken, tok); } catch { /* ignore */ }
      $("ghTokenInput").value = "";
      renderRefreshModalState();
      toast("تم حفظ المفتاح في متصفحك فقط");
    });
    $("clearGhTokenBtn").addEventListener("click", () => {
      try { localStorage.removeItem(STORE.ghToken); } catch { /* ignore */ }
      renderRefreshModalState();
      toast("تم مسح المفتاح من المتصفح");
    });
    $("triggerGhLightBtn").addEventListener("click", () => triggerGitHubUpdate("light"));
    $("triggerGhHeavyBtn").addEventListener("click", () => triggerGitHubUpdate("heavy"));
    $("matchModalBody").addEventListener("click", (e) => {
      const dr = e.target.closest("[data-draft-match]");
      if (dr) { toggleDraftLeg(dr.dataset.draftMatch, dr.dataset.draftKey); return; }
      const tr = e.target.closest("[data-track-match]");
      if (tr) { toggleMyPick(tr.dataset.trackMatch, tr.dataset.trackKey); return; }
      const fm = e.target.closest("[data-form-mode]");
      if (fm) { state.formMode = fm.dataset.formMode; if (state.selectedId) renderModal(state.selectedId); return; }
      const f = e.target.closest("[data-fav-pick-match]");
      if (f) toggleFavPick(f.dataset.favPickMatch, f.dataset.favPickKey);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT" && isDesktop()) {
        e.preventDefault(); $("globalSearchInput").focus();
      } else if (e.key === "Escape") {
        if (!$("refreshModalBackdrop").hidden) closeRefreshModal();
        else if (!$("matchModalBackdrop").hidden) closeModal();
        else if ($("sidebar").classList.contains("mobile-open")) closeMobileSidebar();
      }
    });
  }

  let pollTimerId = null;

  function renderRefreshModalState() {
    const upd = state.data?.meta?.last_updated;
    $("refreshModalMeta").textContent = upd
      ? `آخر تحديث من الخادم: ${fmtFull(upd)} · (${state.data?.matches?.length || 0} مباراة)`
      : "آخر تحديث من الخادم: —";

    document.querySelectorAll("#pollIntervalGroup .seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.pollMin) === Number(state.pollMinutes));
    });

    const sr = state.scheduledRefresh;
    const dot = $("refreshSchedDot");
    if (sr && sr.time && !sr.fired) {
      const diffMin = Math.max(0, Math.round((sr.target_ts - Date.now()) / 60000));
      $("scheduledRefreshTime").value = sr.time;
      $("clearScheduledRefreshBtn").hidden = false;
      $("scheduledRefreshStatus").textContent = diffMin > 0
        ? `مجدول تلقائياً عند الساعة ${sr.time} (بعد نحو ${diffMin} دقيقة).`
        : `جاري انتظار موعد التحديث (${sr.time})...`;
      dot.hidden = false;
    } else {
      $("clearScheduledRefreshBtn").hidden = true;
      $("scheduledRefreshStatus").textContent = "لا يوجد تحديث مجدول حالياً (التوقيت المحلي لجهازك).";
      dot.hidden = true;
    }

    let hasTok = false;
    try { hasTok = Boolean(localStorage.getItem(STORE.ghToken)); } catch { hasTok = false; }
    $("clearGhTokenBtn").hidden = !hasTok;
    $("triggerGhLightBtn").disabled = !hasTok;
    $("triggerGhHeavyBtn").disabled = !hasTok;
    if (hasTok && !ghPollingActive) {
      $("ghDispatchStatus").textContent = "المفتاح محفوظ في متصفحك — جاهز لتشغيل تحديث فوري على GitHub.";
    } else if (!hasTok) {
      $("ghDispatchStatus").textContent = "أدخل GitHub Token مرة واحدة لتفعيل التحديث المباشر من داخل الموقع، أو استخدم الرابط بالأسفل.";
    }
  }

  let ghPollingActive = false;

  async function triggerGitHubUpdate(mode) {
    let tok = "";
    try { tok = localStorage.getItem(STORE.ghToken) || ""; } catch { tok = ""; }
    if (!tok) { toast("احفظ GitHub Token أولاً"); return; }
    if (ghPollingActive) { toast("هناك تحديث قيد التشغيل بالفعل"); return; }

    ghPollingActive = true;
    $("triggerGhLightBtn").disabled = true;
    $("triggerGhHeavyBtn").disabled = true;
    const statusEl = $("ghDispatchStatus");
    const repo = "Mustaphox/koraradar";
    const hdrs = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${tok}`,
      "Content-Type": "application/json",
    };

    try {
      statusEl.textContent = `جاري إرسال طلب تحديث (${mode}) إلى GitHub Actions...`;
      const startTime = Date.now() - 5000;
      const disp = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/update.yml/dispatches`, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ ref: "main", inputs: { mode } }),
      });
      if (disp.status !== 204) {
        throw new Error(disp.status === 401 || disp.status === 403 ? "المفتاح غير صالح أو لا يملك صلاحية Actions: write" : `خطأ HTTP ${disp.status}`);
      }
      toast("بدأ التحديث على GitHub Actions...");
      statusEl.textContent = "تم بدء التشغيل على GitHub — بانتظار اكتمال سحب البيانات (نحو 30–60 ثانية)...";

      let done = false;
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 7000));
        const rRes = await fetch(`https://api.github.com/repos/${repo}/actions/runs?per_page=3`, { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${tok}` } });
        if (!rRes.ok) continue;
        const rJson = await rRes.json();
        const run = (rJson.workflow_runs || []).find((x) => x.name === "Update Football Probabilities Data" && new Date(x.created_at).getTime() >= startTime);
        if (!run) continue;
        if (run.status === "completed") {
          done = true;
          if (run.conclusion === "success") {
            statusEl.textContent = "اكتمل تحديث GitHub بنجاح! جارٍ سحب أحدث البيانات الآن...";
            await new Promise((r) => setTimeout(r, 3000));
            await performRefresh({ manual: true });
            statusEl.textContent = "تم تحديث GitHub وتحميل أحدث المستجدات في الموقع بنجاح.";
            toast("تم التحديث المباشر من GitHub بنجاح");
          } else {
            statusEl.textContent = `انتهى التشغيل بحالة: ${run.conclusion}. راجع سجل GitHub Actions.`;
          }
          break;
        }
        statusEl.textContent = `التحديث قيد التنفيذ على GitHub (${run.status})...`;
      }
      if (!done) statusEl.textContent = "ما زال التشغيل قيد الإنجاز على GitHub — اضغط «تحديث البيانات الآن» بعد دقيقة.";
    } catch (err) {
      statusEl.textContent = `تعذر تشغيل التحديث: ${err.message || "خطأ اتصال"}`;
      toast("تعذر تشغيل تحديث GitHub");
    } finally {
      ghPollingActive = false;
      $("triggerGhLightBtn").disabled = !tok;
      $("triggerGhHeavyBtn").disabled = !tok;
    }
  }

  function openRefreshModal() {
    renderRefreshModalState();
    $("refreshModalBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeRefreshModal() {
    $("refreshModalBackdrop").hidden = true;
    document.body.style.overflow = "";
  }

  function setRefreshSpin(busy) {
    state.refreshBusy = busy;
    $("refreshBtn").classList.toggle("is-spinning", busy);
    $("doManualRefreshBtn").classList.toggle("is-spinning", busy);
    $("doManualRefreshBtn").disabled = busy;
  }

  async function performRefresh({ manual = false, scheduledLabel = null } = {}) {
    if (state.refreshBusy) return;
    if (!manual && (document.hidden || !state.data)) return;
    setRefreshSpin(true);
    try {
      const prevTs = state.data?.meta?.last_updated;
      const fresh = await loadData();
      const nextTs = fresh.meta?.last_updated;
      const hasNew = Boolean(nextTs && nextTs !== prevTs);

      // Always refresh standings too when user asks manually or already visited standings
      if (manual || state.standingsData) {
        state.standingsData = null;
        if (state.view === "standings") await renderStandings();
      }

      if (hasNew || manual) {
        state.data = fresh;
        autoGradeMyPicks();
        autoGradeCustomCoupons();
        renderMeta(); renderLeagueFilters(); renderMatches(); renderTopPicks(); renderCoupons(); renderMyPicks(); renderStats(); renderTrack(); renderFavorites();
        injectSportsEventsSchema(state.data.matches);
        if (state.selectedId) renderModal(state.selectedId);
      }

      if (manual || scheduledLabel) {
        const msg = hasNew
          ? `تم جلب تحديث جديد (${fmtTime(nextTs)})`
          : `البيانات محدّثة بالفعل — آخر نسخة من الخادم: ${fmtTime(nextTs)}`;
        $("refreshFeedbackText").textContent = msg;
        toast(scheduledLabel ? `تحديث مجدول (${scheduledLabel}): ${msg}` : msg);
      } else if (hasNew) {
        toast("تم تحديث النتائج تلقائياً");
      }
    } catch {
      if (manual || scheduledLabel) {
        $("refreshFeedbackText").textContent = "تعذر الاتصال لجلب التحديث الآن؛ حاول مرة أخرى بعد لحظات.";
        toast("تعذر تحديث البيانات حالياً");
      }
    } finally {
      setRefreshSpin(false);
      if (!$("refreshModalBackdrop").hidden) renderRefreshModalState();
    }
  }

  function restartPollTimer() {
    if (pollTimerId) { clearInterval(pollTimerId); pollTimerId = null; }
    if (Number(state.pollMinutes) > 0) {
      pollTimerId = setInterval(() => performRefresh({ manual: false }), Number(state.pollMinutes) * 60 * 1000);
    }
  }

  function checkScheduledRefresh() {
    const sr = state.scheduledRefresh;
    if (!sr || sr.fired || !sr.target_ts) return;
    if (Date.now() >= sr.target_ts) {
      const label = sr.time;
      state.scheduledRefresh = null;
      writeJson(STORE.scheduledRefresh, null);
      renderRefreshModalState();
      performRefresh({ manual: true, scheduledLabel: label });
    } else if (!$("refreshModalBackdrop").hidden) {
      renderRefreshModalState();
    }
  }

  async function init() {
    let t = "dark";
    try { t = localStorage.getItem(STORE.theme) || "dark"; } catch { /* ignore */ }
    applyTheme(t);
    if (isDesktop() && readJson(STORE.collapsed, false)) $("appShell").classList.add("sidebar-collapsed");
    updateFavCount(); bindEvents();
    try {
      state.data = await loadData();
      autoGradeMyPicks();
      autoGradeCustomCoupons();
      renderMeta(); renderLeagueFilters(); renderMatches(); renderTopPicks(); renderCoupons(); renderMyPicks(); renderStats(); renderTrack(); renderFavorites();
      injectSportsEventsSchema(state.data.matches);
      const initialHash = (window.location.hash || "").replace("#", "");
      if (PAGES[initialHash] && initialHash !== "matches") switchView(initialHash, false);
      // Start customizable browser poll & exact-time scheduled refresh checker
      renderRefreshModalState();
      restartPollTimer();
      setInterval(checkScheduledRefresh, 15 * 1000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkScheduledRefresh(); performRefresh({ manual: false }); } });
    } catch (e) {
      console.error(e);
      $("heroBento").hidden = true; $("viewMatches").hidden = true; $("loadErrorState").hidden = false;
      $("lastUpdatedText").textContent = "خطأ";
    }
  }

  init();
})();
