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
    couponSlip: "kora_radar_coupon_slip",
    customCoupons: "kora_radar_custom_coupons",
  };

  const DATA_URLS = ["./data/today_matches.json", "../data/today_matches.json"];

  const PAGES = {
    matches: { title: "مباريات اليوم", sub: "تحليل إحصائي شامل للأهداف والركنيات والبطاقات الصفراء" },
    "top-picks": { title: "أقوى الاحتمالات", sub: "تصفية تفاعلية عبر جميع الأسواق والمباريات" },
    coupons: { title: "الكوبونات الذكية", sub: "3 كوبونات يومية محسوبة بدقة رياضية ومُراجَعة بالذكاء الاصطناعي" },
    builder: { title: "صانع الكوبون والمحاكاة", sub: "اختر احتمالاتك من كل مباراة وأنشئ كوبوناً تجريبياً لتقييم دقته وتعلّم النموذج" },
    "my-picks": { title: "سجلّي والتعلم الذاتي", sub: "تتبع توقعاتك الشخصية وتقييمها تلقائياً مع معايرة النظام" },
    stats: { title: "الركنيات والبطاقات", sub: "متوسطات حقيقية مستخرجة من أحدث مباريات الموسم" },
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
    couponSlip: readJson(STORE.couponSlip, []),
    customCoupons: readJson(STORE.customCoupons, []),
    builderFilter: "all",
    builderSearch: "",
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

  const allMarkets = (m) => [...(m.probabilities || []), ...(m.special_markets || [])];

  // Exact market evaluator matching backend Python rules for auto-grading personal picks & coupons
  function evalMarketOutcome(marketKey, hg, ag, disc = null) {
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
      case "corners_over_75": return disc && disc.corners != null ? disc.corners >= 8 : null;
      case "corners_over_85": return disc && disc.corners != null ? disc.corners >= 9 : null;
      case "corners_over_95": return disc && disc.corners != null ? disc.corners >= 10 : null;
      case "cards_over_25": return disc && disc.yellows != null ? disc.yellows >= 3 : null;
      case "cards_over_35": return disc && disc.yellows != null ? disc.yellows >= 4 : null;
      case "cards_over_45": return disc && disc.yellows != null ? disc.yellows >= 5 : null;
      default: return null;
    }
  }

  // Real-time live evaluation: returns "won" (locked in), "lost" (locked out), "winning", "losing", or "pending"
  function liveLegState(marketKey, m) {
    if (!m) return "pending";
    const st = effStatus(m);
    const hg = m.score?.home != null ? +m.score.home : null;
    const ag = m.score?.away != null ? +m.score.away : null;
    const disc = m.live_discipline || null;
    if (hg === null || ag === null) return "pending";

    const res = evalMarketOutcome(marketKey, hg, ag, disc);
    if (st === "finished") {
      return res === true ? "won" : res === false ? "lost" : "pending";
    }
    if (st === "live") {
      const tot = hg + ag;
      // Monotonic markets that lock in permanently as soon as threshold is crossed
      if (marketKey === "over_15" && tot >= 2) return "won";
      if (marketKey === "over_25" && tot >= 3) return "won";
      if (marketKey === "btts_yes" && hg > 0 && ag > 0) return "won";
      if (marketKey === "under_35" && tot >= 4) return "lost";
      if (marketKey === "btts_no" && hg > 0 && ag > 0) return "lost";
      if (marketKey.startsWith("corners_over_") && res === true) return "won";
      if (marketKey.startsWith("cards_over_") && res === true) return "won";
      if (res === true) return "winning";
      if (res === false) return "losing";
    }
    return "pending";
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
        ? evalMarketOutcome(marketKey, +m.score.home, +m.score.away)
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
      const hit = evalMarketOutcome(pick.market_key, hg, ag);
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

  // Custom Coupon Slip & Paper-Betting Simulator
  function isInSlip(matchId, marketKey) {
    return state.couponSlip.some((x) => x.match_id === matchId && x.market_key === marketKey);
  }
  function updateBuilderBadge() {
    const el = $("sideCountBuilder");
    if (el) el.textContent = String(state.couponSlip.length);
  }
  function toggleSlipPick(matchId, marketKey) {
    const existingIdx = state.couponSlip.findIndex((x) => x.match_id === matchId);
    if (existingIdx >= 0 && state.couponSlip[existingIdx].market_key === marketKey) {
      state.couponSlip.splice(existingIdx, 1);
      toast("أُزيل الاختيار من قسيمة الكوبون");
    } else {
      const m = (state.data?.matches || []).find((x) => x.id === matchId);
      const p = m ? allMarkets(m).find((x) => x.market_key === marketKey) : null;
      if (!m || !p) { toast("تعذر إضافة الاختيار للكوبون"); return; }
      const leg = {
        match_id: m.id,
        home: m.home?.name_ar || m.home?.name || "",
        away: m.away?.name_ar || m.away?.name || "",
        league_ar: m.league?.name_ar || "",
        kickoff_utc: m.kickoff || "",
        market_key: p.market_key,
        market_label: p.short_ar || p.label_ar,
        probability: Number(p.probability || 0),
      };
      if (existingIdx >= 0) {
        state.couponSlip[existingIdx] = leg;
        toast("تم استبدال اختيار المباراة في القسيمة");
      } else {
        state.couponSlip.push(leg);
        toast("أُضيف إلى قسيمة الكوبون");
      }
    }
    writeJson(STORE.couponSlip, state.couponSlip);
    updateBuilderBadge();
    renderBuilder();
    renderTopPicks();
    if (state.selectedId === matchId) renderModal(matchId);
  }

  function autoFillHighSlip() {
    const matches = state.data?.matches || [];
    const pool = matches.filter((m) => effStatus(m) !== "finished");
    const source = pool.length >= 2 ? pool : matches;
    const candidates = [];
    for (const m of source) {
      const best = [...allMarkets(m)].sort((a, b) => b.probability - a.probability)[0];
      if (best && best.probability >= 70) candidates.push({ m, best });
    }
    candidates.sort((a, b) => b.best.probability - a.best.probability);
    const chosen = candidates.slice(0, 4);
    if (chosen.length < 2) {
      toast("لا توجد مباريات كافية بنسبة +70% للتعبئة التلقائية");
      return;
    }
    state.couponSlip = chosen.map(({ m, best }) => ({
      match_id: m.id,
      home: m.home?.name_ar || m.home?.name || "",
      away: m.away?.name_ar || m.away?.name || "",
      league_ar: m.league?.name_ar || "",
      kickoff_utc: m.kickoff || "",
      market_key: best.market_key,
      market_label: best.short_ar || best.label_ar,
      probability: Number(best.probability || 0),
    }));
    writeJson(STORE.couponSlip, state.couponSlip);
    updateBuilderBadge();
    renderBuilder();
    toast(`تمت تعبئة ${chosen.length} مباريات بأعلى الاحتمالات`);
  }

  function recomputeCouponStatus(coupon) {
    const legs = coupon.legs || [];
    const allWon = legs.length > 0 && legs.every((l) => l.hit === true);
    const anyLost = legs.some((l) => l.hit === false);
    coupon.status = anyLost ? "lost" : allWon ? "won" : "pending";
    const stake = Number(coupon.stake || 100);
    const odds = Number(coupon.fair_odds || 1);
    coupon.net_points = coupon.status === "won"
      ? Math.round(stake * (odds - 1))
      : coupon.status === "lost"
        ? -stake
        : 0;
  }

  function autoGradeCustomCoupons() {
    const matches = state.data?.matches || [];
    if (!matches.length || !state.customCoupons.length) return;
    const byId = new Map(matches.map((m) => [m.id, m]));
    let updated = false;
    for (const c of state.customCoupons) {
      for (const leg of c.legs || []) {
        const m = byId.get(leg.match_id);
        if (!m) continue;
        if (m.score?.home != null && m.score?.away != null) {
          const newScore = `${m.score.home}-${m.score.away}`;
          if (leg.score !== newScore) { leg.score = newScore; updated = true; }
        }
        const liveRes = liveLegState(leg.market_key, m);
        if (liveRes === "won" && leg.hit !== true) {
          leg.hit = true;
          updated = true;
        } else if (liveRes === "lost" && leg.hit !== false) {
          leg.hit = false;
          updated = true;
        }
      }
      const prevStatus = c.status;
      recomputeCouponStatus(c);
      if (c.status !== prevStatus) updated = true;
    }
    if (updated) writeJson(STORE.customCoupons, state.customCoupons);
  }

  let liveSyncInFlight = false;
  async function syncLiveEspnScores(manual = false) {
    if (liveSyncInFlight || !state.data || state.data.meta?.is_sample_data) return;
    if (state.data.meta?.provider !== "espn") return;
    liveSyncInFlight = true;
    const btn = $("refreshLiveScoresBtn");
    if (manual && btn) { btn.disabled = true; btn.textContent = "جاري التحديث..."; }
    try {
      const matches = state.data.matches || [];
      const dateStr = (state.data.meta?.date || new Date().toISOString().slice(0, 10)).replace(/-/g, "");
      const slugs = [...new Set(matches.map((m) => m.league?.id).filter((s) => typeof s === "string" && s.length > 0))];
      const byEventId = new Map();

      await Promise.allSettled(slugs.map(async (slug) => {
        const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/scoreboard?dates=${dateStr}`, { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json();
        for (const ev of (json.events || [])) {
          const eid = String(ev.id || "");
          if (eid) byEventId.set(`espn-${eid}`, ev);
        }
      }));

      let changed = 0;
      const disciplineNeeded = [];
      const trackedIds = new Set([
        ...state.customCoupons.flatMap((c) => (c.legs || []).filter((l) => l.market_key.startsWith("corners_") || l.market_key.startsWith("cards_")).map((l) => l.match_id)),
        ...state.myPicks.filter((p) => p.status === "pending" && (p.market_key.startsWith("corners_") || p.market_key.startsWith("cards_"))).map((p) => p.match_id),
      ]);

      for (const m of matches) {
        const ev = byEventId.get(m.id);
        if (!ev) continue;
        const comp = (ev.competitions || [])[0];
        if (!comp) continue;
        const stObj = ev.status || comp.status || {};
        const stType = stObj.type || {};
        const rawState = String(stType.state || "pre").toLowerCase();
        const detail = String(stType.shortDetail || stType.name || "").toUpperCase();
        let newStatus = "upcoming";
        let newShort = "NS";
        if (rawState === "in") { newStatus = "live"; newShort = detail.includes("HT") ? "HT" : "LIVE"; }
        else if (rawState === "post") {
          newStatus = /(POST|CANC|ABD|SUSP)/.test(detail) ? "postponed" : "finished";
          newShort = newStatus === "postponed" ? "PST" : "FT";
        }
        const clk = String(stObj.displayClock || "");
        const minMatch = clk.match(/^(\d+)/);
        const newMin = newStatus === "finished" ? 90 : (newStatus === "live" && minMatch ? Number(minMatch[1]) : null);
        const competitors = comp.competitors || [];
        const homeC = competitors.find((c) => c.homeAway === "home");
        const awayC = competitors.find((c) => c.homeAway === "away");
        const hg = (newStatus === "live" || newStatus === "finished") && homeC?.score != null ? Number(homeC.score) : null;
        const ag = (newStatus === "live" || newStatus === "finished") && awayC?.score != null ? Number(awayC.score) : null;

        if (m.status !== newStatus || m.minute !== newMin || m.score?.home !== hg || m.score?.away !== ag) {
          m.status = newStatus;
          m.status_short = newShort;
          m.minute = newMin;
          m.score = { home: Number.isFinite(hg) ? hg : null, away: Number.isFinite(ag) ? ag : null };
          changed++;
        }
        if (trackedIds.has(m.id) && (newStatus === "live" || newStatus === "finished")) {
          disciplineNeeded.push(m);
        }
      }

      // Fetch live/final corners & yellow cards from ESPN summary for tracked discipline legs
      if (disciplineNeeded.length > 0) {
        await Promise.allSettled(disciplineNeeded.map(async (m) => {
          const eid = String(m.id).replace(/^espn-/, "");
          const slug = m.league?.id || "eng.1";
          const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/summary?event=${encodeURIComponent(eid)}`, { cache: "no-store" });
          if (!res.ok) return;
          const body = await res.json();
          const teams = body?.boxscore?.teams || [];
          let corners = 0, yellows = 0, hasC = false, hasY = false;
          for (const t of teams) {
            for (const s of (t.statistics || [])) {
              const v = parseFloat(String(s.displayValue || "").replace(",", ""));
              if (Number.isNaN(v)) continue;
              if (s.name === "wonCorners") { corners += v; hasC = true; }
              if (s.name === "yellowCards") { yellows += v; hasY = true; }
            }
          }
          if (hasC || hasY) {
            m.live_discipline = { corners: hasC ? corners : null, yellows: hasY ? yellows : null };
            changed++;
          }
        }));
      }

      autoGradeMyPicks();
      autoGradeCustomCoupons();
      if (changed > 0 || manual) {
        renderMeta(); renderMatches(); renderTopPicks(); renderCoupons(); renderBuilder(); renderMyPicks(); renderTrack();
        if (state.selectedId) renderModal(state.selectedId);
      }
      if (manual) toast(changed > 0 ? "تم تحديث النتائج المباشرة" : "النتائج محدثة بالفعل");
    } catch (e) {
      console.warn("Live sync skipped:", e);
      if (manual) toast("تعذر الاتصال بالتحديث المباشر");
    } finally {
      liveSyncInFlight = false;
      if (btn) { btn.disabled = false; btn.textContent = "تحديث مباشر الآن"; }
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
          <div class="spot-pick-sub">xG ${Number(m.stats?.xg_total || 0).toFixed(1)} · ركنيات ${cTot} · بطاقات ${yTot}</div>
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
    const yArr = matches.map((m) => m.stats?.cards?.expected_total).filter((v) => typeof v === "number");
    const avgC = cArr.length ? (cArr.reduce((a, b) => a + b, 0) / cArr.length).toFixed(1) : "—";
    const avgY = yArr.length ? (yArr.reduce((a, b) => a + b, 0) / yArr.length).toFixed(1) : "—";
    const tr = state.data.track_record || {};
    const r80 = Number(tr.high_80_total || 0) > 0 ? `${Number(tr.hit_rate_80).toFixed(0)}%` : "—";

    $("hdrLivePill").hidden = liveN === 0;
    $("hdrLiveText").textContent = `${liveN} مباشر`;

    $("kpiTotalMatches").textContent = String(matches.length);
    $("kpiLeaguesSub").textContent = `عبر ${leagues} بطولات`;
    $("kpiHighPicks").textContent = String(highN);
    $("kpiSourceSub").textContent = meta.provider === "espn" ? "بيانات الموسم الحالي 2026-27" : "محرك بواسون + Gemini";
    $("kpiAvgCorners").textContent = avgC;
    $("kpiAvgCards").textContent = avgY;

    $("sideCountMatches").textContent = String(matches.length);
    $("sideCountCoupons").textContent = String((state.data.coupons || []).length);
    $("sideCountStats").textContent = String(cArr.length);
    $("sideTrackRate").textContent = r80;
    $("sideStatLeagues").textContent = String(leagues);
    $("sideStatLive").textContent = String(liveN);
    $("sideStatHigh").textContent = String(highN);
    $("sideStatCorners").textContent = avgC;
    $("sideStatCards").textContent = avgY;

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

  function renderLeagueFilters() {
    const matches = state.data.matches || [];
    const prio = new Map(), cnt = new Map();
    matches.forEach((m) => {
      const n = m.league?.name_ar; if (!n) return;
      if (!prio.has(n)) prio.set(n, m.league.priority || 50);
      cnt.set(n, (cnt.get(n) || 0) + 1);
    });
    const sorted = [...prio.entries()].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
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

    $("matchesGrid").innerHTML = list.map((m) => {
      const st = stLabel(m);
      const eff = effStatus(m);
      const top = m.top_pick || (m.probabilities && m.probabilities[0]);
      const t = top ? tier(top.probability) : "low";
      const hasScore = m.score && m.score.home != null && m.score.away != null;
      const xg = m.stats?.xg_total;
      const cTot = m.stats?.corners?.available ? m.stats.corners.expected_total : null;
      const yTot = m.stats?.cards?.available ? m.stats.cards.expected_total : null;
      const flags = [];
      if (m.stats?.congestion?.any) flags.push(`<span class="micro-flag alert">${ICO.bolt} ضغط مباريات</span>`);
      if (m.stats?.h2h?.age_warning) flags.push(`<span class="micro-flag">${ICO.clock} مواجهات قديمة</span>`);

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
            <div class="mc-team">${crest(m.home)}<span class="mc-team-name">${esc(m.home.name_ar)}</span></div>
            <div class="mc-center">${hasScore ? `<span class="mc-score">${m.score.home} - ${m.score.away}</span>` : `<span class="mc-vs">VS</span>`}</div>
            <div class="mc-team">${crest(m.away)}<span class="mc-team-name">${esc(m.away.name_ar)}</span></div>
          </div>

          <div class="mc-metrics-row">
            <span class="mc-metric">${ICO.target} xG <strong>${xg != null ? Number(xg).toFixed(1) : "—"}</strong></span>
            <span class="mc-metric c-sky">${ICO.flag} ركنيات <strong>${cTot != null ? Number(cTot).toFixed(1) : "—"}</strong></span>
            <span class="mc-metric c-amber">${ICO.card} بطاقات <strong>${yTot != null ? Number(yTot).toFixed(1) : "—"}</strong></span>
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
      const cat = p.category === "corners" ? "الركنيات · " : p.category === "cards" ? "البطاقات · " : "";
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
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓ في سجلّي" : "+ أضف لتوقعاتي"}</button>
              <button class="track-pick-btn ${isInSlip(m.id, p.market_key) ? "added" : ""}" data-slip-match="${esc(m.id)}" data-slip-key="${esc(p.market_key)}" type="button">${isInSlip(m.id, p.market_key) ? "✓ في الكوبون" : "+ كوبون"}</button>
            </div>
            <button class="text-link" data-open-match="${esc(m.id)}" type="button">تفاصيل المباراة</button>
          </div>
        </article>`;
    }).join("");
  }

  function renderCoupons() {
    const coupons = state.data.coupons || [];
    $("sideCountCoupons").textContent = String(coupons.length);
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

  function renderBuilder() {
    updateBuilderBadge();
    const matches = state.data?.matches || [];
    const q = state.builderSearch.trim().toLowerCase();

    const filteredMatches = [];
    for (const m of matches) {
      if (q) {
        const hay = [m.home?.name_ar, m.home?.name, m.away?.name_ar, m.away?.name, m.league?.name_ar].join(" ").toLowerCase();
        if (!hay.includes(q)) continue;
      }
      let mkts = allMarkets(m);
      if (state.builderFilter === "high80") {
        mkts = mkts.filter((p) => p.probability >= 80);
      } else if (state.builderFilter === "cards_corners") {
        mkts = mkts.filter((p) => p.category === "cards" || p.category === "corners");
      } else {
        // Show top 6 combined markets (core + special) sorted by probability so all high-value picks (e.g. 80% cards) appear
        mkts = [...mkts].sort((a, b) => b.probability - a.probability).slice(0, 6);
      }
      if (mkts.length > 0) filteredMatches.push({ m, mkts });
    }

    $("builderMatchCount").textContent = `${filteredMatches.length} مباراة`;
    if (!filteredMatches.length) {
      $("builderMatchesList").innerHTML = "";
      $("builderEmpty").hidden = false;
    } else {
      $("builderEmpty").hidden = true;
      $("builderMatchesList").innerHTML = filteredMatches.map(({ m, mkts }) => {
        const st = stLabel(m);
        const slipLeg = state.couponSlip.find((x) => x.match_id === m.id);
        return `
          <article class="bm-card ${slipLeg ? "in-slip" : ""}">
            <div class="bm-head">
              <div class="pair-click" data-open-match="${esc(m.id)}">
                <div class="mini-pair">${miniCrest(m.home)}${miniCrest(m.away)}</div>
                <div>
                  <h3 class="pair-title">${esc(m.home.name_ar)} × ${esc(m.away.name_ar)}</h3>
                  <div class="pair-sub"><span>${esc(m.league?.name_ar || "")}</span><span class="status-tag ${st.cls}">${esc(st.text)}</span></div>
                </div>
              </div>
              <button class="text-link" data-open-match="${esc(m.id)}" type="button">التفاصيل</button>
            </div>
            <div class="bm-markets-grid">
              ${mkts.map((p) => {
                const selected = slipLeg && slipLeg.market_key === p.market_key;
                const t = tier(p.probability);
                return `
                  <button class="bm-market-btn ${selected ? "selected" : ""}" data-slip-match="${esc(m.id)}" data-slip-key="${esc(p.market_key)}" type="button" aria-pressed="${selected ? "true" : "false"}">
                    <span class="bm-market-name">${esc(p.short_ar || p.label_ar)}</span>
                    <span class="prob-chip prob-${t}" style="padding:2px 7px;font-size:.76rem">${p.probability}%</span>
                  </button>`;
              }).join("")}
            </div>
          </article>`;
      }).join("");
    }

    // Render Slip
    const slip = state.couponSlip;
    $("slipCount").textContent = String(slip.length);
    if (!slip.length) {
      $("slipLegsList").innerHTML = `<div class="slip-empty-msg">اختر احتمالاً واحداً من كل مباراة لإضافته إلى قسيمة الكوبون.</div>`;
      $("slipAvgProb").textContent = "—";
      $("slipCombinedProb").textContent = "—";
      $("slipFairOdds").textContent = "—";
    } else {
      $("slipLegsList").innerHTML = slip.map((l) => `
        <div class="slip-leg">
          <div class="slip-leg-info">
            <div class="slip-leg-teams">${esc(l.home)} × ${esc(l.away)}</div>
            <div class="slip-leg-market">${esc(l.market_label)}</div>
          </div>
          <div class="slip-leg-end">
            <span class="prob-chip prob-${tier(l.probability)}" style="padding:2px 7px;font-size:.76rem">${l.probability}%</span>
            <button class="mp-mini-btn danger" data-slip-rm="${esc(l.match_id)}" type="button" aria-label="إزالة من القسيمة">✕</button>
          </div>
        </div>`).join("");

      const avg = slip.reduce((a, b) => a + b.probability, 0) / slip.length;
      const comb = slip.reduce((acc, b) => acc * Math.max(0.01, Math.min(0.99, b.probability / 100)), 1);
      const combPct = comb * 100;
      const fairOdds = comb > 0 ? 1 / comb : 1;
      $("slipAvgProb").textContent = `${avg.toFixed(1)}%`;
      $("slipCombinedProb").textContent = `${combPct.toFixed(1)}%`;
      $("slipFairOdds").textContent = `${fairOdds.toFixed(2)}x`;
    }

    // Render Saved Custom Coupons KPIs
    const coupons = state.customCoupons || [];
    const won = coupons.filter((c) => c.status === "won").length;
    const lost = coupons.filter((c) => c.status === "lost").length;
    const graded = won + lost;
    const netPts = coupons.reduce((sum, c) => sum + Number(c.net_points || 0), 0);
    $("bkTotal").textContent = String(coupons.length);
    $("bkWon").textContent = String(won);
    $("bkLost").textContent = String(lost);
    $("bkRate").textContent = graded > 0 ? `${((won / graded) * 100).toFixed(1)}%` : "—";
    $("bkPoints").textContent = `${netPts > 0 ? "+" : ""}${netPts}`;
    $("bkPoints").className = netPts > 0 ? "c-emerald" : netPts < 0 ? "c-rose" : "c-amber";

    // Learning feedback from user's custom coupons
    const mMap = new Map();
    for (const c of coupons) {
      for (const leg of c.legs || []) {
        if (leg.hit !== true && leg.hit !== false) continue;
        const cur = mMap.get(leg.market_key) || { label: leg.market_label, count: 0, hits: 0, sumPred: 0 };
        cur.count++;
        if (leg.hit) cur.hits++;
        cur.sumPred += Number(leg.probability || 0);
        mMap.set(leg.market_key, cur);
      }
    }
    if (mMap.size > 0) {
      $("builderLearningCard").hidden = false;
      const arr = [...mMap.values()].sort((a, b) => b.count - a.count);
      const totLegs = arr.reduce((s, x) => s + x.count, 0);
      const totHits = arr.reduce((s, x) => s + x.hits, 0);
      $("builderLearningSummary").textContent = `تم تقييم ${totHits} من أصل ${totLegs} اختياراً داخل كوبوناتك المخصصة (${((totHits / totLegs) * 100).toFixed(1)}% تحقق فعلي).`;
      $("builderLearningMarkets").innerHTML = arr.map((x) => {
        const avgP = x.sumPred / x.count;
        const actR = (x.hits / x.count) * 100;
        const bias = actR - avgP;
        const cls = bias >= 2 ? "pos" : bias <= -2 ? "neg" : "";
        return `
          <div class="lm-card">
            <div class="lm-head"><span>${esc(x.label)}</span><span class="lm-offset ${cls}">${bias >= 0 ? "+" : ""}${bias.toFixed(1)}%</span></div>
            <div class="lm-meta"><span>توقع ${avgP.toFixed(0)}%</span><span>فعلي ${actR.toFixed(0)}%</span><span>${x.hits}/${x.count}</span></div>
          </div>`;
      }).join("");
    } else {
      $("builderLearningCard").hidden = true;
    }

    // Render Saved Custom Coupons List (100% auto-graded with real-time live scores)
    if (!coupons.length) {
      $("customCouponsList").innerHTML = "";
      $("customCouponsEmpty").hidden = false;
    } else {
      $("customCouponsEmpty").hidden = true;
      const matchById = new Map((state.data?.matches || []).map((m) => [m.id, m]));
      $("customCouponsList").innerHTML = coupons.map((c) => {
        const stTxt = c.status === "won" ? "ناجح ✓" : c.status === "lost" ? "لم يتحقق ✗" : "قيد الانتظار";
        const stCls = c.status === "won" ? "prob-high" : c.status === "lost" ? "prob-danger" : "prob-med";
        const hitsCnt = (c.legs || []).filter((l) => l.hit === true).length;
        return `
          <div class="chist-card">
            <div class="chist-head">
              <div>
                <div class="chist-title">
                  <span>${esc(c.name)}</span>
                  <span class="chip-muted">${c.stake} نقطة · ${c.fair_odds}x</span>
                </div>
                <div class="chist-meta">${fmtDate(c.created_at)} · تحقق ${hitsCnt}/${(c.legs || []).length} · مجمّعة ${Number(c.combined_prob).toFixed(1)}%</div>
              </div>
              <div style="display:flex;align-items:center;gap:5px">
                <span class="conf-tag ${stCls}">${stTxt}</span>
                <button class="mp-mini-btn danger" data-cc-del="${esc(c.id)}" type="button" title="حذف الكوبون">✕</button>
              </div>
            </div>
            <div class="chist-legs">
              ${(c.legs || []).map((lg) => {
                const m = matchById.get(lg.match_id);
                const mStatus = m ? effStatus(m) : "upcoming";
                const hasScore = m && m.score?.home != null && m.score?.away != null;
                const scoreTxt = hasScore ? `${m.score.home}-${m.score.away}` : (lg.score || "");
                const liveState = lg.hit === true ? "won" : lg.hit === false ? "lost" : (m ? liveLegState(lg.market_key, m) : "pending");

                let timeOrLiveHtml = `<span class="chip-muted">${fmtTime(lg.kickoff_utc)}</span>`;
                if (mStatus === "live") {
                  const minTxt = m.minute ? `${m.minute}'` : "مباشر";
                  timeOrLiveHtml = `<span class="status-tag live" style="padding:1px 7px;font-size:.66rem"><span class="live-beacon sm"></span>${esc(minTxt)}${scoreTxt ? ` · ${esc(scoreTxt)}` : ""}</span>`;
                } else if (mStatus === "finished") {
                  timeOrLiveHtml = `<span class="status-tag finished" style="padding:1px 7px;font-size:.66rem">${scoreTxt ? esc(scoreTxt) : "انتهت"}</span>`;
                }

                let badgeHtml = `<span class="chip-muted" style="font-size:.66rem">انتظار</span>`;
                if (liveState === "won") {
                  badgeHtml = `<span class="coupon-hit-mark hit" style="width:19px;height:19px;font-size:.66rem" title="تحقق">✓</span>`;
                } else if (liveState === "lost") {
                  badgeHtml = `<span class="coupon-hit-mark miss" style="width:19px;height:19px;font-size:.66rem" title="لم يتحقق">✗</span>`;
                } else if (liveState === "winning") {
                  badgeHtml = `<span class="conf-tag prob-high" style="padding:1px 6px;font-size:.65rem">متقدم</span>`;
                } else if (liveState === "losing") {
                  badgeHtml = `<span class="conf-tag prob-danger" style="padding:1px 6px;font-size:.65rem">متأخر</span>`;
                }

                return `
                  <div class="chist-leg">
                    <span class="chist-leg-main">${esc(lg.home)} × ${esc(lg.away)} · ${esc(lg.market_label)}</span>
                    <span class="chist-leg-end">
                      ${timeOrLiveHtml}
                      <span>${lg.probability}%</span>
                      ${badgeHtml}
                    </span>
                  </div>`;
              }).join("")}
            </div>
          </div>`;
      }).join("");
    }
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
      if (state.statsSort === "cards") return (b.stats?.cards?.expected_total || 0) - (a.stats?.cards?.expected_total || 0);
      if (state.statsSort === "kickoff") return (a.kickoff || "").localeCompare(b.kickoff || "");
      return (b.stats?.corners?.expected_total || 0) - (a.stats?.corners?.expected_total || 0);
    });

    $("statsCardsGrid").innerHTML = sorted.map((m) => {
      const st = stLabel(m), c = m.stats?.corners || {}, y = m.stats?.cards || {};
      const cL = (m.special_markets || []).filter((x) => x.category === "corners").sort((a, b) => a.market_key.localeCompare(b.market_key));
      const yL = (m.special_markets || []).filter((x) => x.category === "cards").sort((a, b) => a.market_key.localeCompare(b.market_key));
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
              <div class="disc-top"><span>الركنيات المتوقعة</span><strong class="c-sky">${c.available ? c.expected_total : "—"}</strong></div>
              ${c.available ? `<div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${c.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${c.away.avg_for}</b></span></div>
              <div class="disc-lines">${cL.map((l) => `<span class="line-tag prob-${tier(l.probability)}">${esc(l.short_ar)} · ${l.probability}%</span>`).join("")}</div>` : `<small class="track-desc">غير متاحة</small>`}
            </div>
            <div class="disc-box">
              <div class="disc-top"><span>البطاقات الصفراء</span><strong class="c-amber">${y.available ? y.expected_total : "—"}</strong></div>
              ${y.available ? `<div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${y.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${y.away.avg_for}</b></span></div>
              <div class="disc-lines">${yL.map((l) => `<span class="line-tag prob-${tier(l.probability)}">${esc(l.short_ar)} · ${l.probability}%</span>`).join("")}</div>` : `<small class="track-desc">غير متاحة</small>`}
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
    const alerts = [];
    if (s.congestion?.home?.alert) alerts.push(`إجهاد: ${m.home.name_ar} لعب قبل ${s.congestion.home.days_rest} أيام فقط.`);
    if (s.congestion?.away?.alert) alerts.push(`إجهاد: ${m.away.name_ar} لعب قبل ${s.congestion.away.days_rest} أيام فقط.`);

    $("matchModalBody").innerHTML = `
      <div class="modal-hero">
        <div class="modal-league">${esc(m.league?.name_ar || "")} · ${esc(st.text)} · ${esc(TZ_TAG)}</div>
        <div class="modal-teams">
          <div class="mc-team">${crest(m.home)}<span class="mc-team-name">${esc(m.home.name_ar)}</span>${m.home.name !== m.home.name_ar ? `<span class="mc-team-en">${esc(m.home.name)}</span>` : ""}</div>
          <div class="mc-center">${hasScore ? `<span class="mc-score">${m.score.home} - ${m.score.away}</span>` : `<span class="mc-vs">VS</span>`}<small class="track-desc">xG ${Number(s.xg_home || 0).toFixed(2)} - ${Number(s.xg_away || 0).toFixed(2)}</small></div>
          <div class="mc-team">${crest(m.away)}<span class="mc-team-name">${esc(m.away.name_ar)}</span>${m.away.name !== m.away.name_ar ? `<span class="mc-team-en">${esc(m.away.name)}</span>` : ""}</div>
        </div>
        ${m.ai_summary_ar ? `<div class="modal-ai">${esc(m.ai_summary_ar)}</div>` : ""}
      </div>

      ${alerts.length ? `<div class="modal-sec">${alerts.map((t) => `<div class="h2h-alert" style="background:var(--rose-soft);color:var(--rose);border-color:var(--rose-line)">${esc(t)}</div>`).join("")}</div>` : ""}

      ${(c.available || y.available) ? `
        <div class="modal-sec">
          <div class="modal-sec-head"><h3>الركنيات والبطاقات الصفراء</h3><span class="chip-muted">متوسط آخر 4 مباريات</span></div>
          <div class="dual-stat-boxes">
            ${c.available ? `<div class="disc-box"><div class="disc-top"><span>الركنيات المتوقعة</span><strong class="c-sky">${c.expected_total}</strong></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-em" style="width:${Math.min(100, c.home.avg_for * 10)}%"></div></div><div class="b-track"><div class="b-fill-sk" style="width:${Math.min(100, c.away.avg_for * 10)}%"></div></div></div><div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${c.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${c.away.avg_for}</b></span></div></div>` : ""}
            ${y.available ? `<div class="disc-box"><div class="disc-top"><span>البطاقات الصفراء</span><strong class="c-amber">${y.expected_total}</strong></div><div class="dual-bar"><div class="b-track rtl-end"><div class="b-fill-am" style="width:${Math.min(100, y.home.avg_for * 20)}%"></div></div><div class="b-track"><div class="b-fill-am" style="width:${Math.min(100, y.away.avg_for * 20)}%"></div></div></div><div class="disc-split"><span>${esc(m.home.name_ar)}: <b>${y.home.avg_for}</b></span><span>${esc(m.away.name_ar)}: <b>${y.away.avg_for}</b></span></div></div>` : ""}
          </div>
          ${specials.length ? `<div class="prob-stack" style="margin-top:9px">${specials.map((p) => { const t = tier(p.probability); return `<div class="prob-item"><div class="prob-top"><div class="prob-name"><span>${esc(p.label_ar)}</span><span class="conf-tag conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div><div class="prob-end"><button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓" : "+ أضف"}</button><button class="track-pick-btn ${isInSlip(m.id, p.market_key) ? "added" : ""}" data-slip-match="${esc(m.id)}" data-slip-key="${esc(p.market_key)}" type="button">${isInSlip(m.id, p.market_key) ? "✓ كوبون" : "+ كوبون"}</button><span class="prob-chip prob-${t}">${p.probability}%</span><button class="star-btn ${isFavPick(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${ICO.star}</button></div></div><div class="meter-track"><div class="meter-fill ${t}" style="width:${p.probability}%"></div></div><p class="prob-why">${esc(p.reason_ar)}</p></div>`; }).join("")}</div>` : ""}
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
          ${(m.probabilities || []).map((p) => { const t = tier(p.probability); return `<div class="prob-item"><div class="prob-top"><div class="prob-name"><span>${esc(p.label_ar)}</span><span class="conf-tag conf-${esc(p.confidence)}">${esc(p.confidence_ar)}</span></div><div class="prob-end"><button class="track-pick-btn ${isInMyPicks(m.id, p.market_key) ? "added" : ""}" data-track-match="${esc(m.id)}" data-track-key="${esc(p.market_key)}" type="button">${isInMyPicks(m.id, p.market_key) ? "✓ في سجلّي" : "+ أضف لتوقعاتي"}</button><button class="track-pick-btn ${isInSlip(m.id, p.market_key) ? "added" : ""}" data-slip-match="${esc(m.id)}" data-slip-key="${esc(p.market_key)}" type="button">${isInSlip(m.id, p.market_key) ? "✓ في الكوبون" : "+ كوبون"}</button><span class="prob-chip prob-${t}">${p.probability}%</span><button class="star-btn ${isFavPick(m.id, p.market_key) ? "active" : ""}" data-fav-pick-match="${esc(m.id)}" data-fav-pick-key="${esc(p.market_key)}" type="button">${ICO.star}</button></div></div><div class="meter-track"><div class="meter-fill ${t}" style="width:${p.probability}%"></div></div><p class="prob-why">${esc(p.reason_ar)}</p></div>`; }).join("")}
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

  function switchView(v, updateHash = true) {
    state.view = v;
    const map = { matches: "viewMatches", "top-picks": "viewTopPicks", coupons: "viewCoupons", builder: "viewBuilder", "my-picks": "viewMyPicks", stats: "viewStats", track: "viewTrack", favorites: "viewFavorites" };
    Object.entries(map).forEach(([k, id]) => { $(id).hidden = k !== v; });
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

    // Custom Coupon Builder events
    $("builderAutoFillBtn").addEventListener("click", autoFillHighSlip);
    $("clearSlipBtn").addEventListener("click", () => {
      state.couponSlip = [];
      writeJson(STORE.couponSlip, []);
      updateBuilderBadge();
      renderBuilder();
      renderTopPicks();
      toast("تم مسح قسيمة الكوبون");
    });
    $("builderFilterGroup").addEventListener("click", (e) => {
      const b = e.target.closest("[data-builder-filter]"); if (!b) return;
      state.builderFilter = b.dataset.builderFilter;
      document.querySelectorAll("#builderFilterGroup .seg-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderBuilder();
    });
    $("builderSearchInput").addEventListener("input", (e) => {
      state.builderSearch = e.target.value;
      renderBuilder();
    });
    $("builderMatchesList").addEventListener("click", (e) => {
      const sb = e.target.closest("[data-slip-match]");
      if (sb) { toggleSlipPick(sb.dataset.slipMatch, sb.dataset.slipKey); return; }
      const o = e.target.closest("[data-open-match]");
      if (o) { state.formMode = "overall"; renderModal(o.dataset.openMatch); }
    });
    $("slipLegsList").addEventListener("click", (e) => {
      const rm = e.target.closest("[data-slip-rm]");
      if (rm) {
        state.couponSlip = state.couponSlip.filter((x) => x.match_id !== rm.dataset.slipRm);
        writeJson(STORE.couponSlip, state.couponSlip);
        updateBuilderBadge();
        renderBuilder();
        renderTopPicks();
      }
    });

    const stakeInput = $("couponStakeInput");
    const slipErr = $("slipErrorMsg");
    const validateStakeField = () => {
      const raw = stakeInput.value.trim();
      const num = Number(raw);
      if (!/^\d+$/.test(raw) || num < 10 || num > 10000) {
        stakeInput.setAttribute("aria-invalid", "true");
        slipErr.textContent = "أدخل عدد نقاط صحيحاً بين 10 و 10000.";
        slipErr.hidden = false;
        return null;
      }
      stakeInput.removeAttribute("aria-invalid");
      slipErr.hidden = true;
      return num;
    };
    stakeInput.addEventListener("blur", () => {
      if (stakeInput.value.trim() !== "") validateStakeField();
    });
    stakeInput.addEventListener("input", () => {
      stakeInput.removeAttribute("aria-invalid");
      slipErr.hidden = true;
    });
    $("couponSlipForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (state.couponSlip.length < 2) {
        slipErr.textContent = "اختر مباراتين على الأقل قبل حفظ الكوبون.";
        slipErr.hidden = false;
        return;
      }
      const stake = validateStakeField();
      if (stake === null) {
        stakeInput.focus();
        return;
      }
      const comb = state.couponSlip.reduce((acc, b) => acc * Math.max(0.01, Math.min(0.99, b.probability / 100)), 1);
      const combPct = Number((comb * 100).toFixed(1));
      const fairOdds = Number((1 / comb).toFixed(2));
      const rawName = $("couponNameInput").value.trim();
      const coupon = {
        id: `cc-${Date.now()}`,
        name: rawName || `كوبون محاكاة #${state.customCoupons.length + 1}`,
        created_at: new Date().toISOString(),
        stake,
        combined_prob: combPct,
        fair_odds: fairOdds,
        status: "pending",
        net_points: 0,
        legs: state.couponSlip.map((l) => ({ ...l, hit: null, score: "" })),
      };
      autoGradeCustomCoupons();
      state.customCoupons.unshift(coupon);
      autoGradeCustomCoupons();
      writeJson(STORE.customCoupons, state.customCoupons);
      state.couponSlip = [];
      writeJson(STORE.couponSlip, []);
      $("couponNameInput").value = "";
      slipErr.hidden = true;
      updateBuilderBadge();
      renderBuilder();
      renderTopPicks();
      toast("تم حفظ الكوبون في سجل المحاكاة");
    });

    $("refreshLiveScoresBtn").addEventListener("click", () => syncLiveEspnScores(true));
    $("customCouponsList").addEventListener("click", (e) => {
      const del = e.target.closest("[data-cc-del]");
      if (del) {
        state.customCoupons = state.customCoupons.filter((x) => x.id !== del.dataset.ccDel);
        writeJson(STORE.customCoupons, state.customCoupons);
        renderBuilder();
        toast("تم حذف الكوبون");
      }
    });
    $("exportCustomCouponsBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ app: "kora-radar-coupons", version: 1, exported_at: new Date().toISOString(), coupons: state.customCoupons }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `kora-radar-custom-coupons-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
      toast("تم تصدير الكوبونات");
    });
    $("importCustomCouponsBtn").addEventListener("click", () => $("importCustomCouponsInput").click());
    $("importCustomCouponsInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || "{}"));
          const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.coupons) ? parsed.coupons : null);
          if (!arr) throw new Error("Invalid format");
          const byId = new Map(state.customCoupons.map((x) => [x.id, x]));
          arr.forEach((c) => { if (c && c.id && Array.isArray(c.legs)) byId.set(c.id, c); });
          state.customCoupons = [...byId.values()].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
          writeJson(STORE.customCoupons, state.customCoupons);
          renderBuilder();
          toast(`تم استيراد ${arr.length} كوبون بنجاح`);
        } catch { toast("ملف JSON غير صالح"); }
        e.target.value = "";
      };
      reader.readAsText(file);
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
      const sb = e.target.closest("[data-slip-match]");
      if (sb) { toggleSlipPick(sb.dataset.slipMatch, sb.dataset.slipKey); return; }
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
    $("matchModalBody").addEventListener("click", (e) => {
      const sb = e.target.closest("[data-slip-match]");
      if (sb) { toggleSlipPick(sb.dataset.slipMatch, sb.dataset.slipKey); return; }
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
        if (!$("matchModalBackdrop").hidden) closeModal();
        else if ($("sidebar").classList.contains("mobile-open")) closeMobileSidebar();
      }
    });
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
      renderMeta(); renderLeagueFilters(); renderMatches(); renderTopPicks(); renderCoupons(); renderBuilder(); renderMyPicks(); renderStats(); renderTrack(); renderFavorites();
      injectSportsEventsSchema(state.data.matches);
      const initialHash = (window.location.hash || "").replace("#", "");
      if (PAGES[initialHash] && initialHash !== "matches") switchView(initialHash, false);
      syncLiveEspnScores(false);
      setInterval(() => syncLiveEspnScores(false), 45000);
    } catch (e) {
      console.error(e);
      $("heroBento").hidden = true; $("viewMatches").hidden = true; $("loadErrorState").hidden = false;
      $("lastUpdatedText").textContent = "خطأ";
    }
  }

  init();
})();
