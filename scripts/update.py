#!/usr/bin/env python3
"""
Smart Football Match Probabilities Updater (Zero External Dependencies)
======================================================================
Reads FOOTBALL_API_KEY and GEMINI_API_KEY from environment variables (or .env),
fetches match data using a strict free-tier quota budget (100 req/day), computes
weighted statistical probabilities locally using a Poisson + recency engine,
optionally validates confidence and generates concise Arabic reasoning via ONE
batched Gemini Structured JSON call, and atomically overwrites:

    data/today_matches.json

Modes:
  - auto (default): Heavy fetch once per day (when missing/stale), Light score
                    update hourly during active hours, Quiet-hours skip overnight.
  - heavy         : Force full fetch (fixtures + last 10 form + H2H + Gemini).
  - light         : Fetch ONLY today's fixtures/scores (1 API call) & merge.
  - mock          : Generate realistic Arabic sample data for immediate UI preview.

Supported football providers (FOOTBALL_PROVIDER):
  - api-football  : API-Football v3 (api-sports.io) [default]
  - football-data : Football-Data.org v4 (drop-in adapter)
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------
ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_FILE = DATA_DIR / "today_matches.json"
LEARNING_FILE = DATA_DIR / "learning_state.json"
STANDINGS_FILE = DATA_DIR / "standings.json"
ELO_FILE = DATA_DIR / "elo_ratings.json"
ENV_FILE = ROOT_DIR / ".env"

STANDINGS_LEAGUES: List[Tuple[str, str]] = [
    ("eng.1", "الدوري الإنجليزي الممتاز"),
    ("esp.1", "الدوري الإسباني"),
    ("ksa.1", "دوري روشن السعودي"),
    ("alg.1", "الدوري الجزائري"),
    ("alg.2", "الدوري الجزائري القسم الثاني"),
    ("mar.1", "الدوري المغربي"),
    ("tun.1", "الرابطة التونسية المحترفة الأولى"),
    ("egy.1", "الدوري المصري"),
    ("ita.1", "الدوري الإيطالي"),
    ("ger.1", "الدوري الألماني"),
    ("fra.1", "الدوري الفرنسي"),
    ("ned.1", "الدوري الهولندي"),
    ("bel.1", "الدوري البلجيكي"),
    ("por.1", "الدوري البرتغالي"),
    ("tur.1", "الدوري التركي"),
]

# Verified 365Scores free public Arab leagues (native Arabic names, full tables, live stats)
ARAB_365_LEAGUES: List[Dict[str, Any]] = [
    {"slug": "alg.1", "comp_id": 560, "name_ar": "الدوري الجزائري", "name_en": "Algerian Ligue 1", "country": "Algeria", "priority": 10, "goal_factor": 0.87},
    {"slug": "alg.2", "comp_id": 5802, "name_ar": "الدوري الجزائري القسم الثاني", "name_en": "Algerian Ligue 2", "country": "Algeria", "priority": 12, "goal_factor": 0.85},
    {"slug": "mar.1", "comp_id": 557, "name_ar": "الدوري المغربي", "name_en": "Botola Pro", "country": "Morocco", "priority": 11, "goal_factor": 0.88},
    {"slug": "tun.1", "comp_id": 554, "name_ar": "الرابطة التونسية المحترفة الأولى", "name_en": "Tunisian Ligue 1", "country": "Tunisia", "priority": 11, "goal_factor": 0.86},
    {"slug": "egy.1", "comp_id": 552, "name_ar": "الدوري المصري", "name_en": "Egyptian Premier League", "country": "Egypt", "priority": 10, "goal_factor": 0.91},
]
ARAB_365_BY_COMP = {x["comp_id"]: x for x in ARAB_365_LEAGUES}
ARAB_365_BY_SLUG = {x["slug"]: x for x in ARAB_365_LEAGUES}

MIN_SAMPLES_FOR_CALIBRATION = 20
MAX_CALIBRATION_ADJ = 4  # Tighter gentle cap: max ±4% offset prevents lucky-day swings
CALIBRATION_DAMPING = 0.5  # Stronger damping against noise
MAX_LEARNING_IDS = 1200
DIXON_COLES_RHO = -0.14  # Stronger low-score correlation correction for realistic 0-0 / 1-0 / 0-1 mass

# League-specific scoring pace multipliers (grounded in multi-season averages)
LEAGUE_GOAL_FACTOR: Dict[str, float] = {
    "ned.1": 1.09,
    "ger.1": 1.07,
    "ksa.1": 1.06,
    "bel.1": 1.04,
    "eng.1": 1.03,
    "uefa.champions": 1.04,
    "uefa.europa": 1.02,
    "por.1": 1.00,
    "tur.1": 1.02,
    "esp.1": 0.99,
    "fra.1": 0.98,
    "ita.1": 0.95,
    "caf.confed": 0.88,
    "caf.champions": 0.86,
    "alg.1": 0.87,
    "alg.2": 0.85,
    "mar.1": 0.88,
    "tun.1": 0.86,
    "egy.1": 0.91,
}

DEFAULT_PROVIDER = "espn"  # Live current-season (2026-27) data, zero 2024 cutoff, no rate-limit cap
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"  # Fast (3.8s) active free-tier model supporting responseSchema
GEMINI_FALLBACK_MODEL = "gemini-3.1-flash-lite"  # Backup model when primary hits transient 503/429
API_FOOTBALL_MIN_INTERVAL = 6.5  # Free plan limit is 10 req/min; 6.5s spacing keeps runs at ~9 req/min
RECENCY_WEIGHTS = [1.5, 1.3, 1.1, 0.9, 0.7]  # Fallback when kickoff timestamp missing
MAX_GOALS_MATRIX = 9  # 0..8 goals inclusive for 9x9 Gamma-Poisson + Dixon-Coles matrix
TIME_DECAY_XI = 0.0085  # Dixon-Coles exponential time decay (~81-day half-life)
DEFAULT_LOGIT_TEMP = 1.06  # Mild Platt-style temperature scaling preventing overconfident tails
QUIET_HOURS_UTC = set(range(2, 8))  # 02:00..07:59 UTC
H2H_STALE_DAYS = 730  # 2 years
CONGESTION_DAYS = 3  # < 3 days since last match triggers alert
MAX_RECENT_EVALUATIONS = 20
MAX_EVALUATED_IDS = 150

# Exact API-Football league IDs -> (priority, Arabic name)
# Matching by ID prevents minor leagues (e.g. Kenya/Hong-Kong "Premier League")
# from outranking top European/Arab leagues.
LEAGUE_PRIORITY_BY_ID: Dict[int, Tuple[int, str]] = {
    2: (1, "دوري أبطال أوروبا"),
    3: (2, "الدوري الأوروبي"),
    848: (3, "دوري المؤتمر الأوروبي"),
    39: (4, "الدوري الإنجليزي الممتاز"),
    140: (5, "الدوري الإسباني"),
    135: (6, "الدوري الإيطالي"),
    78: (7, "الدوري الألماني"),
    61: (8, "الدوري الفرنسي"),
    307: (9, "دوري روشن السعودي"),
    233: (10, "الدوري المصري الممتاز"),
    200: (11, "البطولة المغربية"),
    12: (12, "دوري أبطال أفريقيا"),
    20: (13, "كأس الكونفيدرالية الأفريقية"),
    17: (14, "دوري أبطال آسيا للنخبة"),
    88: (15, "الدوري الهولندي"),
    94: (16, "الدوري البرتغالي"),
    203: (17, "الدوري التركي"),
    45: (18, "كأس الاتحاد الإنجليزي"),
    143: (19, "كأس ملك إسبانيا"),
    137: (20, "كأس إيطاليا"),
    40: (21, "دوري البطولة الإنجليزية"),
    141: (22, "دوري الدرجة الثانية الإسباني"),
    136: (23, "دوري الدرجة الثانية الإيطالي"),
    79: (24, "دوري الدرجة الثانية الألماني"),
    186: (25, "الدوري الجزائري"),
    202: (26, "الدوري التونسي"),
}

# Exact fallback map (used when provider is football-data.org or league ID missing)
LEAGUE_PRIORITY: Dict[str, Tuple[int, str]] = {
    "UEFA Champions League": (1, "دوري أبطال أوروبا"),
    "UEFA Europa League": (2, "الدوري الأوروبي"),
    "UEFA Europa Conference League": (3, "دوري المؤتمر الأوروبي"),
    "Premier League": (4, "الدوري الإنجليزي الممتاز"),
    "La Liga": (5, "الدوري الإسباني"),
    "Primera Division": (5, "الدوري الإسباني"),
    "Serie A": (6, "الدوري الإيطالي"),
    "Bundesliga": (7, "الدوري الألماني"),
    "Ligue 1": (8, "الدوري الفرنسي"),
    "Saudi Pro League": (9, "دوري روشن السعودي"),
    "Egyptian Premier League": (10, "الدوري المصري الممتاز"),
    "Botola Pro": (11, "البطولة المغربية"),
    "CAF Champions League": (12, "دوري أبطال أفريقيا"),
    "Eredivisie": (15, "الدوري الهولندي"),
    "Primeira Liga": (16, "الدوري البرتغالي"),
    "Super Lig": (17, "الدوري التركي"),
    "FA Cup": (18, "كأس الاتحاد الإنجليزي"),
    "Copa del Rey": (19, "كأس ملك إسبانيا"),
    "Coppa Italia": (20, "كأس إيطاليا"),
}

MAJOR_LEAGUE_COUNTRIES: Dict[str, set[str]] = {
    "Premier League": {"England"},
    "La Liga": {"Spain"},
    "Primera Division": {"Spain"},
    "Serie A": {"Italy"},
    "Bundesliga": {"Germany"},
    "Ligue 1": {"France"},
    "Saudi Pro League": {"Saudi-Arabia", "Saudi Arabia"},
    "Pro League": {"Saudi-Arabia", "Saudi Arabia"},
    "Egyptian Premier League": {"Egypt"},
    "Botola Pro": {"Morocco"},
    "Eredivisie": {"Netherlands"},
    "Primeira Liga": {"Portugal"},
    "Super Lig": {"Turkey"},
}

# ESPN public league slugs -> (priority, Arabic display name)
ESPN_LEAGUES: List[Tuple[str, int, str]] = [
    ("uefa.champions", 1, "دوري أبطال أوروبا"),
    ("uefa.europa", 2, "الدوري الأوروبي"),
    ("uefa.europa.conf", 3, "دوري المؤتمر الأوروبي"),
    ("eng.1", 4, "الدوري الإنجليزي الممتاز"),
    ("esp.1", 5, "الدوري الإسباني"),
    ("ita.1", 6, "الدوري الإيطالي"),
    ("ger.1", 7, "الدوري الألماني"),
    ("fra.1", 8, "الدوري الفرنسي"),
    ("ksa.1", 9, "دوري روشن السعودي"),
    ("caf.champions", 10, "دوري أبطال أفريقيا"),
    ("caf.confed", 11, "كأس الكونفيدرالية الأفريقية"),
    ("afc.champions", 12, "دوري أبطال آسيا للنخبة"),
    ("ned.1", 13, "الدوري الهولندي"),
    ("bel.1", 14, "الدوري البلجيكي"),
    ("por.1", 16, "الدوري البرتغالي"),
    ("tur.1", 17, "الدوري التركي"),
    ("eng.fa", 18, "كأس الاتحاد الإنجليزي"),
    ("esp.copa_del_rey", 19, "كأس ملك إسبانيا"),
    ("ita.coppa_italia", 20, "كأس إيطاليا"),
]

# Friendly Arabic display names for popular clubs (fallback: original API name)
TEAM_NAME_AR: Dict[str, str] = {
    "Arsenal": "أرسنال",
    "Liverpool": "ليفربول",
    "Manchester City": "مانشستر سيتي",
    "Manchester United": "مانشستر يونايتد",
    "Chelsea": "تشيلسي",
    "Tottenham": "توتنهام",
    "Tottenham Hotspur": "توتنهام",
    "Newcastle": "نيوكاسل",
    "Newcastle United": "نيوكاسل",
    "Aston Villa": "أستون فيلا",
    "Brighton": "برايتون",
    "Brighton & Hove Albion": "برايتون",
    "Ipswich Town": "إيبسويتش تاون",
    "Nottingham Forest": "نوتنغهام فورست",
    "Everton": "إيفرتون",
    "Crystal Palace": "كريستال بالاس",
    "Sunderland": "سندرلاند",
    "AFC Bournemouth": "بورنموث",
    "Leeds United": "ليدز يونايتد",
    "Fulham": "فولهام",
    "Brentford": "برينتفورد",
    "Wolverhampton Wanderers": "وولفرهامبتون",
    "West Ham": "وست هام",
    "West Ham United": "وست هام",
    "Real Madrid": "ريال مدريد",
    "Barcelona": "برشلونة",
    "Atletico Madrid": "أتلتيكو مدريد",
    "Atlético Madrid": "أتلتيكو مدريد",
    "Celta Vigo": "سيلتا فيغو",
    "Rayo Vallecano": "رايو فاليكانو",
    "Malaga": "ملقا",
    "Málaga": "ملقا",
    "Alaves": "ألافيس",
    "Alavés": "ألافيس",
    "Elche": "إلتشي",
    "Getafe": "خيتافي",
    "Levante": "ليفانتي",
    "Valencia": "فالنسيا",
    "Osasuna": "أوساسونا",
    "Girona": "جيرونا",
    "Sevilla": "إشبيلية",
    "Real Sociedad": "ريال سوسيداد",
    "Athletic Club": "أتلتيك بلباو",
    "Villarreal": "فياريال",
    "Real Betis": "ريال بيتيس",
    "Inter": "إنتر ميلان",
    "Inter Milan": "إنتر ميلان",
    "Internazionale": "إنتر ميلان",
    "AC Milan": "ميلان",
    "Milan": "ميلان",
    "Juventus": "يوفنتوس",
    "Napoli": "نابولي",
    "Roma": "روما",
    "AS Roma": "روما",
    "Lazio": "لاتسيو",
    "Atalanta": "أتالانتا",
    "Fiorentina": "فيورنتينا",
    "Bologna": "بولونيا",
    "Torino": "تورينو",
    "Como": "كومو",
    "Parma": "بارما",
    "Genoa": "جنوى",
    "Udinese": "أودينيزي",
    "Sassuolo": "ساسولو",
    "Bayern Munich": "بايرن ميونخ",
    "Borussia Dortmund": "بوروسيا دورتموند",
    "Bayer Leverkusen": "باير ليفركوزن",
    "RB Leipzig": "لايبزيغ",
    "Eintracht Frankfurt": "آينتراخت فرانكفورت",
    "VfB Stuttgart": "شتوتغارت",
    "SC Freiburg": "فرايبورغ",
    "Werder Bremen": "فيردر بريمن",
    "Borussia Mönchengladbach": "بوروسيا مونشنغلادباخ",
    "TSG Hoffenheim": "هوفنهايم",
    "VfL Wolfsburg": "فولفسبورغ",
    "FC Augsburg": "أوغسبورغ",
    "Mainz": "ماينز",
    "Union Berlin": "يونيون برلين",
    "Feyenoord Rotterdam": "فينورد",
    "PSV Eindhoven": "آيندهوفن",
    "Ajax Amsterdam": "أياكس",
    "AZ Alkmaar": "ألكمار",
    "FC Twente": "تفينتي",
    "FC Utrecht": "أوتريخت",
    "NEC Nijmegen": "إن إي سي نيميغن",
    "ADO Den Haag": "أدو دين هاغ",
    "SC Cambuur": "كامبور",
    "FC Groningen": "غرونينغن",
    "Go Ahead Eagles": "غو أهيد إيغلز",
    "PEC Zwolle": "زفوله",
    "Heerenveen": "هيرنفين",
    "SC Heerenveen": "هيرنفين",
    "Sparta Rotterdam": "سبارتا روتردام",
    "Willem II": "فيلم 2",
    "Standard Liege": "ستاندار لييج",
    "Standard Liège": "ستاندار لييج",
    "Anderlecht": "أندرلخت",
    "RSC Anderlecht": "أندرلخت",
    "Sint-Truidense": "سينت ترويدن",
    "KV Kortrijk": "كورتريك",
    "Union St.-Gilloise": "يونيون سانت جيلواز",
    "Union Saint-Gilloise": "يونيون سانت جيلواز",
    "Club Brugge": "كلوب بروج",
    "KVC Westerlo": "فيسترلو",
    "KAA Gent": "جينت",
    "KRC Genk": "جينك",
    "Genk": "جينك",
    "Royal Antwerp": "رويال أنتويرب",
    "Charleroi": "شارلروا",
    "Sporting Charleroi": "شارلروا",
    "Cercle Brugge": "سيركل بروج",
    "KV Mechelen": "ميخيلين",
    "OH Leuven": "لوفين",
    "Cagliari": "كالياري",
    "Venezia": "فينيتسيا",
    "Monza": "مونزا",
    "Deportivo": "ديبورتيفو",
    "Deportivo La Coruña": "ديبورتيفو لا كورونيا",
    "Augsburg": "أوغسبورغ",
    "Mainz 05": "ماينز",
    "Freiburg": "فرايبورغ",
    "Heidenheim": "هايدنهايم",
    "St. Pauli": "سانت باولي",
    "Holstein Kiel": "هولشتاين كيل",
    "Bochum": "بوخوم",
    "Sporting CP": "سبورتينغ لشبونة",
    "SL Benfica": "بنفيكا",
    "FC Porto": "بورتو",
    "SC Braga": "سبورتينغ براغا",
    "Galatasaray": "غلطة سراي",
    "Fenerbahce": "فنربخشة",
    "Fenerbahçe": "فنربخشة",
    "Besiktas": "بشكتاش",
    "Beşiktaş": "بشكتاش",
    "Trabzonspor": "طرابزون سبور",
    "Paris Saint Germain": "باريس سان جيرمان",
    "Paris Saint-Germain": "باريس سان جيرمان",
    "PSG": "باريس سان جيرمان",
    "Marseille": "مارسيليا",
    "Lyon": "ليون",
    "Monaco": "موناكو",
    "AS Monaco": "موناكو",
    "Lille": "ليل",
    "Al-Hilal": "الهلال",
    "Al Hilal": "الهلال",
    "Al-Nassr": "النصر",
    "Al Nassr": "النصر",
    "Al-Ittihad": "الاتحاد",
    "Al Ittihad": "الاتحاد",
    "Al-Ahli": "الأهلي",
    "Al Ahli": "الأهلي",
    "Al-Shabab": "الشباب",
    "Al-Qadisiyah": "القادسية",
    "Al Ahly": "الأهلي المصري",
    "Zamalek": "الزمالك",
    "Pyramids": "بيراميدز",
    "Pyramids FC": "بيراميدز",
    "Raja Casablanca": "الرجاء البيضاوي",
    "Wydad Casablanca": "الوداد البيضاوي",
    "RS Berkane": "نهضة بركان",
    "AS FAR": "الجيش الملكي",
    "USM Alger": "اتحاد العاصمة",
    "CR Belouizdad": "شباب بلوزداد",
    "MC Alger": "مولودية الجزائر",
    "JS Kabylie": "شبيبة القبائل",
    "Club Sportif Sfaxien": "النادي الصفاقسي",
    "Espérance de Tunis": "الترجي التونسي",
    "Esperance de Tunis": "الترجي التونسي",
    "Etoile du Sahel": "النجم الساحلي",
    "Club Africain": "النادي الإفريقي",
    "Réal Bamako": "ريال باماكو",
    "Associação Black Bulls": "بلاك بولز",
    "Colombe Sportiv Du Dja Et Lobo": "كولومب سبورتيف",
    "Wiliete SC": "ويليتي",
    "Al Riyadh": "الرياض",
    "Al-Riyadh": "الرياض",
    "Al Ittihad": "الاتحاد",
    "Al Shabab": "الشباب",
    "Al Hilal": "الهلال",
    "Al Nassr": "النصر",
    "Al Ahli Saudi": "الأهلي السعودي",
    "Al Taawoun": "التعاون",
    "Al Ettifaq": "الاتفاق",
    "Al Fateh": "الفتح",
    "Al Fayha": "الفيحاء",
    "Al Khaleej": "الخليج",
    "Al Raed": "الرائد",
    "Damac": "ضمك",
    "Al Wehda": "الوحدة",
    "Al Okhdood": "الأخدود",
    "Al Kholood": "الخلود",
    "Al Orobah": "العروبة",
    "Ajax": "أياكس",
    "PSV": "آيندهوفن",
    "Feyenoord": "فينورد",
    "Benfica": "بنفيكا",
    "Porto": "بورتو",
    "Orlando Pirates": "أورلاندو بايرتس",
    "FC Nouadhibou": "نواذيبو",
    "Nouadhibou": "نواذيبو",
}

MARKET_META: Dict[str, Dict[str, str]] = {
    "double_chance_1x": {
        "label_ar": "فرصة مزدوجة: فوز المضيف أو تعادل (1X)",
        "short_ar": "1X فرصة مزدوجة",
        "category": "double_chance",
    },
    "double_chance_x2": {
        "label_ar": "فرصة مزدوجة: تعادل أو فوز الضيف (X2)",
        "short_ar": "X2 فرصة مزدوجة",
        "category": "double_chance",
    },
    "over_15": {
        "label_ar": "أكثر من 1.5 هدف (+1.5)",
        "short_ar": "أكثر من 1.5 هدف",
        "category": "over_15",
    },
    "over_25": {
        "label_ar": "أكثر من 2.5 هدف (+2.5)",
        "short_ar": "أكثر من 2.5 هدف",
        "category": "goals",
    },
    "under_35": {
        "label_ar": "أقل من 3.5 هدف (-3.5)",
        "short_ar": "أقل من 3.5 هدف",
        "category": "goals",
    },
    "btts_yes": {
        "label_ar": "كلا الفريقين يسجل: نعم",
        "short_ar": "كلاهما يسجل (نعم)",
        "category": "btts",
    },
    "btts_no": {
        "label_ar": "كلا الفريقين يسجل: لا",
        "short_ar": "كلاهما يسجل (لا)",
        "category": "btts",
    },
    "home_win": {
        "label_ar": "فوز صاحب الأرض (1)",
        "short_ar": "فوز المضيف (1)",
        "category": "result",
    },
    "draw": {
        "label_ar": "التعادل (X)",
        "short_ar": "التعادل (X)",
        "category": "result",
    },
    "away_win": {
        "label_ar": "فوز الضيف (2)",
        "short_ar": "فوز الضيف (2)",
        "category": "result",
    },
    "corners_over_75": {
        "label_ar": "أكثر من 7.5 ركنية",
        "short_ar": "+7.5 ركنية",
        "category": "corners",
    },
    "corners_over_85": {
        "label_ar": "أكثر من 8.5 ركنية",
        "short_ar": "+8.5 ركنية",
        "category": "corners",
    },
    "corners_over_95": {
        "label_ar": "أكثر من 9.5 ركنية",
        "short_ar": "+9.5 ركنية",
        "category": "corners",
    },
    "cards_over_25": {
        "label_ar": "أكثر من 2.5 بطاقة صفراء",
        "short_ar": "+2.5 بطاقة",
        "category": "cards",
    },
    "cards_over_35": {
        "label_ar": "أكثر من 3.5 بطاقة صفراء",
        "short_ar": "+3.5 بطاقة",
        "category": "cards",
    },
    "cards_over_45": {
        "label_ar": "أكثر من 4.5 بطاقة صفراء",
        "short_ar": "+4.5 بطاقة",
        "category": "cards",
    },
    "ht_over_05": {
        "label_ar": "هدف في الشوط الأول (+0.5 HT)",
        "short_ar": "هدف شوط أول",
        "category": "goals",
    },
}


# ---------------------------------------------------------------------------
# Environment & Utility Helpers
# ---------------------------------------------------------------------------
def load_dotenv_file(path: Path) -> None:
    """Tiny .env loader that preserves already-set environment variables."""
    if not path.exists():
        return
    try:
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError as exc:
        print(f"[warn] Could not read .env file: {exc}", file=sys.stderr)


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso_utc(ts: Optional[dt.datetime] = None) -> str:
    return (ts or utc_now()).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(date_str: Optional[str]) -> Optional[dt.datetime]:
    if not date_str:
        return None
    s = date_str.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        parsed = dt.datetime.fromisoformat(s)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(dt.timezone.utc)
    except ValueError:
        try:
            return dt.datetime.strptime(s[:10], "%Y-%m-%d").replace(tzinfo=dt.timezone.utc)
        except ValueError:
            return None


def normalize_utc_iso(date_str: Optional[str]) -> Optional[str]:
    """Normalize any ISO 8601 timestamp (offset, naive, or Z) strictly to UTC ISO 8601 (YYYY-MM-DDTHH:MM:SSZ)."""
    parsed = parse_iso(date_str)
    if not parsed:
        return None
    return iso_utc(parsed)


def translate_team(name: str) -> str:
    return TEAM_NAME_AR.get(name, name)


def translate_league(name: str, country: str = "", league_id: Optional[int] = None) -> Tuple[int, str]:
    if league_id is not None and league_id in LEAGUE_PRIORITY_BY_ID:
        return LEAGUE_PRIORITY_BY_ID[league_id]
    if name in LEAGUE_PRIORITY:
        allowed_countries = MAJOR_LEAGUE_COUNTRIES.get(name)
        if not allowed_countries or not country or country in allowed_countries:
            return LEAGUE_PRIORITY[name]
    if name == "Pro League" and country in MAJOR_LEAGUE_COUNTRIES["Pro League"]:
        return (9, "دوري روشن السعودي")
    return (50, f"{name} ({country})" if country and country != "World" and name in MAJOR_LEAGUE_COUNTRIES else name)


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def poisson_pmf(lam: float, k: int) -> float:
    if lam <= 0:
        return 1.0 if k == 0 else 0.0
    return math.exp(-lam) * (lam ** k) / math.factorial(k)


def poisson_sf_ge(lam: float, threshold: float) -> float:
    """Probability that a Poisson(lam) count is strictly greater than threshold (e.g., >8.5 means >=9)."""
    k_min = int(math.floor(threshold)) + 1
    if lam <= 0:
        return 0.0
    cdf = sum(poisson_pmf(lam, k) for k in range(k_min))
    return clamp(1.0 - cdf, 0.01, 0.99)


def parse_stat_num(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(str(val).strip().replace(",", ""))
    except ValueError:
        return None


def american_odds_to_implied(odds: Any) -> Optional[float]:
    """Convert American moneyline odds (e.g. -120, +240) to raw implied probability."""
    if odds is None or odds == "":
        return None
    try:
        val = float(str(odds).strip().replace("+", ""))
    except ValueError:
        return None
    if val == 0:
        return None
    if val > 0:
        return 100.0 / (val + 100.0)
    return abs(val) / (abs(val) + 100.0)


def logit_prob(p: float) -> float:
    pc = clamp(p, 0.015, 0.985)
    return math.log(pc / (1.0 - pc))


def sigmoid(z: float) -> float:
    zc = clamp(z, -12.0, 12.0)
    return 1.0 / (1.0 + math.exp(-zc))


def log_odds_pool(p_model: float, p_market: float, w_model: float) -> float:
    """Ranjan & Gneiting (2010) log-odds opinion pool: outperforms linear blending in Brier & Log-Loss."""
    w_m = clamp(w_model, 0.50, 0.88)
    return sigmoid(w_m * logit_prob(p_model) + (1.0 - w_m) * logit_prob(p_market))


def apply_temperature_scaling(p: float, temperature: float = DEFAULT_LOGIT_TEMP) -> float:
    """Platt-style temperature scaling in logit space to optimize Log-Loss calibration."""
    t = clamp(float(temperature or 1.0), 0.85, 1.35)
    return sigmoid(logit_prob(p) / t)


def build_gamma_poisson_dc_matrix(
    lam_home: float,
    lam_away: float,
    rho: float = DIXON_COLES_RHO,
    max_g: int = MAX_GOALS_MATRIX,
) -> List[List[float]]:
    """9x9 Negative-Binomial-like Gamma-Poisson mixture with Dixon-Coles low-score correlation."""
    quad = [(0.82, 0.22), (1.00, 0.56), (1.18, 0.22)]
    mat = [[0.0] * max_g for _ in range(max_g)]
    for mult, wt in quad:
        lh = lam_home * mult
        la = lam_away * mult
        p_h = [poisson_pmf(lh, i) for i in range(max_g)]
        p_a = [poisson_pmf(la, j) for j in range(max_g)]
        for i in range(max_g):
            for j in range(max_g):
                mat[i][j] += wt * p_h[i] * p_a[j] * dixon_coles_tau(i, j, lh, la, rho)
    mass = sum(sum(r) for r in mat) or 1.0
    return [[v / mass for v in r] for r in mat]


def fit_league_dc_mle(
    completed_matches: List[Dict[str, Any]],
    ref_date: dt.datetime,
    xi: float = TIME_DECAY_XI,
    l2: float = 6.0,
    iters: int = 24,
) -> Optional[Dict[str, Any]]:
    """Ridge-regularized Maher/Dixon-Coles Poisson GLM solver across a league's completed matches."""
    parsed = []
    for m in completed_matches:
        sc = m.get("score") or {}
        if sc.get("home") is None or sc.get("away") is None:
            continue
        kdt = parse_iso(m.get("kickoff")) or ref_date
        age_days = max(0.0, (ref_date - kdt).total_seconds() / 86400.0)
        w = math.exp(-xi * age_days)
        parsed.append((int(m["home"]["id"]), int(m["away"]["id"]), int(sc["home"]), int(sc["away"]), w))
    teams = sorted({x[0] for x in parsed} | {x[1] for x in parsed})
    if len(teams) < 4 or len(parsed) < 16:
        return None
    total_g = sum(x[2] + x[3] for x in parsed)
    mu = math.log(max(0.45, total_g / (2.0 * len(parsed))))
    att = {t: 0.0 for t in teams}
    defn = {t: 0.0 for t in teams}
    h_adv = 0.14
    for _ in range(iters):
        for t in teams:
            num, den = l2, l2
            for hid, aid, hg, ag, w in parsed:
                if hid == t:
                    num += w * hg
                    den += w * math.exp(clamp(mu + h_adv + att[t] + defn[aid], -2.0, 2.0))
                elif aid == t:
                    num += w * ag
                    den += w * math.exp(clamp(mu + att[t] + defn[hid], -2.0, 2.0))
            att[t] = clamp(0.5 * math.log(max(num, 1e-4) / max(den, 1e-4)) + 0.5 * att[t], -0.9, 0.9)
        for t in teams:
            num, den = l2, l2
            for hid, aid, hg, ag, w in parsed:
                if hid == t:
                    num += w * ag
                    den += w * math.exp(clamp(mu + att[aid] + defn[t], -2.0, 2.0))
                elif aid == t:
                    num += w * hg
                    den += w * math.exp(clamp(mu + h_adv + att[hid] + defn[t], -2.0, 2.0))
            defn[t] = clamp(0.5 * math.log(max(num, 1e-4) / max(den, 1e-4)) + 0.5 * defn[t], -0.9, 0.9)
        ma = sum(att.values()) / len(teams)
        md = sum(defn.values()) / len(teams)
        att = {t: v - ma for t, v in att.items()}
        defn = {t: v - md for t, v in defn.items()}
        num_h = sum(w * hg for _, _, hg, _, w in parsed)
        den_h = sum(w * math.exp(clamp(mu + att[hid] + defn[aid], -2.0, 2.0)) for hid, aid, _, _, w in parsed)
        if den_h > 0:
            h_adv = clamp(0.5 * math.log(max(num_h, 1e-4) / max(den_h, 1e-4)) + 0.5 * h_adv, 0.02, 0.36)
    best_rho, best_ll = DIXON_COLES_RHO, -1e18
    for r_i in range(-18, 4, 2):
        rho = r_i / 100.0
        ll = 0.0
        for hid, aid, hg, ag, w in parsed:
            lh = math.exp(clamp(mu + h_adv + att[hid] + defn[aid], -2.0, 1.6))
            la = math.exp(clamp(mu + att[aid] + defn[hid], -2.0, 1.6))
            ll += w * math.log(max(1e-6, dixon_coles_tau(hg, ag, lh, la, rho)))
        if ll > best_ll:
            best_ll, best_rho = ll, rho
    return {"mu": mu, "h_adv": h_adv, "att": att, "def": defn, "rho": best_rho, "sample": len(parsed)}


def dixon_coles_tau(i: int, j: int, lam_h: float, lam_a: float, rho: float = DIXON_COLES_RHO) -> float:
    """Dixon-Coles (1997) adjustment factor for low-scoring football scorelines."""
    if i == 0 and j == 0:
        return max(0.05, 1.0 - lam_h * lam_a * rho)
    if i == 0 and j == 1:
        return max(0.05, 1.0 + lam_h * rho)
    if i == 1 and j == 0:
        return max(0.05, 1.0 + lam_a * rho)
    if i == 1 and j == 1:
        return max(0.05, 1.0 - rho)
    return 1.0


def extract_market_consensus(summary: Dict[str, Any]) -> Dict[str, Any]:
    """Extract vig-free fair market implied probabilities from ESPN summary pickcenter/odds."""
    entries = summary.get("pickcenter") or summary.get("odds") or []
    if not entries:
        return {"available": False}
    pc = entries[0] or {}
    p_h = american_odds_to_implied((pc.get("homeTeamOdds") or {}).get("moneyLine"))
    p_d = american_odds_to_implied((pc.get("drawOdds") or {}).get("moneyLine"))
    p_a = american_odds_to_implied((pc.get("awayTeamOdds") or {}).get("moneyLine"))
    out: Dict[str, Any] = {
        "available": False,
        "provider": ((pc.get("provider") or {}).get("name") or "Market"),
    }
    if p_h and p_d and p_a and (p_h + p_d + p_a) > 0:
        s = p_h + p_d + p_a
        out["available"] = True
        out["home_pct"] = round((p_h / s) * 100.0, 1)
        out["draw_pct"] = round((p_d / s) * 100.0, 1)
        out["away_pct"] = round((p_a / s) * 100.0, 1)
    ou_line = parse_stat_num(pc.get("overUnder"))
    p_over = american_odds_to_implied(pc.get("overOdds"))
    p_under = american_odds_to_implied(pc.get("underOdds"))
    if ou_line is not None and p_over and p_under and (p_over + p_under) > 0:
        os_ = p_over + p_under
        out["available"] = True
        out["over_under_line"] = ou_line
        out["over_pct"] = round((p_over / os_) * 100.0, 1)
        out["under_pct"] = round((p_under / os_) * 100.0, 1)
    return out


def extract_standings_snapshot(summary: Dict[str, Any], home_name: str, away_name: str) -> Dict[str, Any]:
    """Extract league table rank, points, PPG, and GD for both teams from ESPN summary standings."""
    groups = (summary.get("standings") or {}).get("groups") or []
    entries = []
    for g in groups:
        entries.extend((g.get("standings") or {}).get("entries") or [])
    if not entries:
        return {"available": False}

    def match_team(target: str) -> Optional[Dict[str, Any]]:
        tl = (target or "").strip().lower()
        if not tl:
            return None
        for e in entries:
            t_raw = e.get("team")
            t_name = t_raw.get("displayName", "") if isinstance(t_raw, dict) else str(t_raw or "")
            nl = t_name.strip().lower()
            if nl == tl or (tl in nl and len(tl) >= 4) or (nl in tl and len(nl) >= 4):
                st = {x.get("name"): x.get("value") for x in (e.get("stats") or []) if x.get("name")}
                gp = int(st.get("gamesPlayed") or 0)
                pts = int(st.get("points") or 0)
                return {
                    "rank": int(st.get("rank") or 0),
                    "points": pts,
                    "gp": gp,
                    "wins": int(st.get("wins") or 0),
                    "draws": int(st.get("ties") or 0),
                    "losses": int(st.get("losses") or 0),
                    "gd": int(st.get("pointDifferential") or 0),
                    "ppg": round(pts / gp, 2) if gp > 0 else 0.0,
                }
        return None

    hs = match_team(home_name)
    as_ = match_team(away_name)
    if not hs or not as_:
        return {"available": False}
    return {
        "available": True,
        "home": hs,
        "away": as_,
        "team_count": len(entries),
        "rank_gap": as_["rank"] - hs["rank"],  # positive = home is higher ranked
    }


def extract_lineups_snapshot(summary: Dict[str, Any], home_id: int, away_id: int) -> Dict[str, Any]:
    """Extract confirmed starting XI formations & counts when announced (~1h pre-kickoff)."""
    rosters = summary.get("rosters") or []
    out: Dict[str, Any] = {"confirmed": False, "home_starters": 0, "away_starters": 0, "home_formation": None, "away_formation": None}
    for r in rosters:
        tid = int((r.get("team") or {}).get("id") or 0)
        is_home = (tid == int(home_id)) or (str(r.get("homeAway") or "").lower() == "home")
        players = r.get("roster") or []
        starters = [p for p in players if p.get("starter")]
        names = [((p.get("athlete") or {}).get("shortName") or (p.get("athlete") or {}).get("displayName") or "") for p in starters[:5]]
        names = [n for n in names if n]
        if is_home:
            out["home_starters"] = len(starters)
            out["home_formation"] = r.get("formation")
            if names:
                out["home_key_players"] = names
        else:
            out["away_starters"] = len(starters)
            out["away_formation"] = r.get("formation")
            if names:
                out["away_key_players"] = names
    out["confirmed"] = out["home_starters"] >= 9 and out["away_starters"] >= 9
    return out


def extract_injuries_and_officials(summary: Dict[str, Any], home_id: int, away_id: int) -> Dict[str, Any]:
    """Extract injuries/absences and referee/venue metadata when published by ESPN."""
    gi = summary.get("gameInfo") or {}
    officials = gi.get("officials") or []
    referee = None
    for off in officials:
        nm = (off.get("displayName") or off.get("fullName") or "").strip()
        if nm:
            referee = nm
            break
    venue_name = ((gi.get("venue") or {}).get("fullName") or "").strip() or None

    raw_inj = summary.get("injuries") or []
    home_inj: List[str] = []
    away_inj: List[str] = []
    for grp in raw_inj:
        tid = int((grp.get("team") or {}).get("id") or 0)
        is_home = tid == int(home_id)
        for item in (grp.get("injuries") or []):
            ath = (item.get("athlete") or {})
            nm = (ath.get("shortName") or ath.get("displayName") or "").strip()
            st = (item.get("status") or "").strip()
            if not nm:
                continue
            label = f"{nm} ({st})" if st else nm
            if is_home:
                home_inj.append(label)
            else:
                away_inj.append(label)

    return {
        "available": bool(home_inj or away_inj),
        "home": home_inj[:6],
        "away": away_inj[:6],
        "referee": referee,
        "venue": venue_name,
    }


def merge_market_line_movement(prev_mc: Optional[Dict[str, Any]], curr_mc: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Preserve opening vig-free odds across hourly refreshes and compute line movement signals."""
    if not curr_mc or not curr_mc.get("available"):
        return prev_mc or {"available": False}
    out = dict(curr_mc)
    base = prev_mc if (prev_mc and prev_mc.get("available")) else {}

    for key in ("home", "draw", "away", "over"):
        cur_v = out.get(f"{key}_pct")
        op_key = f"opening_{key}_pct"
        mv_key = f"move_{key}_pct"
        if cur_v is not None:
            op_v = base.get(op_key, base.get(f"{key}_pct", cur_v))
            out[op_key] = round(float(op_v), 1)
            out[mv_key] = round(float(cur_v) - float(op_v), 1)

    mh = float(out.get("move_home_pct") or 0.0)
    md = float(out.get("move_draw_pct") or 0.0)
    ma = float(out.get("move_away_pct") or 0.0)
    sig = None
    if abs(mh) >= 2.5 and abs(mh) >= abs(ma):
        sig = f"تحرك لصالح المستضيف ({mh:+.1f}%)" if mh > 0 else f"تراجع ثقة السوق في المستضيف ({mh:+.1f}%)"
    elif abs(ma) >= 2.5:
        sig = f"تحرك لصالح الضيف ({ma:+.1f}%)" if ma > 0 else f"تراجع ثقة السوق في الضيف ({ma:+.1f}%)"
    elif abs(md) >= 2.5:
        sig = f"تحرك على احتمال التعادل ({md:+.1f}%)"
    out["movement_signal_ar"] = sig
    out["has_movement"] = bool(sig or abs(float(out.get("move_over_pct") or 0.0)) >= 2.5)
    return out


def compute_team_sos(
    recent_matches: List[Dict[str, Any]],
    team_id: int,
    league_table: Optional[Dict[str, Any]],
    limit: int = 6,
) -> Dict[str, Any]:
    """Compute Strength of Schedule from full league table PPG for recent opponents."""
    if not league_table or not league_table.get("by_id"):
        return {"available": False, "avg_opp_ppg": None, "multiplier": 1.0, "label_ar": "غير متاح"}
    by_id = league_table["by_id"]
    by_name = league_table.get("by_name") or {}
    lg_avg = float(league_table.get("avg_ppg") or 1.35)
    opps: List[float] = []
    for m in recent_matches[:limit]:
        h_obj = m.get("home") or {}
        a_obj = m.get("away") or {}
        opp = a_obj if int(h_obj.get("id") or 0) == int(team_id) else h_obj
        opp_id = int(opp.get("id") or 0)
        entry = by_id.get(opp_id)
        if not entry:
            nm = str(opp.get("name") or "").strip().lower()
            entry = by_name.get(nm)
        opps.append(float(entry["ppg"]) if entry else lg_avg)
    if not opps:
        return {"available": False, "avg_opp_ppg": None, "multiplier": 1.0, "label_ar": "غير متاح"}
    avg_opp = sum(opps) / len(opps)
    diff = clamp(avg_opp - lg_avg, -0.8, 0.8)
    mult = round(clamp(1.0 + diff * 0.11, 0.91, 1.09), 3)
    if diff >= 0.18:
        lbl = "جدول صعب"
    elif diff <= -0.18:
        lbl = "جدول أسهل نسبياً"
    else:
        lbl = "جدول متوازن"
    return {
        "available": True,
        "sample": len(opps),
        "avg_opp_ppg": round(avg_opp, 2),
        "league_avg_ppg": round(lg_avg, 2),
        "multiplier": mult,
        "label_ar": lbl,
    }


def http_get_json(url: str, headers: Dict[str, str], timeout: int = 20) -> Tuple[Dict[str, Any], Dict[str, str]]:
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        resp_headers = {k.lower(): v for k, v in resp.headers.items()}
        return json.loads(raw), resp_headers


def http_post_json(url: str, payload: Dict[str, Any], headers: Dict[str, str], timeout: int = 45) -> Dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw)


def atomic_write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_path, path)


def load_existing_data(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[warn] Could not parse existing {path}: {exc}", file=sys.stderr)
        return None


def is_placeholder_key(val: Optional[str]) -> bool:
    if not val:
        return True
    cleaned = val.strip().lower()
    return cleaned == "" or cleaned.startswith("your_") or "placeholder" in cleaned


# ---------------------------------------------------------------------------
# Quota Tracker (Persisted across hourly runs inside today_matches.json)
# ---------------------------------------------------------------------------
class QuotaTracker:
    def __init__(self, date_str: str, daily_budget: int, prev_quota: Optional[Dict[str, Any]] = None) -> None:
        self.date_str = date_str
        self.daily_budget = daily_budget
        if prev_quota and prev_quota.get("date") == date_str:
            self.used_today = int(prev_quota.get("requests_used_today", 0))
            self.api_remaining = prev_quota.get("api_remaining")
        else:
            self.used_today = 0
            self.api_remaining = None
        self.used_this_run = 0

    def can_spend(self, count: int = 1) -> bool:
        return (self.used_today + count) <= self.daily_budget

    def record(self, count: int = 1, api_remaining: Optional[int] = None) -> None:
        self.used_today += count
        self.used_this_run += count
        if api_remaining is not None:
            self.api_remaining = api_remaining

    def to_dict(self) -> Dict[str, Any]:
        return {
            "date": self.date_str,
            "daily_budget": self.daily_budget,
            "requests_used_today": self.used_today,
            "requests_used_last_run": self.used_this_run,
            "api_remaining": self.api_remaining,
        }


# ---------------------------------------------------------------------------
# Football Provider Adapters
# ---------------------------------------------------------------------------
class BaseFootballProvider:
    name: str = "base"

    def __init__(self, api_key: str, quota: QuotaTracker) -> None:
        self.api_key = api_key
        self.quota = quota
        self.fallback_season_used: Optional[int] = None

    def fetch_fixtures_by_date(self, date_str: str) -> List[Dict[str, Any]]:
        raise NotImplementedError

    def fetch_team_recent_matches(
        self,
        team_id: int,
        limit: int = 10,
        season: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        raise NotImplementedError

    def fetch_h2h(self, home_id: int, away_id: int, fixture_id: int, limit: int = 5) -> List[Dict[str, Any]]:
        raise NotImplementedError


class ApiFootballProvider(BaseFootballProvider):
    """Primary adapter for API-Football v3 (api-sports.io) - 100 req/day free tier."""

    name = "api-football"
    BASE_URL = "https://v3.football.api-sports.io"

    def __init__(self, api_key: str, quota: QuotaTracker) -> None:
        super().__init__(api_key, quota)
        self._free_tier_season: Optional[int] = None
        self._last_request_ts: float = 0.0

    def _throttle(self) -> None:
        """Respect API-Football Free tier limit (10 requests/minute)."""
        if self._last_request_ts > 0:
            elapsed = time.monotonic() - self._last_request_ts
            wait_s = API_FOOTBALL_MIN_INTERVAL - elapsed
            if wait_s > 0:
                time.sleep(wait_s)

    def _get(self, endpoint: str, params: Dict[str, Any], allow_errors: bool = False) -> Dict[str, Any]:
        if not self.quota.can_spend(1):
            raise RuntimeError(f"Daily quota budget reached ({self.quota.used_today}/{self.quota.daily_budget}).")
        qs = urllib.parse.urlencode(params)
        url = f"{self.BASE_URL}/{endpoint}?{qs}"
        headers = {
            "x-apisports-key": self.api_key,
            "Accept": "application/json",
        }
        body: Dict[str, Any] = {}
        for attempt in range(2):
            self._throttle()
            try:
                body, resp_headers = http_get_json(url, headers)
            except urllib.error.HTTPError as exc:
                self._last_request_ts = time.monotonic()
                if exc.code == 429 and attempt == 0:
                    print("[warn] API-Football HTTP 429 (rate limit/min). Sleeping 62s before 1 retry...", file=sys.stderr)
                    time.sleep(62)
                    continue
                raise
            self._last_request_ts = time.monotonic()
            rem_raw = resp_headers.get("x-ratelimit-requests-remaining")
            rem = int(rem_raw) if rem_raw and rem_raw.isdigit() else None
            self.quota.record(1, api_remaining=rem)
            errs = body.get("errors")
            if isinstance(errs, dict) and errs.get("rateLimit") and attempt == 0:
                print("[warn] API-Football rateLimit error. Sleeping 62s before 1 retry...", file=sys.stderr)
                time.sleep(62)
                continue
            break

        if not allow_errors and body.get("errors"):
            errs = body["errors"]
            if isinstance(errs, dict) and errs:
                raise RuntimeError(f"API-Football error: {errs}")
            if isinstance(errs, list) and errs:
                raise RuntimeError(f"API-Football error: {errs}")
        return body

    @staticmethod
    def _parse_allowed_season(plan_msg: str) -> Optional[int]:
        """Extract max allowed season year from messages like 'try from 2022 to 2024.'"""
        m = re.search(r"to\s+(20\d{2})", plan_msg or "")
        if m:
            return int(m.group(1))
        years = re.findall(r"(20\d{2})", plan_msg or "")
        return int(years[-1]) if years else None

    @staticmethod
    def _normalize_status(short: str) -> str:
        s = (short or "NS").upper()
        if s in {"1H", "2H", "HT", "ET", "BT", "P", "LIVE"}:
            return "live"
        if s in {"FT", "AET", "PEN"}:
            return "finished"
        if s in {"PST", "CANC", "ABD", "AWD", "WO", "SUSP", "INT"}:
            return "postponed"
        return "upcoming"

    def _normalize_fixture(self, item: Dict[str, Any]) -> Dict[str, Any]:
        fixture = item.get("fixture", {})
        league = item.get("league", {})
        teams = item.get("teams", {})
        goals = item.get("goals", {})
        status = fixture.get("status", {})
        short = status.get("short", "NS")
        league_name = league.get("name", "Football League")
        league_country = league.get("country", "")
        league_id = league.get("id")
        priority, league_ar = translate_league(league_name, league_country, league_id)
        home_raw = teams.get("home", {}).get("name", "Home")
        away_raw = teams.get("away", {}).get("name", "Away")

        return {
            "id": str(fixture.get("id")),
            "fixture_id_num": int(fixture.get("id") or 0),
            "season": league.get("season"),
            "kickoff": normalize_utc_iso(fixture.get("date")),
            "status": self._normalize_status(short),
            "status_short": short,
            "minute": status.get("elapsed"),
            "league": {
                "id": league_id,
                "name": league_name,
                "name_ar": league_ar,
                "country": league_country,
                "logo": league.get("logo") or "",
                "priority": priority,
            },
            "home": {
                "id": int(teams.get("home", {}).get("id") or 0),
                "name": home_raw,
                "name_ar": translate_team(home_raw),
                "logo": teams.get("home", {}).get("logo") or "",
            },
            "away": {
                "id": int(teams.get("away", {}).get("id") or 0),
                "name": away_raw,
                "name_ar": translate_team(away_raw),
                "logo": teams.get("away", {}).get("logo") or "",
            },
            "score": {
                "home": goals.get("home"),
                "away": goals.get("away"),
            },
        }

    def fetch_fixtures_by_date(self, date_str: str) -> List[Dict[str, Any]]:
        body = self._get("fixtures", {"date": date_str, "timezone": "UTC"})
        raw = body.get("response", [])
        return [self._normalize_fixture(x) for x in raw if x.get("fixture", {}).get("id")]

    def _parse_finished_matches(self, body: Dict[str, Any], limit: int) -> List[Dict[str, Any]]:
        matches = []
        for item in body.get("response", []):
            norm = self._normalize_fixture(item)
            if norm["status"] == "finished" and norm["score"]["home"] is not None and norm["score"]["away"] is not None:
                matches.append(norm)
        # Most recent first
        matches.sort(key=lambda m: m.get("kickoff") or "", reverse=True)
        return matches[:limit]


    def _fetch_single_boxscore(self, slug: str, event_id: str) -> Tuple[str, Dict[int, Dict[str, float]]]:
        """Extract wonCorners & yellowCards per team_id from an ESPN completed match summary."""
        url = f"{self.BASE_URL}/{slug}/summary?event={event_id}"
        parsed: Dict[int, Dict[str, float]] = {}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=14)
            teams = (body.get("boxscore") or {}).get("teams") or []
            for t_entry in teams:
                t_obj = t_entry.get("team") or {}
                tid = int(t_obj.get("id") or 0)
                if not tid:
                    continue
                stat_map = {s.get("name"): s.get("displayValue") for s in (t_entry.get("statistics") or [])}
                corners = parse_stat_num(stat_map.get("wonCorners"))
                yellows = parse_stat_num(stat_map.get("yellowCards"))
                sot = parse_stat_num(stat_map.get("shotsOnTarget"))
                if corners is not None or yellows is not None or sot is not None:
                    parsed[tid] = {
                        "corners": corners if corners is not None else -1.0,
                        "yellows": yellows if yellows is not None else -1.0,
                        "sot": sot if sot is not None else -1.0,
                    }
        except Exception:
            pass
        return event_id, parsed


    def compute_discipline_stats(
        self,
        match_items: List[Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]],
        sample_per_team: int = 4,
    ) -> None:
        """
        Concurrently fetch recent ESPN boxscores (corners & yellow cards) for all
        enriched matches in parallel, caching by event ID to avoid duplicate requests.
        Attaches `stats.corners`, `stats.cards`, and `special_markets` to each match.
        """
        jobs: Dict[str, str] = {}
        for fx, h_rec, a_rec in match_items:
            slug = fx.get("espn_slug") or "eng.1"
            for rec in (h_rec[:sample_per_team], a_rec[:sample_per_team]):
                for m in rec:
                    eid = str(m.get("espn_event_id") or "")
                    if eid and eid.isdigit() and eid not in self._boxscore_cache:
                        jobs.setdefault(eid, m.get("espn_slug") or slug)

        if jobs:
            print(f"[info] Fetching {len(jobs)} recent match boxscores for corners & yellow cards...")
            with ThreadPoolExecutor(max_workers=10) as pool:
                futures = [pool.submit(self._fetch_single_boxscore, sl, eid) for eid, sl in jobs.items()]
                for fut in as_completed(futures):
                    eid, parsed = fut.result()
                    self._boxscore_cache[eid] = parsed
                    self.quota.record(1)

        def summarize_team(team_id: int, recent_list: List[Dict[str, Any]]) -> Dict[str, Any]:
            cf: List[float] = []
            ca: List[float] = []
            yf: List[float] = []
            ya: List[float] = []
            sf: List[float] = []
            sa: List[float] = []
            tsf: List[float] = []
            flf: List[float] = []
            psf: List[float] = []
            pcf: List[float] = []
            bkf: List[float] = []
            h1_n = h1_tot = early_n = sfst_n = 0
            for m in recent_list[:sample_per_team]:
                eid = str(m.get("espn_event_id") or "")
                bx = self._boxscore_cache.get(eid) or {}
                if not bx:
                    continue
                own = bx.get(team_id)
                opp = next((v for k, v in bx.items() if k != team_id), None)
                if own:
                    if own["corners"] >= 0:
                        cf.append(own["corners"])
                    if own["yellows"] >= 0:
                        yf.append(own["yellows"])
                    if own.get("sot", -1.0) >= 0:
                        sf.append(own["sot"])
                    if own.get("total_shots", -1.0) >= 0:
                        tsf.append(own["total_shots"])
                    if own.get("fouls", -1.0) >= 0:
                        flf.append(own["fouls"])
                    if own.get("poss", -1.0) >= 0:
                        psf.append(own["poss"])
                    if own.get("pass_pct", -1.0) >= 0:
                        pcf.append(own["pass_pct"])
                    if own.get("blocked", -1.0) >= 0:
                        bkf.append(own["blocked"])
                    if own.get("has_key_events", 0.0) > 0:
                        h1_tot += 1
                        if own.get("h1_goal", 0.0) > 0:
                            h1_n += 1
                        if own.get("early_goal", 0.0) > 0:
                            early_n += 1
                        if own.get("scored_first", 0.0) > 0:
                            sfst_n += 1
                if opp:
                    if opp["corners"] >= 0:
                        ca.append(opp["corners"])
                    if opp["yellows"] >= 0:
                        ya.append(opp["yellows"])
                    if opp.get("sot", -1.0) >= 0:
                        sa.append(opp["sot"])
            avg_sot = round(sum(sf) / len(sf), 1) if sf else None
            avg_ts = round(sum(tsf) / len(tsf), 1) if tsf else None
            avg_cf = round(sum(cf) / len(cf), 1) if cf else None
            proxy_xg = None
            if avg_sot is not None:
                proxy_xg = round(clamp(0.055 * (avg_ts or (avg_sot * 2.5)) + 0.21 * avg_sot + 0.015 * (avg_cf or 4.5), 0.3, 3.6), 2)
            return {
                "corners_sample": len(cf),
                "corners_for": avg_cf,
                "corners_against": round(sum(ca) / len(ca), 1) if ca else None,
                "yellows_sample": len(yf),
                "yellows_for": round(sum(yf) / len(yf), 1) if yf else None,
                "yellows_against": round(sum(ya) / len(ya), 1) if ya else None,
                "sot_sample": len(sf),
                "sot_for": avg_sot,
                "sot_against": round(sum(sa) / len(sa), 1) if sa else None,
                "total_shots": avg_ts,
                "shot_accuracy_pct": round((avg_sot / avg_ts) * 100.0, 1) if (avg_sot is not None and avg_ts and avg_ts > 0) else None,
                "fouls": round(sum(flf) / len(flf), 1) if flf else None,
                "possession_pct": round(sum(psf) / len(psf), 1) if psf else None,
                "pass_pct": round(sum(pcf) / len(pcf), 1) if pcf else None,
                "blocked_shots": round(sum(bkf) / len(bkf), 1) if bkf else None,
                "proxy_xg": proxy_xg,
                "key_events_sample": h1_tot,
                "first_half_goal_rate": round((h1_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "early_goal_rate": round((early_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "scored_first_rate": round((sfst_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
            }

        for fx, h_rec, a_rec in match_items:
            model_m = fx.get("_model_ref")
            if not model_m:
                continue
            ht_id = fx["home"]["id"]
            at_id = fx["away"]["id"]
            hs = summarize_team(ht_id, h_rec)
            as_ = summarize_team(at_id, a_rec)

            special_markets: List[Dict[str, Any]] = []

            # Corners expected totals & Poisson probabilities
            corners_block: Dict[str, Any] = {"available": False, "home": hs, "away": as_}
            if hs["corners_for"] is not None and as_["corners_for"] is not None:
                h_exp = ((hs["corners_for"] + (as_["corners_against"] if as_["corners_against"] is not None else hs["corners_for"])) / 2.0) * 1.04
                a_exp = ((as_["corners_for"] + (hs["corners_against"] if hs["corners_against"] is not None else as_["corners_for"])) / 2.0) * 0.96
                tot_c = clamp(h_exp + a_exp, 4.5, 16.0)
                c_sample_ok = hs["corners_sample"] >= 3 and as_["corners_sample"] >= 3
                corners_block = {
                    "available": True,
                    "expected_home": round(h_exp, 1),
                    "expected_away": round(a_exp, 1),
                    "expected_total": round(tot_c, 1),
                    "home": {
                        "sample": hs["corners_sample"],
                        "avg_for": hs["corners_for"],
                        "avg_against": hs["corners_against"],
                    },
                    "away": {
                        "sample": as_["corners_sample"],
                        "avg_for": as_["corners_for"],
                        "avg_against": as_["corners_against"],
                    },
                }
                for key, line in [("corners_over_75", 7.5), ("corners_over_85", 8.5), ("corners_over_95", 9.5)]:
                    raw_p = int(round(clamp(poisson_sf_ge(tot_c, line) * 100.0, 10.0, 93.0)))
                    c_off = int(clamp((model_m.get("_cal_offsets") or {}).get(key, 0), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
                    pct = int(clamp(raw_p + c_off, 10.0, 93.0))
                    conf = "high" if (pct >= 76 and c_sample_ok) else ("medium" if pct >= 58 else "low")
                    meta = MARKET_META[key]
                    special_markets.append(
                        {
                            "market_key": key,
                            "label_ar": meta["label_ar"],
                            "short_ar": meta["short_ar"],
                            "category": meta["category"],
                            "probability": pct,
                            "confidence": conf,
                            "confidence_ar": confidence_label_ar(conf),
                            "reason_ar": (
                                f"المتوسط المتوقع {tot_c:.1f} ركنية ({fx['home']['name_ar']} {hs['corners_for']} • "
                                f"{fx['away']['name_ar']} {as_['corners_for']} في آخر المباريات)."
                            ),
                        }
                    )

            # Yellow cards expected totals & Poisson probabilities
            cards_block: Dict[str, Any] = {"available": False}

            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["stats"]["corners"] = corners_block
            model_m["stats"]["cards"] = cards_block
            model_m["stats"]["shots_on_target"] = {
                "available": hs["sot_for"] is not None and as_["sot_for"] is not None,
                "home": hs["sot_for"],
                "away": as_["sot_for"],
            }
            if cards_block.get("available"):
                if hs.get("fouls") is not None and as_.get("fouls") is not None:
                    cards_block["fouls_home"] = hs["fouls"]
                    cards_block["fouls_away"] = as_["fouls"]
                    cards_block["fouls_expected_total"] = round(hs["fouls"] + as_["fouls"], 1)
            model_m["stats"]["advanced_metrics"] = {
                "available": any(v is not None for v in (hs.get("proxy_xg"), hs.get("possession_pct"), hs.get("total_shots"))),
                "sample_size": max(hs.get("sot_sample", 0), as_.get("sot_sample", 0)),
                "home": {
                    "proxy_xg": hs.get("proxy_xg"),
                    "total_shots": hs.get("total_shots"),
                    "sot": hs.get("sot_for"),
                    "shot_accuracy_pct": hs.get("shot_accuracy_pct"),
                    "possession_pct": hs.get("possession_pct"),
                    "pass_pct": hs.get("pass_pct"),
                    "fouls": hs.get("fouls"),
                    "blocked_shots": hs.get("blocked_shots"),
                    "first_half_goal_rate": hs.get("first_half_goal_rate"),
                    "early_goal_rate": hs.get("early_goal_rate"),
                    "scored_first_rate": hs.get("scored_first_rate"),
                },
                "away": {
                    "proxy_xg": as_.get("proxy_xg"),
                    "total_shots": as_.get("total_shots"),
                    "sot": as_.get("sot_for"),
                    "shot_accuracy_pct": as_.get("shot_accuracy_pct"),
                    "possession_pct": as_.get("possession_pct"),
                    "pass_pct": as_.get("pass_pct"),
                    "fouls": as_.get("fouls"),
                    "blocked_shots": as_.get("blocked_shots"),
                    "first_half_goal_rate": as_.get("first_half_goal_rate"),
                    "early_goal_rate": as_.get("early_goal_rate"),
                    "scored_first_rate": as_.get("scored_first_rate"),
                },
            }
            special_markets.append(compute_ht_over_05_pick(float(model_m["stats"].get("xg_total") or 2.4), model_m["stats"]["advanced_metrics"]))
            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["special_markets"] = special_markets

    def fetch_team_recent_matches(
        self,
        team_id: int,
        limit: int = 10,
        season: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        # NOTE: API-Football Free plans reject the `last=` parameter and current seasons (>2024).
        # Query by `season` without `last=`, and cache any free-tier max season automatically.
        target_season = self._free_tier_season or season or utc_now().year
        body = self._get(
            "fixtures",
            {"team": team_id, "season": target_season, "status": "FT", "timezone": "UTC"},
            allow_errors=True,
        )
        errs = body.get("errors")
        if isinstance(errs, dict) and errs:
            plan_msg = str(errs.get("plan", ""))
            fallback_yr = self._parse_allowed_season(plan_msg)
            if fallback_yr and fallback_yr != target_season and self.quota.can_spend(1):
                print(
                    f"[info] API-Football Free plan season limit detected; switching form history to season={fallback_yr}."
                )
                self._free_tier_season = fallback_yr
                self.fallback_season_used = fallback_yr
                body = self._get(
                    "fixtures",
                    {"team": team_id, "season": fallback_yr, "status": "FT", "timezone": "UTC"},
                    allow_errors=True,
                )
                errs = body.get("errors")
            if isinstance(errs, dict) and errs:
                raise RuntimeError(f"API-Football error: {errs}")
        return self._parse_finished_matches(body, limit)

    def fetch_h2h(self, home_id: int, away_id: int, fixture_id: int, limit: int = 5) -> List[Dict[str, Any]]:
        # NOTE: Omit `last=` because API-Football Free plans block it; slice locally after sorting.
        body = self._get("fixtures/headtohead", {"h2h": f"{home_id}-{away_id}", "timezone": "UTC"})
        return self._parse_finished_matches(body, limit)


class FootballDataOrgProvider(BaseFootballProvider):
    """Drop-in alternative adapter for football-data.org v4."""

    name = "football-data"
    BASE_URL = "https://api.football-data.org/v4"

    def _get(self, endpoint: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        if not self.quota.can_spend(1):
            raise RuntimeError(f"Daily quota budget reached ({self.quota.used_today}/{self.quota.daily_budget}).")
        qs = f"?{urllib.parse.urlencode(params)}" if params else ""
        url = f"{self.BASE_URL}/{endpoint}{qs}"
        headers = {
            "X-Auth-Token": self.api_key,
            "Accept": "application/json",
        }
        body, resp_headers = http_get_json(url, headers)
        rem_raw = resp_headers.get("x-requests-available-minute")
        rem = int(rem_raw) if rem_raw and rem_raw.isdigit() else None
        self.quota.record(1, api_remaining=rem)
        return body

    @staticmethod
    def _normalize_status(status: str) -> str:
        s = (status or "TIMED").upper()
        if s in {"IN_PLAY", "PAUSED", "LIVE"}:
            return "live"
        if s == "FINISHED":
            return "finished"
        if s in {"POSTPONED", "SUSPENDED", "CANCELLED"}:
            return "postponed"
        return "upcoming"

    def _normalize_match(self, m: Dict[str, Any]) -> Dict[str, Any]:
        comp = m.get("competition", {})
        home = m.get("homeTeam", {})
        away = m.get("awayTeam", {})
        score_ft = (m.get("score") or {}).get("fullTime") or {}
        comp_name = comp.get("name", "Football League")
        comp_country = (m.get("area") or {}).get("name", "")
        priority, league_ar = translate_league(comp_name, comp_country, None)
        home_raw = home.get("shortName") or home.get("name", "Home")
        away_raw = away.get("shortName") or away.get("name", "Away")
        st = m.get("status", "TIMED")

        return {
            "id": str(m.get("id")),
            "fixture_id_num": int(m.get("id") or 0),
            "kickoff": normalize_utc_iso(m.get("utcDate")),
            "status": self._normalize_status(st),
            "status_short": "FT" if st == "FINISHED" else ("LIVE" if st in {"IN_PLAY", "PAUSED"} else "NS"),
            "minute": m.get("minute"),
            "league": {
                "id": comp.get("id"),
                "name": comp_name,
                "name_ar": league_ar,
                "country": (m.get("area") or {}).get("name", ""),
                "logo": comp.get("emblem") or "",
                "priority": priority,
            },
            "home": {
                "id": int(home.get("id") or 0),
                "name": home_raw,
                "name_ar": translate_team(home_raw),
                "logo": home.get("crest") or "",
            },
            "away": {
                "id": int(away.get("id") or 0),
                "name": away_raw,
                "name_ar": translate_team(away_raw),
                "logo": away.get("crest") or "",
            },
            "score": {
                "home": score_ft.get("home"),
                "away": score_ft.get("away"),
            },
        }

    def fetch_fixtures_by_date(self, date_str: str) -> List[Dict[str, Any]]:
        body = self._get("matches", {"dateFrom": date_str, "dateTo": date_str})
        return [self._normalize_match(m) for m in body.get("matches", []) if m.get("id")]

    def fetch_team_recent_matches(
        self,
        team_id: int,
        limit: int = 10,
        season: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        body = self._get(f"teams/{team_id}/matches", {"status": "FINISHED", "limit": limit})
        matches = [self._normalize_match(m) for m in body.get("matches", [])]
        matches = [m for m in matches if m["score"]["home"] is not None and m["score"]["away"] is not None]
        matches.sort(key=lambda m: m.get("kickoff") or "", reverse=True)
        return matches

    def fetch_h2h(self, home_id: int, away_id: int, fixture_id: int, limit: int = 5) -> List[Dict[str, Any]]:
        body = self._get(f"matches/{fixture_id}/head2head", {"limit": limit})
        matches = [self._normalize_match(m) for m in body.get("matches", [])]
        matches = [m for m in matches if m["score"]["home"] is not None and m["score"]["away"] is not None]
        matches.sort(key=lambda m: m.get("kickoff") or "", reverse=True)
        return matches[:limit]

    def _fetch_single_boxscore(self, slug: str, event_id: str) -> Tuple[str, Dict[int, Dict[str, float]]]:
        """Extract wonCorners & yellowCards per team_id from an ESPN completed match summary."""
        url = f"{self.BASE_URL}/{slug}/summary?event={event_id}"
        parsed: Dict[int, Dict[str, float]] = {}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=14)
            teams = (body.get("boxscore") or {}).get("teams") or []
            for t_entry in teams:
                t_obj = t_entry.get("team") or {}
                tid = int(t_obj.get("id") or 0)
                if not tid:
                    continue
                stat_map = {s.get("name"): s.get("displayValue") for s in (t_entry.get("statistics") or [])}
                corners = parse_stat_num(stat_map.get("wonCorners"))
                yellows = parse_stat_num(stat_map.get("yellowCards"))
                sot = parse_stat_num(stat_map.get("shotsOnTarget"))
                if corners is not None or yellows is not None or sot is not None:
                    parsed[tid] = {
                        "corners": corners if corners is not None else -1.0,
                        "yellows": yellows if yellows is not None else -1.0,
                        "sot": sot if sot is not None else -1.0,
                    }
        except Exception:
            pass
        return event_id, parsed



    def compute_discipline_stats(
        self,
        match_items: List[Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]],
        sample_per_team: int = 4,
    ) -> None:
        """
        Concurrently fetch recent ESPN boxscores (corners & yellow cards) for all
        enriched matches in parallel, caching by event ID to avoid duplicate requests.
        Attaches `stats.corners`, `stats.cards`, and `special_markets` to each match.
        """
        jobs: Dict[str, str] = {}
        for fx, h_rec, a_rec in match_items:
            slug = fx.get("espn_slug") or "eng.1"
            for rec in (h_rec[:sample_per_team], a_rec[:sample_per_team]):
                for m in rec:
                    eid = str(m.get("espn_event_id") or "")
                    if eid and eid.isdigit() and eid not in self._boxscore_cache:
                        jobs.setdefault(eid, m.get("espn_slug") or slug)

        if jobs:
            print(f"[info] Fetching {len(jobs)} recent match boxscores for corners & yellow cards...")
            with ThreadPoolExecutor(max_workers=10) as pool:
                futures = [pool.submit(self._fetch_single_boxscore, sl, eid) for eid, sl in jobs.items()]
                for fut in as_completed(futures):
                    eid, parsed = fut.result()
                    self._boxscore_cache[eid] = parsed
                    self.quota.record(1)

        def summarize_team(team_id: int, recent_list: List[Dict[str, Any]]) -> Dict[str, Any]:
            cf: List[float] = []
            ca: List[float] = []
            yf: List[float] = []
            ya: List[float] = []
            sf: List[float] = []
            sa: List[float] = []
            tsf: List[float] = []
            flf: List[float] = []
            psf: List[float] = []
            pcf: List[float] = []
            bkf: List[float] = []
            h1_n = h1_tot = early_n = sfst_n = 0
            for m in recent_list[:sample_per_team]:
                eid = str(m.get("espn_event_id") or "")
                bx = self._boxscore_cache.get(eid) or {}
                if not bx:
                    continue
                own = bx.get(team_id)
                opp = next((v for k, v in bx.items() if k != team_id), None)
                if own:
                    if own["corners"] >= 0:
                        cf.append(own["corners"])
                    if own["yellows"] >= 0:
                        yf.append(own["yellows"])
                    if own.get("sot", -1.0) >= 0:
                        sf.append(own["sot"])
                    if own.get("total_shots", -1.0) >= 0:
                        tsf.append(own["total_shots"])
                    if own.get("fouls", -1.0) >= 0:
                        flf.append(own["fouls"])
                    if own.get("poss", -1.0) >= 0:
                        psf.append(own["poss"])
                    if own.get("pass_pct", -1.0) >= 0:
                        pcf.append(own["pass_pct"])
                    if own.get("blocked", -1.0) >= 0:
                        bkf.append(own["blocked"])
                    if own.get("has_key_events", 0.0) > 0:
                        h1_tot += 1
                        if own.get("h1_goal", 0.0) > 0:
                            h1_n += 1
                        if own.get("early_goal", 0.0) > 0:
                            early_n += 1
                        if own.get("scored_first", 0.0) > 0:
                            sfst_n += 1
                if opp:
                    if opp["corners"] >= 0:
                        ca.append(opp["corners"])
                    if opp["yellows"] >= 0:
                        ya.append(opp["yellows"])
                    if opp.get("sot", -1.0) >= 0:
                        sa.append(opp["sot"])
            avg_sot = round(sum(sf) / len(sf), 1) if sf else None
            avg_ts = round(sum(tsf) / len(tsf), 1) if tsf else None
            avg_cf = round(sum(cf) / len(cf), 1) if cf else None
            proxy_xg = None
            if avg_sot is not None:
                proxy_xg = round(clamp(0.055 * (avg_ts or (avg_sot * 2.5)) + 0.21 * avg_sot + 0.015 * (avg_cf or 4.5), 0.3, 3.6), 2)
            return {
                "corners_sample": len(cf),
                "corners_for": avg_cf,
                "corners_against": round(sum(ca) / len(ca), 1) if ca else None,
                "yellows_sample": len(yf),
                "yellows_for": round(sum(yf) / len(yf), 1) if yf else None,
                "yellows_against": round(sum(ya) / len(ya), 1) if ya else None,
                "sot_sample": len(sf),
                "sot_for": avg_sot,
                "sot_against": round(sum(sa) / len(sa), 1) if sa else None,
                "total_shots": avg_ts,
                "shot_accuracy_pct": round((avg_sot / avg_ts) * 100.0, 1) if (avg_sot is not None and avg_ts and avg_ts > 0) else None,
                "fouls": round(sum(flf) / len(flf), 1) if flf else None,
                "possession_pct": round(sum(psf) / len(psf), 1) if psf else None,
                "pass_pct": round(sum(pcf) / len(pcf), 1) if pcf else None,
                "blocked_shots": round(sum(bkf) / len(bkf), 1) if bkf else None,
                "proxy_xg": proxy_xg,
                "key_events_sample": h1_tot,
                "first_half_goal_rate": round((h1_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "early_goal_rate": round((early_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "scored_first_rate": round((sfst_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
            }

        for fx, h_rec, a_rec in match_items:
            model_m = fx.get("_model_ref")
            if not model_m:
                continue
            ht_id = fx["home"]["id"]
            at_id = fx["away"]["id"]
            hs = summarize_team(ht_id, h_rec)
            as_ = summarize_team(at_id, a_rec)

            special_markets: List[Dict[str, Any]] = []

            # Corners expected totals & Poisson probabilities
            corners_block: Dict[str, Any] = {"available": False, "home": hs, "away": as_}
            if hs["corners_for"] is not None and as_["corners_for"] is not None:
                h_exp = ((hs["corners_for"] + (as_["corners_against"] if as_["corners_against"] is not None else hs["corners_for"])) / 2.0) * 1.04
                a_exp = ((as_["corners_for"] + (hs["corners_against"] if hs["corners_against"] is not None else as_["corners_for"])) / 2.0) * 0.96
                tot_c = clamp(h_exp + a_exp, 4.5, 16.0)
                c_sample_ok = hs["corners_sample"] >= 3 and as_["corners_sample"] >= 3
                corners_block = {
                    "available": True,
                    "expected_home": round(h_exp, 1),
                    "expected_away": round(a_exp, 1),
                    "expected_total": round(tot_c, 1),
                    "home": {
                        "sample": hs["corners_sample"],
                        "avg_for": hs["corners_for"],
                        "avg_against": hs["corners_against"],
                    },
                    "away": {
                        "sample": as_["corners_sample"],
                        "avg_for": as_["corners_for"],
                        "avg_against": as_["corners_against"],
                    },
                }
                for key, line in [("corners_over_75", 7.5), ("corners_over_85", 8.5), ("corners_over_95", 9.5)]:
                    raw_p = int(round(clamp(poisson_sf_ge(tot_c, line) * 100.0, 10.0, 93.0)))
                    c_off = int(clamp((model_m.get("_cal_offsets") or {}).get(key, 0), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
                    pct = int(clamp(raw_p + c_off, 10.0, 93.0))
                    conf = "high" if (pct >= 76 and c_sample_ok) else ("medium" if pct >= 58 else "low")
                    meta = MARKET_META[key]
                    special_markets.append(
                        {
                            "market_key": key,
                            "label_ar": meta["label_ar"],
                            "short_ar": meta["short_ar"],
                            "category": meta["category"],
                            "probability": pct,
                            "confidence": conf,
                            "confidence_ar": confidence_label_ar(conf),
                            "reason_ar": (
                                f"المتوسط المتوقع {tot_c:.1f} ركنية ({fx['home']['name_ar']} {hs['corners_for']} • "
                                f"{fx['away']['name_ar']} {as_['corners_for']} في آخر المباريات)."
                            ),
                        }
                    )

            # Yellow cards expected totals & Poisson probabilities
            cards_block: Dict[str, Any] = {"available": False}

            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["stats"]["corners"] = corners_block
            model_m["stats"]["cards"] = cards_block
            model_m["stats"]["shots_on_target"] = {
                "available": hs["sot_for"] is not None and as_["sot_for"] is not None,
                "home": hs["sot_for"],
                "away": as_["sot_for"],
            }
            if cards_block.get("available"):
                if hs.get("fouls") is not None and as_.get("fouls") is not None:
                    cards_block["fouls_home"] = hs["fouls"]
                    cards_block["fouls_away"] = as_["fouls"]
                    cards_block["fouls_expected_total"] = round(hs["fouls"] + as_["fouls"], 1)
            model_m["stats"]["advanced_metrics"] = {
                "available": any(v is not None for v in (hs.get("proxy_xg"), hs.get("possession_pct"), hs.get("total_shots"))),
                "sample_size": max(hs.get("sot_sample", 0), as_.get("sot_sample", 0)),
                "home": {
                    "proxy_xg": hs.get("proxy_xg"),
                    "total_shots": hs.get("total_shots"),
                    "sot": hs.get("sot_for"),
                    "shot_accuracy_pct": hs.get("shot_accuracy_pct"),
                    "possession_pct": hs.get("possession_pct"),
                    "pass_pct": hs.get("pass_pct"),
                    "fouls": hs.get("fouls"),
                    "blocked_shots": hs.get("blocked_shots"),
                    "first_half_goal_rate": hs.get("first_half_goal_rate"),
                    "early_goal_rate": hs.get("early_goal_rate"),
                    "scored_first_rate": hs.get("scored_first_rate"),
                },
                "away": {
                    "proxy_xg": as_.get("proxy_xg"),
                    "total_shots": as_.get("total_shots"),
                    "sot": as_.get("sot_for"),
                    "shot_accuracy_pct": as_.get("shot_accuracy_pct"),
                    "possession_pct": as_.get("possession_pct"),
                    "pass_pct": as_.get("pass_pct"),
                    "fouls": as_.get("fouls"),
                    "blocked_shots": as_.get("blocked_shots"),
                    "first_half_goal_rate": as_.get("first_half_goal_rate"),
                    "early_goal_rate": as_.get("early_goal_rate"),
                    "scored_first_rate": as_.get("scored_first_rate"),
                },
            }
            special_markets.append(compute_ht_over_05_pick(float(model_m["stats"].get("xg_total") or 2.4), model_m["stats"]["advanced_metrics"]))
            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["special_markets"] = special_markets


class EspnSoccerProvider(BaseFootballProvider):
    """
    Live current-season (2026-27) soccer provider using ESPN public endpoints.
    No API key required, no 2024 season cutoff, and provides:
      - Today's fixtures & live scores across major European, Arab, African & Asian leagues
      - Actual latest last-5 form across ALL competitions (for accurate recency + congestion)
      - Full 2026-27 team schedule for home/away splits
      - Head-to-head matchups (`seasonseries`)
    """

    name = "espn"
    BASE_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer"
    HEADERS = {"User-Agent": "Mozilla/5.0 (KoraRadar/1.0)", "Accept": "application/json"}

    def __init__(self, api_key: str, quota: QuotaTracker) -> None:
        super().__init__(api_key, quota)
        self._summary_cache: Dict[str, Dict[str, Any]] = {}
        self._schedule_cache: Dict[Tuple[str, int], List[Dict[str, Any]]] = {}
        self._boxscore_cache: Dict[str, Dict[int, Dict[str, float]]] = {}
        self._league_table_cache: Dict[str, Dict[str, Any]] = {}
        self._fixture_slug_map: Dict[str, str] = {}
        self._fixture_team_slug: Dict[int, str] = {}

    def fetch_league_table(self, slug: str) -> Dict[str, Any]:
        """Fetch full league standings table once per league (cached) for season baselines & SoS."""
        if slug in self._league_table_cache:
            return self._league_table_cache[slug]
        url = f"https://site.api.espn.com/apis/v2/sports/soccer/{slug}/standings"
        table: Dict[str, Any] = {"available": False, "by_id": {}, "by_name": {}, "avg_ppg": 1.35, "avg_gf": 1.35}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=15)
            self.quota.record(1)
            entries: List[Dict[str, Any]] = []
            for ch in (body.get("children") or []):
                entries.extend((ch.get("standings") or {}).get("entries") or [])
            if not entries:
                entries = (body.get("standings") or {}).get("entries") or []
            ppgs: List[float] = []
            gfs: List[float] = []
            for e in entries:
                t_raw = e.get("team")
                tid = int(t_raw.get("id") or 0) if isinstance(t_raw, dict) else 0
                t_name = (t_raw.get("displayName") or "") if isinstance(t_raw, dict) else str(t_raw or "")
                t_logos = (t_raw.get("logos") or []) if isinstance(t_raw, dict) else []
                t_logo = (t_logos[0].get("href") or "") if t_logos else ""
                st = {x.get("name"): x.get("value") for x in (e.get("stats") or []) if x.get("name")}
                gp = int(st.get("gamesPlayed") or 0)
                pts = int(st.get("points") or 0)
                gf = float(st.get("pointsFor") or 0.0)
                ga = float(st.get("pointsAgainst") or 0.0)
                ppg = round(pts / gp, 2) if gp > 0 else float(st.get("ppg") or 0.0)
                gf_pg = round(gf / gp, 2) if gp > 0 else 0.0
                ga_pg = round(ga / gp, 2) if gp > 0 else 0.0
                rec = {
                    "id": tid,
                    "name": t_name,
                    "name_ar": translate_team(t_name),
                    "logo": t_logo,
                    "rank": int(st.get("rank") or 0),
                    "rank_change": int(st.get("rankChange") or 0),
                    "points": pts,
                    "gp": gp,
                    "gf": int(round(gf)),
                    "ga": int(round(ga)),
                    "gd": int(st.get("pointDifferential") or 0),
                    "ppg": ppg,
                    "gf_pg": gf_pg,
                    "ga_pg": ga_pg,
                    "wins": int(st.get("wins") or 0),
                    "draws": int(st.get("ties") or 0),
                    "losses": int(st.get("losses") or 0),
                }
                if tid:
                    table["by_id"][tid] = rec
                if t_name:
                    table["by_name"][t_name.strip().lower()] = rec
                if gp >= 3:
                    ppgs.append(ppg)
                    gfs.append(gf_pg)
            if table["by_id"] or table["by_name"]:
                table["available"] = True
                if ppgs:
                    table["avg_ppg"] = round(sum(ppgs) / len(ppgs), 2)
                if gfs:
                    table["avg_gf"] = round(sum(gfs) / len(gfs), 2)
        except Exception as exc:
            print(f"[warn] ESPN v2 standings skipped for {slug}: {exc}", file=sys.stderr)
        self._league_table_cache[slug] = table
        return table

    def lookup_standings_from_table(
        self,
        slug: str,
        home_id: int,
        home_name: str,
        away_id: int,
        away_name: str,
        fallback_summary: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        tbl = self.fetch_league_table(slug)
        if tbl.get("available"):
            h = tbl["by_id"].get(int(home_id)) or tbl["by_name"].get((home_name or "").strip().lower())
            a = tbl["by_id"].get(int(away_id)) or tbl["by_name"].get((away_name or "").strip().lower())
            if h and a:
                return {"available": True, "home": h, "away": a}
        if fallback_summary:
            return extract_standings_snapshot(fallback_summary, home_name, away_name)
        return {"available": False}

    @staticmethod
    def _parse_score_val(val: Any) -> Optional[int]:
        if val is None or val == "":
            return None
        if isinstance(val, dict):
            v = val.get("value")
            if v is None:
                v = val.get("displayValue")
            return int(float(v)) if v is not None and str(v).strip() != "" else None
        try:
            return int(float(val))
        except (ValueError, TypeError):
            return None

    @staticmethod
    def _normalize_status(state: str, detail: str = "") -> Tuple[str, str]:
        st = (state or "pre").lower()
        if st == "in":
            return "live", ("HT" if "HT" in detail.upper() else "LIVE")
        if st == "post":
            if any(k in detail.upper() for k in ("POST", "CANC", "ABD", "SUSP")):
                return "postponed", "PST"
            return "finished", "FT"
        if any(k in detail.upper() for k in ("POST", "CANC", "ABD", "SUSP")):
            return "postponed", "PST"
        return "upcoming", "NS"

    @staticmethod
    def _extract_minute(status_obj: Dict[str, Any], norm_status: str) -> Optional[int]:
        if norm_status == "finished":
            return 90
        if norm_status != "live":
            return None
        clk = str(status_obj.get("displayClock") or "")
        m = re.match(r"(\d+)", clk)
        return int(m.group(1)) if m else None

    def _normalize_event(self, ev: Dict[str, Any], slug: str, priority: int, league_ar: str) -> Optional[Dict[str, Any]]:
        eid = str(ev.get("id") or "")
        comps = ev.get("competitions") or []
        if not eid or not comps:
            return None
        comp = comps[0]
        competitors = comp.get("competitors") or []
        home = next((c for c in competitors if c.get("homeAway") == "home"), None)
        away = next((c for c in competitors if c.get("homeAway") == "away"), None)
        if not home or not away:
            return None

        status_obj = ev.get("status") or comp.get("status") or {}
        st_type = status_obj.get("type") or {}
        norm_status, short_code = self._normalize_status(
            st_type.get("state", "pre"),
            str(st_type.get("shortDetail") or st_type.get("name") or ""),
        )
        home_team = home.get("team") or {}
        away_team = away.get("team") or {}
        home_id = int(home_team.get("id") or 0)
        away_id = int(away_team.get("id") or 0)
        home_raw = home_team.get("displayName") or home_team.get("name") or "Home"
        away_raw = away_team.get("displayName") or away_team.get("name") or "Away"
        home_logo = home_team.get("logo") or ((home_team.get("logos") or [{}])[0].get("href") or "")
        away_logo = away_team.get("logo") or ((away_team.get("logos") or [{}])[0].get("href") or "")

        hg = self._parse_score_val(home.get("score")) if norm_status in {"live", "finished"} else None
        ag = self._parse_score_val(away.get("score")) if norm_status in {"live", "finished"} else None

        self._fixture_slug_map[eid] = slug
        if home_id:
            self._fixture_team_slug.setdefault(home_id, slug)
        if away_id:
            self._fixture_team_slug.setdefault(away_id, slug)

        return {
            "id": f"espn-{eid}",
            "fixture_id_num": int(eid) if eid.isdigit() else 0,
            "espn_event_id": eid,
            "espn_slug": slug,
            "kickoff": normalize_utc_iso(ev.get("date")),
            "status": norm_status,
            "status_short": short_code,
            "minute": self._extract_minute(status_obj, norm_status),
            "league": {
                "id": slug,
                "name": slug,
                "name_ar": league_ar,
                "country": "",
                "logo": "",
                "priority": priority,
            },
            "home": {
                "id": home_id,
                "name": home_raw,
                "name_ar": translate_team(home_raw),
                "logo": home_logo,
            },
            "away": {
                "id": away_id,
                "name": away_raw,
                "name_ar": translate_team(away_raw),
                "logo": away_logo,
            },
            "score": {"home": hg, "away": ag},
        }

    def fetch_fixtures_by_date(self, date_str: str) -> List[Dict[str, Any]]:
        espn_date = date_str.replace("-", "")
        all_fixtures: List[Dict[str, Any]] = []
        seen_ids: set[str] = set()
        for slug, priority, league_ar in ESPN_LEAGUES:
            url = f"{self.BASE_URL}/{slug}/scoreboard?dates={espn_date}"
            try:
                body, _ = http_get_json(url, self.HEADERS, timeout=15)
                self.quota.record(1)
            except Exception as exc:
                print(f"[warn] ESPN scoreboard fetch skipped for {slug}: {exc}", file=sys.stderr)
                continue
            for ev in body.get("events", []):
                norm = self._normalize_event(ev, slug, priority, league_ar)
                if norm and norm["id"] not in seen_ids:
                    seen_ids.add(norm["id"])
                    all_fixtures.append(norm)
        return all_fixtures

    def _get_summary(self, slug: str, event_id: str) -> Dict[str, Any]:
        if event_id in self._summary_cache:
            return self._summary_cache[event_id]
        url = f"{self.BASE_URL}/{slug}/summary?event={event_id}"
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=18)
            self.quota.record(1)
        except Exception as exc:
            print(f"[warn] ESPN summary fetch failed for {slug}/{event_id}: {exc}", file=sys.stderr)
            body = {}
        self._summary_cache[event_id] = body
        return body

    def _parse_last_five_for_team(self, summary: Dict[str, Any], team_id: int) -> List[Dict[str, Any]]:
        """Parse ESPN's cross-competition `lastFiveGames` using explicit homeTeamScore/awayTeamScore."""
        out: List[Dict[str, Any]] = []
        for entry in summary.get("lastFiveGames", []):
            t = entry.get("team") or {}
            if int(t.get("id") or 0) != team_id:
                continue
            t_name = t.get("displayName") or ""
            for g in entry.get("events", []):
                hid = int(g.get("homeTeamId") or 0)
                aid = int(g.get("awayTeamId") or 0)
                hg = self._parse_score_val(g.get("homeTeamScore"))
                ag = self._parse_score_val(g.get("awayTeamScore"))
                if not hid or not aid or hg is None or ag is None:
                    continue
                opp = g.get("opponent") or {}
                opp_name = opp.get("displayName") or "Opponent"
                if hid == team_id:
                    h_name, a_name = t_name, opp_name
                else:
                    h_name, a_name = opp_name, t_name
                out.append(
                    {
                        "id": f"espn-{g.get('id') or g.get('gameDate')}",
                        "espn_event_id": str(g.get("id") or ""),
                        "kickoff": normalize_utc_iso(g.get("gameDate")),
                        "status": "finished",
                        "home": {"id": hid, "name": h_name, "name_ar": translate_team(h_name)},
                        "away": {"id": aid, "name": a_name, "name_ar": translate_team(a_name)},
                        "score": {"home": hg, "away": ag},
                    }
                )
        out.sort(key=lambda m: m.get("kickoff") or "", reverse=True)
        return out

    def fetch_team_recent_matches(
        self,
        team_id: int,
        limit: int = 12,
        season: Optional[int] = None,
        fixture_id: int = 0,
        slug: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        lg_slug = slug or self._fixture_team_slug.get(team_id) or "eng.1"
        merged_by_key: Dict[str, Dict[str, Any]] = {}

        # 1) Cross-competition last 5 games (includes European cups & latest match dates for congestion)
        if fixture_id:
            summ = self._get_summary(lg_slug, str(fixture_id))
            for m in self._parse_last_five_for_team(summ, team_id):
                k = (m.get("kickoff") or "")[:10]
                merged_by_key[k] = m

        # 2) Full 2026-27 league schedule (gives deeper real home/away split)
        cache_key = (lg_slug, team_id)
        if cache_key not in self._schedule_cache:
            sched_matches: List[Dict[str, Any]] = []
            try:
                url = f"{self.BASE_URL}/{lg_slug}/teams/{team_id}/schedule?fixture=false"
                body, _ = http_get_json(url, self.HEADERS, timeout=15)
                self.quota.record(1)
                for ev in body.get("events", []):
                    norm = self._normalize_event(ev, lg_slug, 50, lg_slug)
                    if norm and norm["status"] == "finished" and norm["score"]["home"] is not None:
                        sched_matches.append(norm)
            except Exception as exc:
                print(f"[warn] ESPN schedule fetch skipped for {lg_slug}/team/{team_id}: {exc}", file=sys.stderr)
            self._schedule_cache[cache_key] = sched_matches

        for m in self._schedule_cache[cache_key]:
            k = (m.get("kickoff") or "")[:10]
            if k not in merged_by_key:
                merged_by_key[k] = m

        results = sorted(merged_by_key.values(), key=lambda m: m.get("kickoff") or "", reverse=True)
        return results[:limit]

    def fetch_h2h(self, home_id: int, away_id: int, fixture_id: int, limit: int = 5) -> List[Dict[str, Any]]:
        lg_slug = self._fixture_slug_map.get(str(fixture_id), "eng.1")
        summ = self._get_summary(lg_slug, str(fixture_id))
        matches: List[Dict[str, Any]] = []
        for series in summ.get("seasonseries", []):
            for ev in series.get("events", []):
                st_type = ev.get("statusType") or {}
                if not st_type.get("completed") and str(ev.get("status", "")).lower() != "post":
                    continue
                comps = ev.get("competitors") or []
                h = next((c for c in comps if c.get("homeAway") == "home"), None)
                a = next((c for c in comps if c.get("homeAway") == "away"), None)
                if not h or not a:
                    continue
                hg = self._parse_score_val(h.get("score"))
                ag = self._parse_score_val(a.get("score"))
                if hg is None or ag is None:
                    continue
                ht = h.get("team") or {}
                at = a.get("team") or {}
                h_raw = ht.get("displayName") or "Home"
                a_raw = at.get("displayName") or "Away"
                matches.append(
                    {
                        "id": f"espn-h2h-{ev.get('id')}",
                        "kickoff": normalize_utc_iso(ev.get("date")),
                        "status": "finished",
                        "home": {"id": int(ht.get("id") or 0), "name": h_raw, "name_ar": translate_team(h_raw)},
                        "away": {"id": int(at.get("id") or 0), "name": a_raw, "name_ar": translate_team(a_raw)},
                        "score": {"home": hg, "away": ag},
                    }
                )
        matches.sort(key=lambda m: m.get("kickoff") or "", reverse=True)
        return matches[:limit]

    def _fetch_single_boxscore(self, slug: str, event_id: str) -> Tuple[str, Dict[int, Dict[str, float]]]:
        """Extract wonCorners & yellowCards per team_id from an ESPN completed match summary."""
        url = f"{self.BASE_URL}/{slug}/summary?event={event_id}"
        parsed: Dict[int, Dict[str, float]] = {}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=14)
            teams = (body.get("boxscore") or {}).get("teams") or []
            for t_entry in teams:
                t_obj = t_entry.get("team") or {}
                tid = int(t_obj.get("id") or 0)
                if not tid:
                    continue
                stat_map = {s.get("name"): s.get("displayValue") for s in (t_entry.get("statistics") or [])}
                corners = parse_stat_num(stat_map.get("wonCorners"))
                yellows = parse_stat_num(stat_map.get("yellowCards"))
                sot = parse_stat_num(stat_map.get("shotsOnTarget"))
                total_shots = parse_stat_num(stat_map.get("totalShots"))
                fouls = parse_stat_num(stat_map.get("foulsCommitted"))
                poss = parse_stat_num(stat_map.get("possessionPct"))
                pass_pct = parse_stat_num(stat_map.get("passPct"))
                if pass_pct is not None and 0.0 < pass_pct <= 1.0:
                    pass_pct = round(pass_pct * 100.0, 1)
                blocked = parse_stat_num(stat_map.get("blockedShots"))
                if any(v is not None for v in (corners, yellows, sot, total_shots, fouls, poss)):
                    parsed[tid] = {
                        "corners": corners if corners is not None else -1.0,
                        "yellows": yellows if yellows is not None else -1.0,
                        "sot": sot if sot is not None else -1.0,
                        "total_shots": total_shots if total_shots is not None else -1.0,
                        "fouls": fouls if fouls is not None else -1.0,
                        "poss": poss if poss is not None else -1.0,
                        "pass_pct": pass_pct if pass_pct is not None else -1.0,
                        "blocked": blocked if blocked is not None else -1.0,
                        "h1_goal": 0.0,
                        "early_goal": 0.0,
                        "scored_first": 0.0,
                        "has_key_events": 0.0,
                    }
            # Extract 1st-half goals, early goals (<=30'), and who scored first from keyEvents (free!)
            key_events = body.get("keyEvents") or []
            if key_events and parsed:
                for p_entry in parsed.values():
                    p_entry["has_key_events"] = 1.0
                first_scorer_tid = 0
                scoring_plays = []
                for ke in key_events:
                    if not ke.get("scoringPlay"):
                        continue
                    clk = float((ke.get("clock") or {}).get("value") or 99999.0)
                    tid_ke = int((ke.get("team") or {}).get("id") or 0)
                    scoring_plays.append((clk, tid_ke))
                scoring_plays.sort(key=lambda x: x[0])
                if scoring_plays:
                    first_scorer_tid = scoring_plays[0][1]
                    if first_scorer_tid in parsed:
                        parsed[first_scorer_tid]["scored_first"] = 1.0
                    for clk, tid_ke in scoring_plays:
                        if clk <= 2700.0 and tid_ke in parsed:
                            parsed[tid_ke]["h1_goal"] = 1.0
                        if clk <= 1800.0 and tid_ke in parsed:
                            parsed[tid_ke]["early_goal"] = 1.0
        except Exception:
            pass
        return event_id, parsed

    def _fetch_live_actual_stats(self, match_id: str, slug: str, home_id: int, away_id: int, is_final: bool) -> Tuple[str, Optional[Dict[str, Any]]]:
        """Fetch live or final actual match stats (corners, yellow/red cards, shots on target, possession)."""
        event_id = str(match_id).replace("espn-", "").strip()
        if not event_id.isdigit():
            return match_id, None
        url = f"{self.BASE_URL}/{slug}/summary?event={event_id}"
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=14)
            teams = (body.get("boxscore") or {}).get("teams") or []
            if not teams:
                return match_id, None
            by_tid: Dict[int, Dict[str, Any]] = {}
            for t_entry in teams:
                tid = int((t_entry.get("team") or {}).get("id") or 0)
                if not tid:
                    continue
                stat_map = {s.get("name"): s.get("displayValue") for s in (t_entry.get("statistics") or [])}
                by_tid[tid] = stat_map

            h_s = by_tid.get(int(home_id)) or {}
            a_s = by_tid.get(int(away_id)) or {}
            if not h_s and not a_s:
                return match_id, None

            def num(m: Dict[str, Any], k: str) -> Optional[int]:
                v = parse_stat_num(m.get(k))
                return int(round(v)) if v is not None else None

            def flt(m: Dict[str, Any], k: str) -> Optional[float]:
                v = parse_stat_num(m.get(k))
                return round(v, 1) if v is not None else None

            ch, ca = num(h_s, "wonCorners"), num(a_s, "wonCorners")
            yh, ya = num(h_s, "yellowCards"), num(a_s, "yellowCards")
            rh, ra = num(h_s, "redCards"), num(a_s, "redCards")
            soth, sota = num(h_s, "shotsOnTarget"), num(a_s, "shotsOnTarget")
            posh, posa = flt(h_s, "possessionPct"), flt(a_s, "possessionPct")

            if all(v is None for v in (ch, ca, yh, ya, soth, sota, posh, posa)):
                return match_id, None

            return match_id, {
                "is_final": is_final,
                "corners_home": ch,
                "corners_away": ca,
                "corners_total": (ch + ca) if (ch is not None and ca is not None) else None,
                "yellow_home": yh,
                "yellow_away": ya,
                "yellow_total": (yh + ya) if (yh is not None and ya is not None) else None,
                "red_home": rh,
                "red_away": ra,
                "shots_on_target_home": soth,
                "shots_on_target_away": sota,
                "possession_home": posh,
                "possession_away": posa,
            }
        except Exception:
            return match_id, None

    def enrich_actual_match_stats(self, matches: List[Dict[str, Any]]) -> int:
        """Concurrently fetch real live/final corners, cards, shots & possession for live/finished matches."""
        jobs = []
        for m in matches:
            st = m.get("status")
            if st not in {"live", "finished"}:
                continue
            existing = m.get("actual_stats") or {}
            # Skip already-locked final boxscores to keep hourly updates ultra-fast
            if st == "finished" and existing.get("is_final") and existing.get("corners_total") is not None:
                continue
            slug = (m.get("league") or {}).get("id") or "eng.1"
            if not isinstance(slug, str) or "." not in slug:
                slug = "eng.1"
            jobs.append((m, slug, st == "finished"))

        if not jobs:
            return 0

        print(f"[info] Fetching live/final corners, cards & goals stats for {len(jobs)} matches...")
        by_mid = {m["id"]: m for m, _, _ in jobs}
        fetched = 0
        with ThreadPoolExecutor(max_workers=10) as pool:
            futs = [
                pool.submit(
                    self._fetch_live_actual_stats,
                    m["id"],
                    slug,
                    (m.get("home") or {}).get("id", 0),
                    (m.get("away") or {}).get("id", 0),
                    is_final,
                )
                for m, slug, is_final in jobs
            ]
            for fut in as_completed(futs):
                mid, stats_obj = fut.result()
                if stats_obj and mid in by_mid:
                    by_mid[mid]["actual_stats"] = stats_obj
                    self.quota.record(1)
                    fetched += 1

        # Grade special markets (corners/cards) cleanly on finished matches
        for m in matches:
            grade_special_markets_on_match(m)
        return fetched

    def compute_discipline_stats(
        self,
        match_items: List[Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]],
        sample_per_team: int = 4,
    ) -> None:
        """
        Concurrently fetch recent ESPN boxscores (corners & yellow cards) for all
        enriched matches in parallel, caching by event ID to avoid duplicate requests.
        Attaches `stats.corners`, `stats.cards`, and `special_markets` to each match.
        """
        jobs: Dict[str, str] = {}
        for fx, h_rec, a_rec in match_items:
            slug = fx.get("espn_slug") or "eng.1"
            for rec in (h_rec[:sample_per_team], a_rec[:sample_per_team]):
                for m in rec:
                    eid = str(m.get("espn_event_id") or "")
                    if eid and eid.isdigit() and eid not in self._boxscore_cache:
                        jobs.setdefault(eid, m.get("espn_slug") or slug)

        if jobs:
            print(f"[info] Fetching {len(jobs)} recent match boxscores for corners & yellow cards...")
            with ThreadPoolExecutor(max_workers=10) as pool:
                futures = [pool.submit(self._fetch_single_boxscore, sl, eid) for eid, sl in jobs.items()]
                for fut in as_completed(futures):
                    eid, parsed = fut.result()
                    self._boxscore_cache[eid] = parsed
                    self.quota.record(1)

        def summarize_team(team_id: int, recent_list: List[Dict[str, Any]]) -> Dict[str, Any]:
            cf: List[float] = []
            ca: List[float] = []
            yf: List[float] = []
            ya: List[float] = []
            sf: List[float] = []
            sa: List[float] = []
            tsf: List[float] = []
            flf: List[float] = []
            psf: List[float] = []
            pcf: List[float] = []
            bkf: List[float] = []
            h1_n = h1_tot = early_n = sfst_n = 0
            for m in recent_list[:sample_per_team]:
                eid = str(m.get("espn_event_id") or "")
                bx = self._boxscore_cache.get(eid) or {}
                if not bx:
                    continue
                own = bx.get(team_id)
                opp = next((v for k, v in bx.items() if k != team_id), None)
                if own:
                    if own["corners"] >= 0:
                        cf.append(own["corners"])
                    if own["yellows"] >= 0:
                        yf.append(own["yellows"])
                    if own.get("sot", -1.0) >= 0:
                        sf.append(own["sot"])
                    if own.get("total_shots", -1.0) >= 0:
                        tsf.append(own["total_shots"])
                    if own.get("fouls", -1.0) >= 0:
                        flf.append(own["fouls"])
                    if own.get("poss", -1.0) >= 0:
                        psf.append(own["poss"])
                    if own.get("pass_pct", -1.0) >= 0:
                        pcf.append(own["pass_pct"])
                    if own.get("blocked", -1.0) >= 0:
                        bkf.append(own["blocked"])
                    if own.get("has_key_events", 0.0) > 0:
                        h1_tot += 1
                        if own.get("h1_goal", 0.0) > 0:
                            h1_n += 1
                        if own.get("early_goal", 0.0) > 0:
                            early_n += 1
                        if own.get("scored_first", 0.0) > 0:
                            sfst_n += 1
                if opp:
                    if opp["corners"] >= 0:
                        ca.append(opp["corners"])
                    if opp["yellows"] >= 0:
                        ya.append(opp["yellows"])
                    if opp.get("sot", -1.0) >= 0:
                        sa.append(opp["sot"])
            avg_sot = round(sum(sf) / len(sf), 1) if sf else None
            avg_ts = round(sum(tsf) / len(tsf), 1) if tsf else None
            avg_cf = round(sum(cf) / len(cf), 1) if cf else None
            proxy_xg = None
            if avg_sot is not None:
                proxy_xg = round(clamp(0.055 * (avg_ts or (avg_sot * 2.5)) + 0.21 * avg_sot + 0.015 * (avg_cf or 4.5), 0.3, 3.6), 2)
            return {
                "corners_sample": len(cf),
                "corners_for": avg_cf,
                "corners_against": round(sum(ca) / len(ca), 1) if ca else None,
                "yellows_sample": len(yf),
                "yellows_for": round(sum(yf) / len(yf), 1) if yf else None,
                "yellows_against": round(sum(ya) / len(ya), 1) if ya else None,
                "sot_sample": len(sf),
                "sot_for": avg_sot,
                "sot_against": round(sum(sa) / len(sa), 1) if sa else None,
                "total_shots": avg_ts,
                "shot_accuracy_pct": round((avg_sot / avg_ts) * 100.0, 1) if (avg_sot is not None and avg_ts and avg_ts > 0) else None,
                "fouls": round(sum(flf) / len(flf), 1) if flf else None,
                "possession_pct": round(sum(psf) / len(psf), 1) if psf else None,
                "pass_pct": round(sum(pcf) / len(pcf), 1) if pcf else None,
                "blocked_shots": round(sum(bkf) / len(bkf), 1) if bkf else None,
                "proxy_xg": proxy_xg,
                "key_events_sample": h1_tot,
                "first_half_goal_rate": round((h1_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "early_goal_rate": round((early_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
                "scored_first_rate": round((sfst_n / h1_tot) * 100.0, 0) if h1_tot > 0 else None,
            }

        for fx, h_rec, a_rec in match_items:
            model_m = fx.get("_model_ref")
            if not model_m:
                continue
            ht_id = fx["home"]["id"]
            at_id = fx["away"]["id"]
            hs = summarize_team(ht_id, h_rec)
            as_ = summarize_team(at_id, a_rec)

            special_markets: List[Dict[str, Any]] = []

            # Corners expected totals & Poisson probabilities
            corners_block: Dict[str, Any] = {"available": False, "home": hs, "away": as_}
            if hs["corners_for"] is not None and as_["corners_for"] is not None:
                h_exp = ((hs["corners_for"] + (as_["corners_against"] if as_["corners_against"] is not None else hs["corners_for"])) / 2.0) * 1.04
                a_exp = ((as_["corners_for"] + (hs["corners_against"] if hs["corners_against"] is not None else as_["corners_for"])) / 2.0) * 0.96
                tot_c = clamp(h_exp + a_exp, 4.5, 16.0)
                c_sample_ok = hs["corners_sample"] >= 3 and as_["corners_sample"] >= 3
                corners_block = {
                    "available": True,
                    "expected_home": round(h_exp, 1),
                    "expected_away": round(a_exp, 1),
                    "expected_total": round(tot_c, 1),
                    "home": {
                        "sample": hs["corners_sample"],
                        "avg_for": hs["corners_for"],
                        "avg_against": hs["corners_against"],
                    },
                    "away": {
                        "sample": as_["corners_sample"],
                        "avg_for": as_["corners_for"],
                        "avg_against": as_["corners_against"],
                    },
                }
                for key, line in [("corners_over_75", 7.5), ("corners_over_85", 8.5), ("corners_over_95", 9.5)]:
                    raw_p = int(round(clamp(poisson_sf_ge(tot_c, line) * 100.0, 10.0, 93.0)))
                    c_off = int(clamp((model_m.get("_cal_offsets") or {}).get(key, 0), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
                    pct = int(clamp(raw_p + c_off, 10.0, 93.0))
                    conf = "high" if (pct >= 76 and c_sample_ok) else ("medium" if pct >= 58 else "low")
                    meta = MARKET_META[key]
                    special_markets.append(
                        {
                            "market_key": key,
                            "label_ar": meta["label_ar"],
                            "short_ar": meta["short_ar"],
                            "category": meta["category"],
                            "probability": pct,
                            "confidence": conf,
                            "confidence_ar": confidence_label_ar(conf),
                            "reason_ar": (
                                f"المتوسط المتوقع {tot_c:.1f} ركنية ({fx['home']['name_ar']} {hs['corners_for']} • "
                                f"{fx['away']['name_ar']} {as_['corners_for']} في آخر المباريات)."
                            ),
                        }
                    )

            # Yellow cards expected totals & Poisson probabilities
            cards_block: Dict[str, Any] = {"available": False}

            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["stats"]["corners"] = corners_block
            model_m["stats"]["cards"] = cards_block
            model_m["stats"]["shots_on_target"] = {
                "available": hs["sot_for"] is not None and as_["sot_for"] is not None,
                "home": hs["sot_for"],
                "away": as_["sot_for"],
            }
            if cards_block.get("available"):
                if hs.get("fouls") is not None and as_.get("fouls") is not None:
                    cards_block["fouls_home"] = hs["fouls"]
                    cards_block["fouls_away"] = as_["fouls"]
                    cards_block["fouls_expected_total"] = round(hs["fouls"] + as_["fouls"], 1)
            model_m["stats"]["advanced_metrics"] = {
                "available": any(v is not None for v in (hs.get("proxy_xg"), hs.get("possession_pct"), hs.get("total_shots"))),
                "sample_size": max(hs.get("sot_sample", 0), as_.get("sot_sample", 0)),
                "home": {
                    "proxy_xg": hs.get("proxy_xg"),
                    "total_shots": hs.get("total_shots"),
                    "sot": hs.get("sot_for"),
                    "shot_accuracy_pct": hs.get("shot_accuracy_pct"),
                    "possession_pct": hs.get("possession_pct"),
                    "pass_pct": hs.get("pass_pct"),
                    "fouls": hs.get("fouls"),
                    "blocked_shots": hs.get("blocked_shots"),
                    "first_half_goal_rate": hs.get("first_half_goal_rate"),
                    "early_goal_rate": hs.get("early_goal_rate"),
                    "scored_first_rate": hs.get("scored_first_rate"),
                },
                "away": {
                    "proxy_xg": as_.get("proxy_xg"),
                    "total_shots": as_.get("total_shots"),
                    "sot": as_.get("sot_for"),
                    "shot_accuracy_pct": as_.get("shot_accuracy_pct"),
                    "possession_pct": as_.get("possession_pct"),
                    "pass_pct": as_.get("pass_pct"),
                    "fouls": as_.get("fouls"),
                    "blocked_shots": as_.get("blocked_shots"),
                    "first_half_goal_rate": as_.get("first_half_goal_rate"),
                    "early_goal_rate": as_.get("early_goal_rate"),
                    "scored_first_rate": as_.get("scored_first_rate"),
                },
            }
            special_markets.append(compute_ht_over_05_pick(float(model_m["stats"].get("xg_total") or 2.4), model_m["stats"]["advanced_metrics"]))
            special_markets.sort(key=lambda x: x["probability"], reverse=True)
            model_m["special_markets"] = special_markets


def build_provider(provider_name: str, api_key: str, quota: QuotaTracker) -> BaseFootballProvider:
    norm = (provider_name or DEFAULT_PROVIDER).strip().lower()
    if norm in {"espn", "espn-soccer"}:
        return EspnSoccerProvider(api_key, quota)
    if norm in {"football-data", "football-data.org", "fd"}:
        return FootballDataOrgProvider(api_key, quota)
    return ApiFootballProvider(api_key, quota)


# ---------------------------------------------------------------------------
# Statistical Probability & Weighting Engine
# ---------------------------------------------------------------------------
def extract_team_form(
    team_id: int,
    matches: List[Dict[str, Any]],
    venue_filter: Optional[str] = None,  # "home", "away", or None
    limit: int = 5,
    target_league_id: Optional[str] = None,
    ref_date: Optional[dt.datetime] = None,
) -> Dict[str, Any]:
    """Build exponential time-decay & competition-weighted form pills and goal averages."""
    now_ref = ref_date or utc_now()
    filtered: List[Dict[str, Any]] = []
    for m in matches:
        is_home = m["home"]["id"] == team_id
        is_away = m["away"]["id"] == team_id
        if not is_home and not is_away:
            continue
        if venue_filter == "home" and not is_home:
            continue
        if venue_filter == "away" and not is_away:
            continue
        hg = int(m["score"]["home"])
        ag = int(m["score"]["away"])
        gf = hg if is_home else ag
        ga = ag if is_home else hg
        opp_name = m["away"]["name_ar"] if is_home else m["home"]["name_ar"]
        result = "W" if gf > ga else ("D" if gf == ga else "L")
        m_lg = str((m.get("league") or {}).get("id") or "")
        is_same_lg = (not target_league_id) or (not m_lg) or (m_lg == str(target_league_id))
        kdt = parse_iso(m.get("kickoff"))
        age_days = max(0.0, (now_ref - kdt).total_seconds() / 86400.0) if kdt else (len(filtered) * 7.0)
        filtered.append(
            {
                "date": (m.get("kickoff") or "")[:10],
                "opponent": opp_name,
                "venue": "H" if is_home else "A",
                "gf": gf,
                "ga": ga,
                "result": result,
                "comp_weight": 1.0 if is_same_lg else 0.68,
                "time_weight": math.exp(-TIME_DECAY_XI * age_days),
            }
        )
        if len(filtered) >= limit:
            break

    if not filtered:
        return {
            "sample_size": 0,
            "pills": [],
            "weighted_gf": 1.25,
            "weighted_ga": 1.25,
            "avg_gf": 0.0,
            "avg_ga": 0.0,
            "over_15_rate": 0.5,
            "btts_rate": 0.5,
            "points": 0,
            "recent_matches": [],
        }

    # Combine Dixon-Coles exponential time decay with competition weight (league=1.0, cup/other=0.68)
    weights = [x["time_weight"] * x["comp_weight"] for x in filtered]
    w_sum = sum(weights) or 1.0
    w_gf = sum(x["gf"] * w for x, w in zip(filtered, weights)) / w_sum
    w_ga = sum(x["ga"] * w for x, w in zip(filtered, weights)) / w_sum
    avg_gf = sum(x["gf"] for x in filtered) / len(filtered)
    avg_ga = sum(x["ga"] for x in filtered) / len(filtered)
    over_15_rate = sum(1 for x in filtered if (x["gf"] + x["ga"]) >= 2) / len(filtered)
    btts_rate = sum(1 for x in filtered if x["gf"] > 0 and x["ga"] > 0) / len(filtered)
    points = sum(3 if x["result"] == "W" else (1 if x["result"] == "D" else 0) for x in filtered)

    return {
        "sample_size": len(filtered),
        "pills": [x["result"] for x in filtered],
        "weighted_gf": round(w_gf, 2),
        "weighted_ga": round(w_ga, 2),
        "avg_gf": round(avg_gf, 2),
        "avg_ga": round(avg_ga, 2),
        "over_15_rate": round(over_15_rate, 3),
        "btts_rate": round(btts_rate, 3),
        "points": points,
        "recent_matches": filtered,
    }


def compute_congestion_alert(matches: List[Dict[str, Any]], kickoff_iso: Optional[str]) -> Dict[str, Any]:
    """Flag if team played fewer than CONGESTION_DAYS days before kickoff."""
    kickoff_dt = parse_iso(kickoff_iso) or utc_now()
    if not matches:
        return {"alert": False, "days_rest": None}
    last_dt = parse_iso(matches[0].get("kickoff"))
    if not last_dt:
        return {"alert": False, "days_rest": None}
    delta_days = (kickoff_dt - last_dt).total_seconds() / 86400.0
    if delta_days < 0:
        return {"alert": False, "days_rest": None}
    days_rest = round(delta_days, 1)
    return {
        "alert": delta_days < CONGESTION_DAYS,
        "days_rest": int(math.floor(delta_days)),
    }


def analyze_h2h(
    home_id: int,
    h2h_matches: List[Dict[str, Any]],
    ref_date: dt.datetime,
) -> Dict[str, Any]:
    items = []
    stale_count = 0
    home_wins = away_wins = draws = 0
    total_goals = 0
    btts_hits = 0
    over_15_hits = 0
    oldest_year: Optional[int] = None

    for m in h2h_matches[:5]:
        hg = int(m["score"]["home"])
        ag = int(m["score"]["away"])
        d_str = (m.get("kickoff") or "")[:10]
        m_dt = parse_iso(m.get("kickoff"))
        if m_dt:
            age_days = (ref_date - m_dt).days
            if age_days > H2H_STALE_DAYS:
                stale_count += 1
            if oldest_year is None or m_dt.year < oldest_year:
                oldest_year = m_dt.year

        # Orient score relative to today's home team
        if m["home"]["id"] == home_id:
            t_home_g, t_away_g = hg, ag
        else:
            t_home_g, t_away_g = ag, hg

        if t_home_g > t_away_g:
            home_wins += 1
        elif t_home_g < t_away_g:
            away_wins += 1
        else:
            draws += 1

        tot = hg + ag
        total_goals += tot
        if hg > 0 and ag > 0:
            btts_hits += 1
        if tot >= 2:
            over_15_hits += 1

        items.append(
            {
                "date": d_str,
                "home_name": m["home"]["name_ar"],
                "away_name": m["away"]["name_ar"],
                "home_goals": hg,
                "away_goals": ag,
                "is_old": bool(m_dt and (ref_date - m_dt).days > H2H_STALE_DAYS),
            }
        )

    n = len(items)
    avg_goals = round(total_goals / n, 2) if n else 0.0
    btts_rate = round((btts_hits / n) * 100) if n else 0
    over_15_rate = round((over_15_hits / n) * 100) if n else 0
    age_warning = (n == 0) or (stale_count >= max(1, math.ceil(n / 2)))
    if n == 0:
        age_note_ar = "لا توجد مواجهات مباشرة مسجلة حديثاً بين الفريقين."
    elif age_warning:
        yr_txt = f" (بعضها يعود إلى {oldest_year})" if oldest_year else ""
        age_note_ar = f"تنبيه: {stale_count} من أصل {n} مواجهات مباشرة أقدم من سنتين{yr_txt}."
    else:
        age_note_ar = "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً."

    return {
        "count": n,
        "home_wins": home_wins,
        "draws": draws,
        "away_wins": away_wins,
        "avg_goals": avg_goals,
        "btts_rate": btts_rate,
        "over_15_rate": over_15_rate,
        "age_warning": age_warning,
        "stale_count": stale_count,
        "oldest_year": oldest_year,
        "age_note_ar": age_note_ar,
        "matches": items,
    }


def fallback_reason_ar(
    market_key: str,
    prob: int,
    home_name: str,
    away_name: str,
    home_split: Dict[str, Any],
    away_split: Dict[str, Any],
    h2h: Dict[str, Any],
    xg_total: float,
) -> str:
    """Concise, data-grounded 1-sentence Arabic reasoning when Gemini is unavailable."""
    hgf = home_split["weighted_gf"]
    hga = home_split["weighted_ga"]
    agf = away_split["weighted_gf"]
    aga = away_split["weighted_ga"]
    h2h_txt = (
        f"بمعدل {h2h['avg_goals']} هدف في آخر {h2h['count']} مواجهات مباشرة"
        if h2h["count"] > 0
        else "وفق متوسطات الفريقين الحالية"
    )
    if market_key == "over_15":
        return f"المتوسط التهديفي المتوقع ({xg_total:.1f} هدف) مدعوم بإحصاءات الفريقين {h2h_txt}."
    if market_key == "over_25":
        return f"القوة الهجومية لـ{home_name} ({hgf:.1f}) و{away_name} ({agf:.1f}) ترفع احتمالية تجاوز هدفين."
    if market_key == "under_35":
        return f"التوازن الدفاعي المتوقع (استقبال {hga:.1f} للمضيف و{aga:.1f} للضيف) يحد من غزارة الأهداف."
    if market_key == "double_chance_1x":
        return f"أفضلية الأرض لـ{home_name} ({hgf:.1f} هدف/مباراة) تقلل فرص خسارته أمام {away_name}."
    if market_key == "double_chance_x2":
        return f"ثبات أداء {away_name} خارج ملعبه يمنحه أفضلية الخروج بنتيجة إيجابية أمام {home_name}."
    if market_key == "btts_yes":
        return f"معدل تسجيل الفريقين واستقبال الأهداف يشير إلى احتمالية هز الشباك من الطرفين ({h2h['btts_rate']}% بالمواجهات المباشرة)."
    if market_key == "btts_no":
        return f"تفوق أحد الدفاعين أو تحفظ أحد الطرفين هجومياً يقلص احتمالية تسجيل الفريقين معاً."
    if market_key == "home_win":
        return f"{home_name} يتفوق هجومياً على ملعبه ({hgf:.1f}) مقابل استقبال {away_name} ({aga:.1f}) خارج أرضه."
    if market_key == "away_win":
        return f"{away_name} يظهر فعالية أفضل في المباريات الأخيرة مقارنة بتراجع نسبي لـ{home_name}."
    return f"تقارب مستوى الفريقين هجومياً ودفاعياً ({xg_total:.1f} هدف متوقع) يبقي التعادل خياراً وارداً."


def determine_confidence(
    prob: int,
    sample_ok: bool,
    h2h_warning: bool,
    has_congestion: bool,
    empirical_gap: float,
) -> str:
    """Return 'high', 'medium', or 'low' based on probability strength + data quality."""
    score = 0.0
    if prob >= 80:
        score += 2.2
    elif prob >= 68:
        score += 1.3
    elif prob >= 55:
        score += 0.6
    else:
        score += 0.1

    if sample_ok:
        score += 1.0
    if not h2h_warning:
        score += 0.5
    if not has_congestion:
        score += 0.3
    if empirical_gap <= 0.16:
        score += 0.4
    elif empirical_gap >= 0.30:
        score -= 0.4

    if score >= 3.4:
        return "high"
    if score >= 2.1:
        return "medium"
    return "low"


def confidence_label_ar(level: str) -> str:
    return {
        "high": "ثقة عالية",
        "medium": "ثقة متوسطة",
        "low": "ثقة منخفضة",
    }.get(level, "ثقة متوسطة")


# ---------------------------------------------------------------------------
# Dynamic Club Elo Rating Engine (persisted across runs in data/elo_ratings.json)
# ---------------------------------------------------------------------------
ELO_DEFAULT = 1500.0
ELO_HOME_ADV = 55.0
ELO_K_LEAGUE = 24.0


def elo_team_key(league_id: str, team_id: int) -> str:
    prefix = "s365" if (league_id in ARAB_365_BY_SLUG or league_id.startswith("alg.2.")) else "club"
    return f"{prefix}:{team_id}"


def load_elo_state(path: Path = ELO_FILE) -> Dict[str, Any]:
    base: Dict[str, Any] = {"version": 1, "last_updated": iso_utc(), "ratings": {}, "evaluated_match_ids": []}
    if not path.exists():
        return base
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            base["ratings"] = {str(k): float(v) for k, v in (loaded.get("ratings") or {}).items()}
            base["evaluated_match_ids"] = list(loaded.get("evaluated_match_ids") or [])[-1000:]
            base["last_updated"] = loaded.get("last_updated") or base["last_updated"]
    except Exception:
        pass
    return base


def get_elo_rating(elo_state: Optional[Dict[str, Any]], league_id: str, team_id: int) -> float:
    if not elo_state:
        return ELO_DEFAULT
    return float((elo_state.get("ratings") or {}).get(elo_team_key(league_id, team_id), ELO_DEFAULT))


def update_elo_ratings(elo_state: Dict[str, Any], matches: List[Dict[str, Any]], now_iso: str) -> int:
    """Update club Elo ratings idempotently from newly finished matches."""
    seen = set(elo_state.get("evaluated_match_ids") or [])
    ratings = elo_state.setdefault("ratings", {})
    updated = 0
    for m in matches:
        if m.get("status") != "finished":
            continue
        mid = str(m.get("id") or "")
        if not mid or mid in seen:
            continue
        sc = m.get("score") or {}
        if sc.get("home") is None or sc.get("away") is None:
            continue
        hg, ag = int(sc["home"]), int(sc["away"])
        lg_id = str((m.get("stats") or {}).get("calc_league_key") or (m.get("league") or {}).get("id") or "")
        hk = elo_team_key(lg_id, int((m.get("home") or {}).get("id") or 0))
        ak = elo_team_key(lg_id, int((m.get("away") or {}).get("id") or 0))
        rh = float(ratings.get(hk, ELO_DEFAULT))
        ra = float(ratings.get(ak, ELO_DEFAULT))
        exp_h = 1.0 / (1.0 + 10.0 ** (((ra - (rh + ELO_HOME_ADV)) / 400.0)))
        res_h = 1.0 if hg > ag else (0.5 if hg == ag else 0.0)
        gd = abs(hg - ag)
        margin_mult = clamp(1.0 + 0.45 * math.log(1.0 + gd), 1.0, 1.75)
        delta = ELO_K_LEAGUE * margin_mult * (res_h - exp_h)
        ratings[hk] = round(rh + delta, 1)
        ratings[ak] = round(ra - delta, 1)
        elo_state.setdefault("evaluated_match_ids", []).append(mid)
        seen.add(mid)
        updated += 1
    if updated > 0:
        elo_state["evaluated_match_ids"] = elo_state["evaluated_match_ids"][-1000:]
        elo_state["last_updated"] = now_iso
    return updated


def compute_ht_over_05_pick(xg_total: float, adv_metrics: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Compute 1st-half over 0.5 goals probability blending Poisson 1H lambda + real keyEvents 1H goal rate."""
    p_pois = 1.0 - math.exp(-max(0.25, xg_total * 0.46))
    h_r = ((adv_metrics or {}).get("home") or {}).get("first_half_goal_rate")
    a_r = ((adv_metrics or {}).get("away") or {}).get("first_half_goal_rate")
    emp_parts = [float(x) / 100.0 for x in (h_r, a_r) if x is not None]
    if emp_parts:
        p_emp = 1.0 - math.prod(max(0.05, 1.0 - r) for r in emp_parts)
        val = 0.65 * p_pois + 0.35 * p_emp
        note = f"دمج بواسون الشوط الأول مع معدل التسجيل الفعلي المبكر ({int(round(p_emp * 100))}%)."
    else:
        val = p_pois
        note = f"حساب توزيع بواسون للشوط الأول بناءً على إجمالي الأهداف المتوقعة ({xg_total:.2f})."
    pct = int(round(clamp(val * 100.0, 28.0, 93.0)))
    conf = "high" if pct >= 76 else ("medium" if pct >= 58 else "low")
    meta = MARKET_META["ht_over_05"]
    return {
        "market_key": "ht_over_05",
        "label_ar": meta["label_ar"],
        "short_ar": meta["short_ar"],
        "category": meta["category"],
        "probability": pct,
        "confidence": conf,
        "confidence_ar": confidence_label_ar(conf),
        "reason_ar": note,
    }


def default_learning_state(now_iso: Optional[str] = None) -> Dict[str, Any]:
    ts = now_iso or iso_utc()
    core_keys = [
        "over_15", "over_25", "under_35",
        "btts_yes", "btts_no",
        "double_chance_1x", "double_chance_x2",
        "home_win", "draw", "away_win",
        "corners_over_75", "corners_over_85", "corners_over_95",
        "ht_over_05",
    ]
    def _mk_bucket(lbl: str) -> Dict[str, Any]:
        return {
            "label_ar": lbl,
            "count": 0,
            "hits": 0,
            "sum_predicted": 0.0,
            "brier_sum": 0.0,
            "brier_count": 0,
            "brier_score": 0.0,
            "avg_predicted": 0.0,
            "actual_rate": 0.0,
            "bias": 0.0,
            "calibration_adjustment": 0,
            "calibration_active": False,
        }
    return {
        "version": 2,
        "last_updated": ts,
        "min_samples_for_calibration": MIN_SAMPLES_FOR_CALIBRATION,
        "max_adjustment": MAX_CALIBRATION_ADJ,
        "total_graded": 0,
        "brier_score": None,
        "log_loss": None,
        "logit_temp": DEFAULT_LOGIT_TEMP,
        "logloss_sum": 0.0,
        "logloss_count": 0,
        "ensemble": {
            "model_weight": 0.75,
            "market_weight": 0.25,
            "pair_count": 0,
            "model_brier_sum": 0.0,
            "market_brier_sum": 0.0,
            "model_brier": None,
            "market_brier": None,
        },
        "markets": {k: _mk_bucket(MARKET_META[k]["short_ar"]) for k in core_keys},
        "by_league": {},
        "evaluated_pick_ids": [],
        "last_reflection_ar": (
            "النظام في مرحلة جمع البيانات الأولية؛ تبدأ المعايرة التلقائية لكل سوق ودوري فور اكتمال 20 مباراة مقيّمة (بحد أقصى ±6%)."
        ),
    }


def load_learning_state(path: Path = LEARNING_FILE) -> Dict[str, Any]:
    base = default_learning_state()
    if not path.exists():
        return base
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(loaded, dict):
            return base
        for k, v in (loaded.get("markets") or {}).items():
            if k in base["markets"] and isinstance(v, dict):
                base["markets"][k].update(v)
        if isinstance(loaded.get("by_league"), dict):
            base["by_league"] = loaded["by_league"]
        if isinstance(loaded.get("ensemble"), dict):
            base["ensemble"].update(loaded["ensemble"])
        base["logloss_sum"] = float(loaded.get("logloss_sum", 0.0))
        base["logloss_count"] = int(loaded.get("logloss_count", 0))
        base["logit_temp"] = float(loaded.get("logit_temp", DEFAULT_LOGIT_TEMP))
        base["evaluated_pick_ids"] = list(loaded.get("evaluated_pick_ids") or [])[-MAX_LEARNING_IDS:]
        base["total_graded"] = int(loaded.get("total_graded", 0))
        base["last_updated"] = loaded.get("last_updated") or base["last_updated"]
        if loaded.get("last_reflection_ar"):
            base["last_reflection_ar"] = str(loaded["last_reflection_ar"]).strip()
        return base
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[warn] Could not read {path}: {exc}. Initializing clean learning state.", file=sys.stderr)
        return base


def recompute_learning_metrics(state: Dict[str, Any]) -> Dict[str, Any]:
    """Recompute avg_predicted, actual_rate, bias, Brier score, and damped ±6% calibration offsets."""
    total_graded = 0
    brier_sum_all = 0.0
    brier_n_all = 0
    for k, m in state.get("markets", {}).items():
        cnt = int(m.get("count", 0))
        hits = int(m.get("hits", 0))
        s_pred = float(m.get("sum_predicted", 0.0))
        b_sum = float(m.get("brier_sum", 0.0))
        b_cnt = int(m.get("brier_count", 0))
        if cnt > 0:
            avg_p = round(s_pred / cnt, 1)
            act_r = round((hits / cnt) * 100.0, 1)
            bias = round(act_r - avg_p, 1)
            if b_cnt > 0:
                brier = round(b_sum / b_cnt, 4)
            else:
                brier = round(((avg_p / 100.0) - (act_r / 100.0)) ** 2, 4)
        else:
            avg_p = act_r = bias = brier = 0.0
        active = cnt >= MIN_SAMPLES_FOR_CALIBRATION
        adj = int(round(clamp(bias * CALIBRATION_DAMPING, -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))) if active else 0
        m["avg_predicted"] = avg_p
        m["actual_rate"] = act_r
        m["bias"] = bias
        m["brier_score"] = brier
        m["calibration_active"] = active
        m["calibration_adjustment"] = adj
        total_graded += cnt
        if b_cnt > 0 and b_sum > 0:
            brier_sum_all += b_sum
            brier_n_all += b_cnt
    state["total_graded"] = total_graded
    state["brier_score"] = round(brier_sum_all / brier_n_all, 4) if brier_n_all > 0 else None
    ll_n = int(state.get("logloss_count", 0))
    state["log_loss"] = round(float(state.get("logloss_sum", 0.0)) / ll_n, 4) if ll_n > 0 else None
    state["logit_temp"] = float(state.get("logit_temp", DEFAULT_LOGIT_TEMP))

    for lg_id, m_map in (state.get("by_league") or {}).items():
        if not isinstance(m_map, dict):
            continue
        for mk, mb in m_map.items():
            cnt = int(mb.get("count", 0))
            hits = int(mb.get("hits", 0))
            if cnt > 0:
                avg_p = float(mb.get("sum_predicted", 0.0)) / cnt
                act_r = (hits / cnt) * 100.0
                bias = round(act_r - avg_p, 1)
                mb["bias"] = bias
                mb["calibration_active"] = cnt >= 15
                mb["calibration_adjustment"] = int(round(clamp(bias * CALIBRATION_DAMPING, -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))) if cnt >= 15 else 0

    ens = state.setdefault("ensemble", {"model_weight": 0.75, "market_weight": 0.25, "pair_count": 0, "model_brier_sum": 0.0, "market_brier_sum": 0.0})
    pc = int(ens.get("pair_count", 0))
    if pc > 0:
        mb = float(ens.get("model_brier_sum", 0.0)) / pc
        kb = float(ens.get("market_brier_sum", 0.0)) / pc
        ens["model_brier"] = round(mb, 4)
        ens["market_brier"] = round(kb, 4)
        if pc >= 15:
            # Proven optimal blending (Strumbelj 2014): ~55/45 when model ≈ market strictly beats both individually!
            diff = kb - mb
            mw = round(clamp(0.55 + diff * 4.0, 0.42, 0.72), 2)
            ens["model_weight"] = mw
            ens["market_weight"] = round(1.0 - mw, 2)
    return state


def update_learning_state(
    state: Dict[str, Any],
    matches_to_grade: List[Dict[str, Any]],
    now_iso: str,
) -> Tuple[Dict[str, Any], int]:
    """Grade newly finished matches (core, corners, yellow cards, per-league & ensemble Brier)."""
    seen = set(state.get("evaluated_pick_ids") or [])
    by_league = state.setdefault("by_league", {})
    ens = state.setdefault("ensemble", {"model_weight": 0.75, "market_weight": 0.25, "pair_count": 0, "model_brier_sum": 0.0, "market_brier_sum": 0.0})
    graded_now = 0
    for m in matches_to_grade:
        if m.get("status") != "finished":
            continue
        score = m.get("score") or {}
        if score.get("home") is None or score.get("away") is None:
            continue
        hg, ag = int(score["home"]), int(score["away"])
        mid = str(m.get("id") or "")
        lg_id = str((m.get("stats") or {}).get("calc_league_key") or (m.get("league") or {}).get("id") or "other")
        act = m.get("actual_stats") or {}

        for p in m.get("probabilities") or []:
            mk = p.get("market_key")
            if mk not in state["markets"]:
                continue
            eid = f"{mid}:{mk}"
            if eid in seen:
                continue
            hit = evaluate_market_outcome(mk, hg, ag)
            prob_val = float(p.get("probability", 0))
            prob_dec = clamp(prob_val / 100.0, 0.01, 0.99)
            outcome = 1.0 if hit else 0.0
            brier_pt = (prob_dec - outcome) ** 2

            bucket = state["markets"][mk]
            bucket["count"] = int(bucket.get("count", 0)) + 1
            if hit:
                bucket["hits"] = int(bucket.get("hits", 0)) + 1
            bucket["sum_predicted"] = round(float(bucket.get("sum_predicted", 0.0)) + prob_val, 2)
            bucket["brier_sum"] = round(float(bucket.get("brier_sum", 0.0)) + brier_pt, 4)
            bucket["brier_count"] = int(bucket.get("brier_count", 0)) + 1
            ll_pt = -(outcome * math.log(prob_dec) + (1.0 - outcome) * math.log(1.0 - prob_dec))
            state["logloss_sum"] = round(float(state.get("logloss_sum", 0.0)) + ll_pt, 4)
            state["logloss_count"] = int(state.get("logloss_count", 0)) + 1

            lg_b = by_league.setdefault(lg_id, {}).setdefault(mk, {"count": 0, "hits": 0, "sum_predicted": 0.0, "bias": 0.0, "calibration_adjustment": 0, "calibration_active": False})
            lg_b["count"] = int(lg_b.get("count", 0)) + 1
            if hit:
                lg_b["hits"] = int(lg_b.get("hits", 0)) + 1
            lg_b["sum_predicted"] = round(float(lg_b.get("sum_predicted", 0.0)) + prob_val, 2)

            mkt_ref = p.get("market_implied_pct")
            if mkt_ref is not None and p.get("base_probability") is not None:
                m_dec = clamp(float(p["base_probability"]) / 100.0, 0.01, 0.99)
                k_dec = clamp(float(mkt_ref) / 100.0, 0.01, 0.99)
                ens["pair_count"] = int(ens.get("pair_count", 0)) + 1
                ens["model_brier_sum"] = round(float(ens.get("model_brier_sum", 0.0)) + (m_dec - outcome) ** 2, 4)
                ens["market_brier_sum"] = round(float(ens.get("market_brier_sum", 0.0)) + (k_dec - outcome) ** 2, 4)

            state["evaluated_pick_ids"].append(eid)
            seen.add(eid)
            graded_now += 1

        c_tot = act.get("corners_total")
        y_tot = act.get("yellow_total")
        for p in m.get("special_markets") or []:
            mk = p.get("market_key")
            if mk not in state["markets"]:
                continue
            eid = f"{mid}:{mk}"
            if eid in seen:
                continue
            hit_opt: Optional[bool] = None
            if mk == "corners_over_75" and c_tot is not None: hit_opt = c_tot >= 8
            elif mk == "corners_over_85" and c_tot is not None: hit_opt = c_tot >= 9
            elif mk == "corners_over_95" and c_tot is not None: hit_opt = c_tot >= 10
            if hit_opt is None:
                continue
            prob_val = float(p.get("probability", 0))
            prob_dec = clamp(prob_val / 100.0, 0.01, 0.99)
            outcome = 1.0 if hit_opt else 0.0
            bucket = state["markets"][mk]
            bucket["count"] = int(bucket.get("count", 0)) + 1
            if hit_opt:
                bucket["hits"] = int(bucket.get("hits", 0)) + 1
            bucket["sum_predicted"] = round(float(bucket.get("sum_predicted", 0.0)) + prob_val, 2)
            bucket["brier_sum"] = round(float(bucket.get("brier_sum", 0.0)) + (prob_dec - outcome) ** 2, 4)
            bucket["brier_count"] = int(bucket.get("brier_count", 0)) + 1
            state["evaluated_pick_ids"].append(eid)
            seen.add(eid)
            graded_now += 1

    state["evaluated_pick_ids"] = state["evaluated_pick_ids"][-MAX_LEARNING_IDS:]
    state["last_updated"] = now_iso
    recompute_learning_metrics(state)
    return state, graded_now


def get_calibration_offsets(state: Optional[Dict[str, Any]], league_id: Optional[str] = None) -> Dict[str, int]:
    if not state:
        return {}
    out: Dict[str, int] = {}
    for mk, m in (state.get("markets") or {}).items():
        if m.get("calibration_active") and int(m.get("count", 0)) >= MIN_SAMPLES_FOR_CALIBRATION:
            out[mk] = int(clamp(int(m.get("calibration_adjustment", 0)), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
    if league_id:
        lg_map = (state.get("by_league") or {}).get(str(league_id)) or {}
        for mk, lm in lg_map.items():
            if lm.get("calibration_active") and int(lm.get("count", 0)) >= 15:
                out[mk] = int(clamp(int(lm.get("calibration_adjustment", 0)), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
    return out


def build_learning_summary(state: Dict[str, Any]) -> Dict[str, Any]:
    """Produce a compact UI-ready & Gemini-ready summary of historical market calibration."""
    recompute_learning_metrics(state)
    items = []
    for mk, m in (state.get("markets") or {}).items():
        items.append(
            {
                "market_key": mk,
                "label_ar": m.get("label_ar", MARKET_META.get(mk, {}).get("short_ar", mk)),
                "count": int(m.get("count", 0)),
                "hits": int(m.get("hits", 0)),
                "avg_predicted": float(m.get("avg_predicted", 0.0)),
                "actual_rate": float(m.get("actual_rate", 0.0)),
                "bias": float(m.get("bias", 0.0)),
                "brier_score": float(m.get("brier_score", 0.0)),
                "calibration_adjustment": int(m.get("calibration_adjustment", 0)),
                "calibration_active": bool(m.get("calibration_active", False)),
            }
        )
    graded_markets = [x for x in items if x["count"] >= 5]
    strongest = max(graded_markets, key=lambda x: x["bias"]) if graded_markets else None
    weakest = min(graded_markets, key=lambda x: x["bias"]) if graded_markets else None
    active_count = sum(1 for x in items if x["calibration_active"])
    items.sort(key=lambda x: (x["count"], abs(x["bias"])), reverse=True)

    brier = state.get("brier_score")
    if brier is None:
        cal_grade = "قيد التجميع"
    elif brier <= 0.16:
        cal_grade = "ممتاز"
    elif brier <= 0.21:
        cal_grade = "جيد جداً"
    elif brier <= 0.25:
        cal_grade = "جيد"
    else:
        cal_grade = "يحتاج معايرة"

    return {
        "total_graded": int(state.get("total_graded", 0)),
        "min_samples": MIN_SAMPLES_FOR_CALIBRATION,
        "max_adjustment": MAX_CALIBRATION_ADJ,
        "active_markets": active_count,
        "active_league_markets": sum(
            1 for m_map in (state.get("by_league") or {}).values() if isinstance(m_map, dict)
            for mb in m_map.values() if isinstance(mb, dict) and mb.get("calibration_active")
        ),
        "brier_score": brier,
        "log_loss": state.get("log_loss"),
        "logit_temp": float(state.get("logit_temp", DEFAULT_LOGIT_TEMP)),
        "calibration_grade": cal_grade,
        "ensemble": state.get("ensemble") or {"model_weight": 0.75, "market_weight": 0.25, "pair_count": 0},
        "strongest_market": strongest,
        "weakest_market": weakest,
        "markets": items,
        "reflection_ar": state.get("last_reflection_ar", ""),
        "last_updated": state.get("last_updated"),
    }


def calculate_match_model(
    fixture: Dict[str, Any],
    home_recent: List[Dict[str, Any]],
    away_recent: List[Dict[str, Any]],
    h2h_raw: List[Dict[str, Any]],
    calibration_offsets: Optional[Dict[str, int]] = None,
    market_consensus: Optional[Dict[str, Any]] = None,
    standings: Optional[Dict[str, Any]] = None,
    lineups: Optional[Dict[str, Any]] = None,
    sot_avg: Optional[Tuple[Optional[float], Optional[float]]] = None,
    injuries: Optional[Dict[str, Any]] = None,
    home_sos: Optional[Dict[str, Any]] = None,
    away_sos: Optional[Dict[str, Any]] = None,
    elo_ratings: Optional[Tuple[float, float]] = None,
    ensemble_model_weight: float = 0.75,
    league_mle: Optional[Dict[str, Any]] = None,
    logit_temp: float = DEFAULT_LOGIT_TEMP,
) -> Dict[str, Any]:
    """ML Ensemble v6: Dixon-Coles MLE + Exponential Time Decay + 9x9 Gamma-Poisson + Log-Odds Pool + Temp Scaling."""
    ref_date = parse_iso(fixture.get("kickoff")) or utc_now()
    home_id = fixture["home"]["id"]
    away_id = fixture["away"]["id"]
    lg_slug = str((fixture.get("league") or {}).get("id") or "")

    # Deeper sample from full 2026-27 league schedule (exponential time decay & competition weight)
    home_overall = extract_team_form(home_id, home_recent, venue_filter=None, limit=8, target_league_id=lg_slug, ref_date=ref_date)
    home_split = extract_team_form(home_id, home_recent, venue_filter="home", limit=8, target_league_id=lg_slug, ref_date=ref_date)
    away_overall = extract_team_form(away_id, away_recent, venue_filter=None, limit=8, target_league_id=lg_slug, ref_date=ref_date)
    away_split = extract_team_form(away_id, away_recent, venue_filter="away", limit=8, target_league_id=lg_slug, ref_date=ref_date)

    h2h = analyze_h2h(home_id, h2h_raw, ref_date)
    home_congestion = compute_congestion_alert(home_recent, fixture.get("kickoff"))
    away_congestion = compute_congestion_alert(away_recent, fixture.get("kickoff"))

    # Blend venue-specific split (60%) with overall recency-weighted form (40%)
    if home_split["sample_size"] >= 2:
        h_att = 0.60 * home_split["weighted_gf"] + 0.40 * home_overall["weighted_gf"]
        h_def = 0.60 * home_split["weighted_ga"] + 0.40 * home_overall["weighted_ga"]
    else:
        h_att = home_overall["weighted_gf"]
        h_def = home_overall["weighted_ga"]

    if away_split["sample_size"] >= 2:
        a_att = 0.60 * away_split["weighted_gf"] + 0.40 * away_overall["weighted_gf"]
        a_def = 0.60 * away_split["weighted_ga"] + 0.40 * away_overall["weighted_ga"]
    else:
        a_att = away_overall["weighted_gf"]
        a_def = away_overall["weighted_ga"]

    # Stabilize against small-sample flukes using full-season league GF/GA per game
    # If recent sample is <2 (e.g., leagues where only latest round is cached), rely 90% on real 14-game season baseline!
    season_baseline: Dict[str, Any] = {"available": False}
    if standings and standings.get("available"):
        sh = standings.get("home") or {}
        sa = standings.get("away") or {}
        if int(sh.get("gp") or 0) >= 5 and sh.get("gf_pg") is not None and sh.get("ga_pg") is not None:
            sw_h = 0.90 if home_overall["sample_size"] < 2 else 0.35
            h_att = (1.0 - sw_h) * h_att + sw_h * float(sh["gf_pg"])
            h_def = (1.0 - sw_h) * h_def + sw_h * float(sh["ga_pg"])
            season_baseline["available"] = True
            season_baseline["home"] = {"gp": sh["gp"], "gf_pg": sh["gf_pg"], "ga_pg": sh["ga_pg"], "ppg": sh.get("ppg")}
        if int(sa.get("gp") or 0) >= 5 and sa.get("gf_pg") is not None and sa.get("ga_pg") is not None:
            sw_a = 0.90 if away_overall["sample_size"] < 2 else 0.35
            a_att = (1.0 - sw_a) * a_att + sw_a * float(sa["gf_pg"])
            a_def = (1.0 - sw_a) * a_def + sw_a * float(sa["ga_pg"])
            season_baseline["available"] = True
            season_baseline["away"] = {"gp": sa["gp"], "gf_pg": sa["gf_pg"], "ga_pg": sa["ga_pg"], "ppg": sa.get("ppg")}

    # Expected goals (Dixon-Coles v3 lambdas) with softened home advantage (1.05 / 0.96),
    # league scoring pace prior, standings strength gap, Strength of Schedule (SoS), SOT & fatigue.
    # Expected goals (dixon_coles_v5):
    # - STOP double-counting LEAGUE_GOAL_FACTOR (team form & season_baseline already come from that exact league!)
    # - Combine standings PPG gap (45%) + SoS (30%) + Elo (25%) into ONE balanced composite strength factor
    #   so correlated factors never stack and produce wild mismatches like Hull > Liverpool.
    # - Apply gentle Empirical Bayes regression (15%) toward the real league mean scoring rate.
    h_fatigue = 0.96 if home_congestion["alert"] else 1.0
    a_fatigue = 0.96 if away_congestion["alert"] else 1.0
    lg_slug = str((fixture.get("league") or {}).get("id") or "")

    h_str_delta = 0.0
    a_str_delta = 0.0
    if standings and standings.get("available"):
        h_ppg = float((standings.get("home") or {}).get("ppg", 1.3))
        a_ppg = float((standings.get("away") or {}).get("ppg", 1.3))
        ppg_diff = clamp(h_ppg - a_ppg, -1.6, 1.6)
        h_str_delta = clamp(ppg_diff * 0.08, -0.14, 0.14)
        a_str_delta = -h_str_delta

    h_sos_delta = float((home_sos or {}).get("multiplier") or 1.0) - 1.0
    a_sos_delta = float((away_sos or {}).get("multiplier") or 1.0) - 1.0

    # Dynamic Club Elo rating signal
    h_elo_val = float(elo_ratings[0]) if elo_ratings else ELO_DEFAULT
    a_elo_val = float(elo_ratings[1]) if elo_ratings else ELO_DEFAULT
    elo_diff = (h_elo_val + ELO_HOME_ADV) - a_elo_val
    h_elo_delta = clamp(elo_diff / 2000.0, -0.12, 0.12)
    a_elo_delta = -h_elo_delta

    # Unified non-stacking composite strength multiplier
    h_comp = clamp(1.0 + 0.45 * h_str_delta + 0.30 * h_sos_delta + 0.25 * h_elo_delta, 0.85, 1.17)
    a_comp = clamp(1.0 + 0.45 * a_str_delta + 0.30 * a_sos_delta + 0.25 * a_elo_delta, 0.85, 1.17)

    # Gentle Shots-on-Target momentum adjustment when available
    h_sot_mult, a_sot_mult = 1.0, 1.0
    if sot_avg and sot_avg[0] is not None and sot_avg[1] is not None:
        h_sot_mult = clamp(0.95 + (sot_avg[0] / 4.5) * 0.06, 0.94, 1.06)
        a_sot_mult = clamp(0.95 + (sot_avg[1] / 4.5) * 0.06, 0.94, 1.06)

    # Lineup rotation cohesion adjustment if major rotation (>=3 changes) flagged
    h_rot = 0.94 if (lineups and lineups.get("home_rotation_alert")) else 1.0
    a_rot = 0.94 if (lineups and lineups.get("away_rotation_alert")) else 1.0

    # Empirical-data-tuned home advantage (fixes +26%–33% Arab 1X bias & +3.2% global 1X bias!)
    is_arab_league = lg_slug in {"alg.1", "alg.2", "mar.1", "tun.1", "egy.1", "ksa.1", "caf.champions", "caf.confed"}
    home_mult = 1.11 if is_arab_league else 1.07
    away_mult = 0.90 if is_arab_league else 0.94

    lam_home = ((h_att + a_def) / 2.0) * home_mult * h_comp * h_sot_mult * h_fatigue * h_rot
    lam_away = ((a_att + h_def) / 2.0) * away_mult * a_comp * a_sot_mult * a_fatigue * a_rot

    # Empirical Bayes regression (15%) toward the group/league scoring prior to tame noisy streaks
    if standings and standings.get("group_avg_gf"):
        prior_team_g = float(standings["group_avg_gf"])
    else:
        prior_team_g = 1.24 * LEAGUE_GOAL_FACTOR.get(lg_slug, 1.0)
    lam_home = 0.85 * lam_home + 0.15 * prior_team_g
    lam_away = 0.85 * lam_away + 0.15 * (prior_team_g * 0.90)

    # Gentle H2H total-goals anchor (15% if fresh, 5% if old)
    if h2h["count"] >= 2:
        h2h_weight = 0.05 if h2h["age_warning"] else 0.15
        model_tot = max(0.5, lam_home + lam_away)
        target_tot = (1.0 - h2h_weight) * model_tot + h2h_weight * h2h["avg_goals"]
        scale = target_tot / model_tot
        lam_home *= scale
        lam_away *= scale

    lam_home = clamp(lam_home, 0.25, 3.80)
    lam_away = clamp(lam_away, 0.25, 3.60)

    # Blend 35% Ridge-regularized Maher/Dixon-Coles MLE latent strength when available for this league
    mle_active = False
    dc_rho = DIXON_COLES_RHO
    if league_mle and home_id in (league_mle.get("att") or {}) and away_id in (league_mle.get("att") or {}):
        mle_lh = clamp(math.exp(league_mle["mu"] + league_mle["h_adv"] + league_mle["att"][home_id] + league_mle["def"][away_id]), 0.25, 3.60)
        mle_la = clamp(math.exp(league_mle["mu"] + league_mle["att"][away_id] + league_mle["def"][home_id]), 0.25, 3.30)
        lam_home = 0.65 * lam_home + 0.35 * mle_lh
        lam_away = 0.65 * lam_away + 0.35 * mle_la
        dc_rho = float(league_mle.get("rho", DIXON_COLES_RHO))
        mle_active = True

    # 9x9 Gamma-Poisson overdispersion mixture + Dixon-Coles low-score correlation
    norm_matrix = build_gamma_poisson_dc_matrix(lam_home, lam_away, rho=dc_rho, max_g=MAX_GOALS_MATRIX)

    p_home = p_draw = p_away = 0.0
    p_over15 = p_over25 = p_under35 = 0.0
    p_btts_yes = 0.0
    flat_scores: List[Tuple[float, str]] = []

    for i in range(MAX_GOALS_MATRIX):
        for j in range(MAX_GOALS_MATRIX):
            p = norm_matrix[i][j]
            if i <= 5 and j <= 5:
                flat_scores.append((p, f"{i}-{j}"))
            if i > j:
                p_home += p
            elif i == j:
                p_draw += p
            else:
                p_away += p
            tot = i + j
            if tot >= 2:
                p_over15 += p
            if tot >= 3:
                p_over25 += p
            if tot <= 3:
                p_under35 += p
            if i > 0 and j > 0:
                p_btts_yes += p

    flat_scores.sort(key=lambda x: x[0], reverse=True)
    top_scores = [{"score": sc, "pct": round(pv * 100.0, 1)} for pv, sc in flat_scores[:3]]

    # Empirical blend (80% Poisson + 20% empirical weighted form) for realism
    emp_over15 = (home_overall["over_15_rate"] + away_overall["over_15_rate"]) / 2.0
    emp_btts = (home_overall["btts_rate"] + away_overall["btts_rate"]) / 2.0
    if h2h["count"] >= 2 and not h2h["age_warning"]:
        emp_over15 = 0.7 * emp_over15 + 0.3 * (h2h["over_15_rate"] / 100.0)
        emp_btts = 0.7 * emp_btts + 0.3 * (h2h["btts_rate"] / 100.0)

    # Blend with vig-free Market Consensus using Adaptive Ensemble weights (optimal ~55/45 when model ≈ market)
    w_model = clamp(float(ensemble_model_weight or 0.55), 0.42, 0.72)
    w_market = round(1.0 - w_model, 2)
    mc = market_consensus if (market_consensus and market_consensus.get("available")) else None
    market_refs: Dict[str, Optional[float]] = {}
    if mc:
        mh = mc.get("home_pct")
        md = mc.get("draw_pct")
        ma = mc.get("away_pct")
        if mh is not None and md is not None and ma is not None:
            p_home_m, p_draw_m, p_away_m = mh / 100.0, md / 100.0, ma / 100.0
            market_refs["home_win"] = mh
            market_refs["draw"] = md
            market_refs["away_win"] = ma
            market_refs["double_chance_1x"] = round(mh + md, 1)
            market_refs["double_chance_x2"] = round(md + ma, 1)
            p_h_pool = log_odds_pool(p_home, p_home_m, w_model)
            p_d_pool = log_odds_pool(p_draw, p_draw_m, w_model)
            p_a_pool = log_odds_pool(p_away, p_away_m, w_model)
            p_sum = max(1e-6, p_h_pool + p_d_pool + p_a_pool)
            p_home, p_draw, p_away = p_h_pool / p_sum, p_d_pool / p_sum, p_a_pool / p_sum
        ou_line = mc.get("over_under_line")
        if ou_line in (2.5, 3.5) and mc.get("over_pct") is not None:
            target_over = clamp(float(mc["over_pct"]) / 100.0, 0.08, 0.92)
            lo, hi = 0.6, 5.2
            for _ in range(18):
                mid = (lo + hi) / 2.0
                if poisson_sf_ge(mid, float(ou_line)) < target_over:
                    lo = mid
                else:
                    hi = mid
            mkt_lam = (lo + hi) / 2.0
            m_over15 = poisson_sf_ge(mkt_lam, 1.5)
            m_over25 = poisson_sf_ge(mkt_lam, 2.5)
            m_under35 = max(0.05, 1.0 - poisson_sf_ge(mkt_lam, 3.5))
            market_refs["over_15"] = round(m_over15 * 100.0, 1)
            market_refs["over_25"] = round(m_over25 * 100.0, 1)
            market_refs["under_35"] = round(m_under35 * 100.0, 1)
            p_over15 = log_odds_pool(p_over15, m_over15, w_model)
            p_over25 = log_odds_pool(p_over25, m_over25, w_model)
            p_under35 = log_odds_pool(p_under35, m_under35, w_model)

    # Apply Temperature Scaling + mild goal-bias correction (cures measured -3.7% btts / -2.9% o15 / +4.0% u35)
    o15_raw = apply_temperature_scaling((0.82 * p_over15 + 0.18 * emp_over15) * 0.965, logit_temp)
    btts_raw = apply_temperature_scaling((0.82 * p_btts_yes + 0.18 * emp_btts) * 0.945, logit_temp)

    raw_probs: Dict[str, Tuple[float, float]] = {
        "double_chance_1x": (apply_temperature_scaling(p_home + p_draw, logit_temp), p_home + p_draw),
        "double_chance_x2": (apply_temperature_scaling(p_draw + p_away, logit_temp), p_draw + p_away),
        "over_15": (o15_raw, emp_over15),
        "over_25": (apply_temperature_scaling(p_over25, logit_temp), p_over25),
        "under_35": (apply_temperature_scaling(p_under35, logit_temp), p_under35),
        "btts_yes": (btts_raw, emp_btts),
        "btts_no": (1.0 - btts_raw, 1.0 - emp_btts),
        "home_win": (apply_temperature_scaling(p_home, logit_temp), p_home),
        "draw": (apply_temperature_scaling(p_draw, logit_temp), p_draw),
        "away_win": (apply_temperature_scaling(p_away, logit_temp), p_away),
    }

    sample_ok = home_overall["sample_size"] >= 4 and away_overall["sample_size"] >= 4
    has_congestion = home_congestion["alert"] or away_congestion["alert"]
    xg_total = round(lam_home + lam_away, 2)

    probabilities: List[Dict[str, Any]] = []
    offsets = calibration_offsets or {}
    for key, (val, emp_ref) in raw_probs.items():
        base_pct = int(round(clamp(val * 100.0, 8.0, 94.0)))
        cal_adj = int(clamp(offsets.get(key, 0), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
        pct = int(clamp(base_pct + cal_adj, 8.0, 94.0))
        mkt_ref = market_refs.get(key)
        value_edge = round(pct - mkt_ref, 1) if mkt_ref is not None else None
        gap = abs(val - emp_ref)
        conf = determine_confidence(pct, sample_ok, h2h["age_warning"], has_congestion, gap)
        meta = MARKET_META[key]
        reason = fallback_reason_ar(
            key,
            pct,
            fixture["home"]["name_ar"],
            fixture["away"]["name_ar"],
            home_split if home_split["sample_size"] >= 2 else home_overall,
            away_split if away_split["sample_size"] >= 2 else away_overall,
            h2h,
            xg_total,
        )
        probabilities.append(
            {
                "market_key": key,
                "label_ar": meta["label_ar"],
                "short_ar": meta["short_ar"],
                "category": meta["category"],
                "probability": pct,
                "base_probability": base_pct,
                "calibration_offset": cal_adj,
                "market_implied_pct": mkt_ref,
                "value_edge": value_edge,
                "confidence": conf,
                "confidence_ar": confidence_label_ar(conf),
                "reason_ar": reason,
            }
        )

    probabilities.sort(key=lambda p: p["probability"], reverse=True)

    # High-Variance / No-Bet Filter (protects Safe Coupon & warns users)
    nb_reasons: List[str] = []
    if home_overall["sample_size"] < 3 or away_overall["sample_size"] < 3:
        nb_reasons.append("حجم عينة المباريات الأخيرة صغير جداً")
    if home_congestion["alert"] and away_congestion["alert"]:
        nb_reasons.append("كلا الفريقين يعاني من ضغط مباريات حاد")
    if lineups and (lineups.get("home_rotation_alert") or lineups.get("away_rotation_alert")):
        nb_reasons.append("تدوير كبير في التشكيلة الأساسية")
    max_mkt_gap = max(
        [abs(p["value_edge"]) for p in probabilities if p["market_key"] in ("home_win", "away_win") and p.get("value_edge") is not None] or [0.0]
    )
    if max_mkt_gap >= 16.0:
        nb_reasons.append(f"تباين مرتفع بين النموذج والسوق ({max_mkt_gap:.1f}%)")
    no_bet_block = {"flagged": len(nb_reasons) > 0, "reasons_ar": nb_reasons, "max_market_gap": round(max_mkt_gap, 1)}

    return {
        **{k: v for k, v in fixture.items() if k != "fixture_id_num"},
        "_cal_offsets": offsets,
        "stats": {
            "xg_home": round(lam_home, 2),
            "xg_away": round(lam_away, 2),
            "xg_total": xg_total,
            "model_engine": "ml_ensemble_v6",
            "mle_active": mle_active,
            "dc_rho": round(dc_rho, 2),
            "top_scores": top_scores,
            "ensemble_model_weight": round(w_model, 2),
            "elo": {
                "home": int(round(h_elo_val)),
                "away": int(round(a_elo_val)),
                "diff": int(round(h_elo_val - a_elo_val)),
            },
            "no_bet": no_bet_block,
            "home_form": home_overall,
            "home_split": home_split,
            "away_form": away_overall,
            "away_split": away_split,
            "h2h": h2h,
            "congestion": {
                "home": home_congestion,
                "away": away_congestion,
                "any": has_congestion,
            },
            "standings": standings or {"available": False},
            "season_baseline": season_baseline,
            "sos": {
                "home": home_sos or {"available": False},
                "away": away_sos or {"available": False},
            },
            "market_consensus": mc or {"available": False},
            "lineups": lineups or {"confirmed": False},
            "injuries": injuries or {"available": False},
        },
        "probabilities": probabilities,
        "top_pick": probabilities[0],
        "ai_summary_ar": (
            f"توقعات الأهداف الإجمالية تبلغ {xg_total:.1f} هدفاً؛ "
            f"وأعلى احتمال تاريخي هو {probabilities[0]['short_ar']} بنسبة {probabilities[0]['probability']}%."
        ),
        "ai_validated": False,
    }


# ---------------------------------------------------------------------------
# Gemini API Batched Structured JSON Enhancement
# ---------------------------------------------------------------------------
def enhance_with_gemini(
    matches: List[Dict[str, Any]],
    api_key: str,
    model: str,
    learning_summary: Optional[Dict[str, Any]] = None,
) -> Tuple[bool, str, Optional[List[Dict[str, Any]]], Optional[str]]:
    """
    Send ALL matches in ONE batched request to Gemini with Structured JSON Output.
    Gemini validates confidence levels, applies small bounded context adjustments (-4..+4),
    writes concise 1-sentence Arabic explanations, suggests the 3 daily smart coupons,
    AND reflects briefly on recent market calibration biases.

    Returns (gemini_used, status_code_or_label, ai_coupons_raw, learning_reflection_ar).
    """
    if not matches:
        return False, "no_matches", None, None
    if is_placeholder_key(api_key):
        return False, "missing_key", None, None

    model = (model or DEFAULT_GEMINI_MODEL).strip()

    compact_payload = []
    for m in matches:
        compact_payload.append(
            {
                "match_id": m["id"],
                "league": m["league"]["name_ar"],
                "home": m["home"]["name_ar"],
                "away": m["away"]["name_ar"],
                "xg_home": m["stats"]["xg_home"],
                "xg_away": m["stats"]["xg_away"],
                "home_form": m["stats"]["home_form"]["pills"],
                "away_form": m["stats"]["away_form"]["pills"],
                "home_split_gf_ga": [
                    m["stats"]["home_split"]["weighted_gf"],
                    m["stats"]["home_split"]["weighted_ga"],
                ],
                "away_split_gf_ga": [
                    m["stats"]["away_split"]["weighted_gf"],
                    m["stats"]["away_split"]["weighted_ga"],
                ],
                "h2h_count": m["stats"]["h2h"]["count"],
                "h2h_avg_goals": m["stats"]["h2h"]["avg_goals"],
                "h2h_btts_rate": m["stats"]["h2h"]["btts_rate"],
                "h2h_age_warning": m["stats"]["h2h"]["age_warning"],
                "congestion_home": m["stats"]["congestion"]["home"]["alert"],
                "congestion_away": m["stats"]["congestion"]["away"]["alert"],
                "standings_rank": [
                    (m["stats"].get("standings", {}).get("home") or {}).get("rank"),
                    (m["stats"].get("standings", {}).get("away") or {}).get("rank"),
                ],
                "sos_label": [
                    (m["stats"].get("sos", {}).get("home") or {}).get("label_ar"),
                    (m["stats"].get("sos", {}).get("away") or {}).get("label_ar"),
                ],
                "proxy_xg": [
                    (m["stats"].get("advanced_metrics", {}).get("home") or {}).get("proxy_xg"),
                    (m["stats"].get("advanced_metrics", {}).get("away") or {}).get("proxy_xg"),
                ],
                "possession_avg": [
                    (m["stats"].get("advanced_metrics", {}).get("home") or {}).get("possession_pct"),
                    (m["stats"].get("advanced_metrics", {}).get("away") or {}).get("possession_pct"),
                ],
                "first_half_goal_rate": [
                    (m["stats"].get("advanced_metrics", {}).get("home") or {}).get("first_half_goal_rate"),
                    (m["stats"].get("advanced_metrics", {}).get("away") or {}).get("first_half_goal_rate"),
                ],
                "market_move_signal": (m["stats"].get("market_consensus") or {}).get("movement_signal_ar"),
                "injuries_count": [
                    len((m["stats"].get("injuries") or {}).get("home") or []),
                    len((m["stats"].get("injuries") or {}).get("away") or []),
                ],
                "base_probabilities": [
                    {
                        "market_key": p["market_key"],
                        "probability": p["probability"],
                        "confidence": p["confidence"],
                    }
                    for p in m["probabilities"]
                ],
            }
        )

    calibration_note = ""
    if learning_summary and learning_summary.get("total_graded", 0) > 0:
        bias_list = [
            {
                "market": m["market_key"],
                "count": m["count"],
                "avg_pred": m["avg_predicted"],
                "actual": m["actual_rate"],
                "bias": m["bias"],
                "offset_applied": m["calibration_adjustment"],
            }
            for m in (learning_summary.get("markets") or [])
            if m.get("count", 0) > 0
        ]
        if bias_list:
            calibration_note = (
                "\nملخص الانحياز التاريخي للموديل (انتبه للأسواق ذات الانحياز السالب عند تقييم الثقة):\n"
                + json.dumps(bias_list, ensure_ascii=False)
                + "\n"
            )

    prompt = (
        "أنت محلل إحصائي محترف لكرة القدم. لديك بيانات وإحصاءات جاهزة ونسب احتمالات محسوبة برمجياً "
        "لكل مباراة. لا تقم بإعادة حساب الرياضيات من الصفر ولا تستخدم أبداً كلمات مثل 'مضمون' أو 'ضمان'.\n"
        "المطلوب:\n"
        "1) لكل مباراة: ملخص عربي موجز من جملة واحدة (summary_ar)، ولكل سوق في base_probabilities "
        "التحقق من مستوى الثقة (high / medium / low)، واقتراح تعديل طفيف جداً عند الضرورة فقط (adjustment بين -4 و +4)، "
        "وكتابة سبب عربي مختصر واحترافي من جملة واحدة (reason_ar).\n"
        "2) بناء 3 كوبونات ذكية يومية (coupons) إذا كان عدد المباريات >= 3:\n"
        "   - safe (الكوبون الآمن): 3 مباريات مختلفة بأعلى احتمالية (>=80% إن توفرت) وثقة عالية.\n"
        "   - goals (كوبون الأهداف): 3 إلى 4 مباريات مختلفة في أسواق الأهداف فقط (over_15, under_35, over_25, btts_yes, btts_no).\n"
        "   - balanced (الكوبون المتوازن): 3 إلى 4 مباريات مختلفة ومتنوعة في الأسواق والبطولات مع تقليل التكرار.\n"
        "   ممنوع تكرار نفس match_id داخل الكوبون الواحد، واكتب summary_ar موجزاً من جملة واحدة لكل كوبون.\n"
        "3) كتابة جملة عربية واحدة (learning_reflection_ar) تلخص ماذا تعلّم النظام من أداء الأسواق السابق أو ماذا سيراقب لاحقاً.\n"
        + calibration_note
        + "\nالبيانات:\n"
        + json.dumps(compact_payload, ensure_ascii=False)
    )

    schema = {
        "type": "OBJECT",
        "properties": {
            "learning_reflection_ar": {"type": "STRING"},
            "matches": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "match_id": {"type": "STRING"},
                        "summary_ar": {"type": "STRING"},
                        "picks": {
                            "type": "ARRAY",
                            "items": {
                                "type": "OBJECT",
                                "properties": {
                                    "market_key": {"type": "STRING"},
                                    "confidence": {
                                        "type": "STRING",
                                        "enum": ["high", "medium", "low"],
                                    },
                                    "adjustment": {"type": "INTEGER"},
                                    "reason_ar": {"type": "STRING"},
                                },
                                "required": ["market_key", "confidence", "adjustment", "reason_ar"],
                            },
                        },
                    },
                    "required": ["match_id", "summary_ar", "picks"],
                },
            },
            "coupons": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "id": {
                            "type": "STRING",
                            "enum": ["safe", "goals", "balanced"],
                        },
                        "summary_ar": {"type": "STRING"},
                        "picks": {
                            "type": "ARRAY",
                            "items": {
                                "type": "OBJECT",
                                "properties": {
                                    "match_id": {"type": "STRING"},
                                    "market_key": {"type": "STRING"},
                                },
                                "required": ["match_id", "market_key"],
                            },
                        },
                    },
                    "required": ["id", "summary_ar", "picks"],
                },
            },
        },
        "required": ["matches", "coupons"],
    }

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.25,
            "responseMimeType": "application/json",
            "responseSchema": schema,
        },
    }

    models_to_try = [model]
    if GEMINI_FALLBACK_MODEL not in models_to_try:
        models_to_try.append(GEMINI_FALLBACK_MODEL)

    parsed: Optional[Dict[str, Any]] = None
    last_status = "error"
    used_model = model

    for candidate in models_to_try:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(candidate)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        try:
            resp = http_post_json(url, payload, headers={"Content-Type": "application/json"}, timeout=120)
            text = (
                resp.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            if not text:
                raise ValueError("Empty text response from Gemini API.")
            parsed = json.loads(text)
            used_model = candidate
            break
        except urllib.error.HTTPError as exc:
            err_detail = ""
            try:
                raw_err = exc.read().decode("utf-8", errors="replace")
                err_json = json.loads(raw_err)
                err_detail = err_json.get("error", {}).get("message", raw_err[:240])
            except Exception:
                err_detail = str(exc.reason)

            if exc.code == 404:
                print(
                    f"[warn] Gemini model '{candidate}' not found (HTTP 404): {err_detail}. "
                    f"Update GEMINI_MODEL (default: {DEFAULT_GEMINI_MODEL}).",
                    file=sys.stderr,
                )
                last_status = "model_not_found_404"
            elif exc.code == 429:
                print(
                    f"[warn] Gemini rate limit / quota exceeded (HTTP 429) for model '{candidate}': {err_detail}.",
                    file=sys.stderr,
                )
                last_status = "rate_limited_429"
            else:
                print(
                    f"[warn] Gemini API HTTP {exc.code} for model '{candidate}': {err_detail}.",
                    file=sys.stderr,
                )
                last_status = f"http_{exc.code}"
            if exc.code in {404, 429, 503} and candidate != models_to_try[-1]:
                print(f"[info] Retrying Gemini batch with fallback model '{models_to_try[-1]}'...", file=sys.stderr)
                continue
            print("[warn] Saving local Poisson probabilities instead.", file=sys.stderr)
            return False, last_status, None, None
        except Exception as exc:
            print(
                f"[warn] Gemini batch enhancement skipped ({exc}). Using local Arabic reasoning.",
                file=sys.stderr,
            )
            return False, "error", None, None

    if parsed is None:
        return False, last_status, None, None

    by_id = {str(item.get("match_id")): item for item in parsed.get("matches", [])}
    applied = 0
    for m in matches:
        ai_item = by_id.get(m["id"])
        if not ai_item:
            continue
        if ai_item.get("summary_ar"):
            m["ai_summary_ar"] = str(ai_item["summary_ar"]).strip()
        pick_map = {p.get("market_key"): p for p in ai_item.get("picks", [])}
        for prob in m["probabilities"]:
            ai_p = pick_map.get(prob["market_key"])
            if not ai_p:
                continue
            adj = int(clamp(float(ai_p.get("adjustment", 0)), -4.0, 4.0))
            prob["probability"] = int(clamp(prob["probability"] + adj, 8, 94))
            conf = ai_p.get("confidence", prob["confidence"])
            if conf in {"high", "medium", "low"}:
                prob["confidence"] = conf
                prob["confidence_ar"] = confidence_label_ar(conf)
            if ai_p.get("reason_ar"):
                prob["reason_ar"] = str(ai_p["reason_ar"]).strip()
        m["probabilities"].sort(key=lambda p: p["probability"], reverse=True)
        m["top_pick"] = m["probabilities"][0]
        m["ai_validated"] = True
        applied += 1

    print(f"[info] Gemini ({used_model}) validated and enriched {applied}/{len(matches)} matches in 1 batched request.")
    ai_coupons_raw = parsed.get("coupons") if isinstance(parsed.get("coupons"), list) else None
    learning_reflection = str(parsed.get("learning_reflection_ar") or "").strip() or None
    return (applied > 0), ("ok" if applied > 0 else "empty_match_set"), ai_coupons_raw, learning_reflection


# ---------------------------------------------------------------------------
# Smart AI Coupons Engine (Deterministic Math + Gemini Selection/Validation)
# ---------------------------------------------------------------------------
GOAL_MARKET_KEYS = {"over_15", "over_25", "under_35", "btts_yes", "btts_no"}

COUPON_META: Dict[str, Dict[str, Any]] = {
    "safe": {
        "title_ar": "الكوبون الآمن",
        "badge_ar": "آمن",
        "target_count": 3,
        "default_summary_ar": "ثلاث مباريات مختارة بأعلى احتمالية تاريخية ومستوى ثقة مرتفع لتقليل المخاطر.",
    },
    "goals": {
        "title_ar": "كوبون الأهداف",
        "badge_ar": "أهداف",
        "target_count": 4,
        "default_summary_ar": "تجميعة مركّزة على أسواق الأهداف الأكثر اتساقاً مع معدلات التسجيل المتوقعة (xG) والمواجهات المباشرة.",
    },
    "balanced": {
        "title_ar": "الكوبون المتوازن",
        "badge_ar": "متوازن",
        "target_count": 4,
        "default_summary_ar": "تشكيلة متنوعة بين بطولات وأسواق مختلفة لتحقيق توازن بين جودة الاحتمالات وتقليل التكرار.",
    },
}


def _evaluate_pick_hit(market_key: str, match: Dict[str, Any]) -> Optional[bool]:
    if match.get("status") != "finished":
        return None
    score = match.get("score") or {}
    if score.get("home") is None or score.get("away") is None:
        return None
    return evaluate_market_outcome(market_key, int(score["home"]), int(score["away"]))


def _format_coupon_pick(match: Dict[str, Any], prob_obj: Dict[str, Any]) -> Dict[str, Any]:
    hit = _evaluate_pick_hit(prob_obj["market_key"], match)
    return {
        "match_id": match["id"],
        "kickoff": match.get("kickoff"),
        "league_ar": (match.get("league") or {}).get("name_ar", ""),
        "home_name_ar": (match.get("home") or {}).get("name_ar", ""),
        "away_name_ar": (match.get("away") or {}).get("name_ar", ""),
        "home_logo": (match.get("home") or {}).get("logo", ""),
        "away_logo": (match.get("away") or {}).get("logo", ""),
        "market_key": prob_obj["market_key"],
        "market_label_ar": prob_obj["label_ar"],
        "market_short_ar": prob_obj["short_ar"],
        "probability": int(prob_obj["probability"]),
        "confidence": prob_obj.get("confidence", "medium"),
        "confidence_ar": prob_obj.get("confidence_ar", confidence_label_ar("medium")),
        "status": match.get("status", "upcoming"),
        "score": match.get("score") or {"home": None, "away": None},
        "hit": hit,
    }


def _finalize_coupon(
    coupon_id: str,
    picks: List[Dict[str, Any]],
    summary_ar: str,
    ai_validated: bool,
) -> Dict[str, Any]:
    meta = COUPON_META[coupon_id]
    n = len(picks)
    avg_prob = round(sum(p["probability"] for p in picks) / n, 1) if n else 0.0
    combined = 1.0
    for p in picks:
        combined *= max(0.01, min(0.99, p["probability"] / 100.0))
    combined_pct = round(combined * 100.0, 1)

    high_cnt = sum(1 for p in picks if p["confidence"] == "high")
    if combined_pct >= 58.0 and high_cnt >= max(2, n - 1):
        conf = "high"
    elif combined_pct >= 38.0:
        conf = "medium"
    else:
        conf = "low"

    hits = [p["hit"] for p in picks]
    if n > 0 and all(h is not None for h in hits):
        coupon_status = "won" if all(h is True for h in hits) else "lost"
    elif any(p["status"] == "live" for p in picks):
        coupon_status = "live"
    else:
        coupon_status = "pending"

    return {
        "id": coupon_id,
        "title_ar": meta["title_ar"],
        "badge_ar": meta["badge_ar"],
        "summary_ar": (summary_ar or meta["default_summary_ar"]).strip(),
        "ai_validated": ai_validated,
        "match_count": n,
        "average_probability": avg_prob,
        "combined_probability": combined_pct,
        "confidence": conf,
        "confidence_ar": confidence_label_ar(conf),
        "status": coupon_status,
        "picks": picks,
    }


def build_default_coupons(
    matches: List[Dict[str, Any]],
    learning_summary: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Deterministic fallback coupon builder with Safe Coupon Variance Filter (avoids stale H2H, congestion & negative-bias markets)."""
    if len(matches) < 3:
        return []

    active = [m for m in matches if m.get("status") in {"upcoming", "live"}]
    pool = active if len(active) >= 3 else list(matches)
    used_ids: set[str] = set()
    coupons: List[Dict[str, Any]] = []

    bias_map: Dict[str, float] = {}
    if learning_summary:
        for mk_obj in (learning_summary.get("markets") or []):
            bias_map[mk_obj["market_key"]] = float(mk_obj.get("bias", 0.0))

    # 1) SAFE COUPON (3 distinct matches, highest probability + Variance Filter:
    #    prefer fresh H2H, no congestion, non-negative historical bias, distinct leagues)
    safe_cands = []
    for m in pool:
        probs = m.get("probabilities") or []
        if not probs:
            continue
        top = probs[0]
        h2h_ok = not bool((m.get("stats") or {}).get("h2h", {}).get("age_warning"))
        rest_ok = not bool((m.get("stats") or {}).get("congestion", {}).get("any"))
        nb_ok = not bool((m.get("stats") or {}).get("no_bet", {}).get("flagged"))
        bias_ok = bias_map.get(top.get("market_key", ""), 0.0) >= -2.0
        score = (
            1 if nb_ok else 0,
            1 if (h2h_ok and rest_ok) else 0,
            1 if top.get("confidence") == "high" else 0,
            1 if bias_ok else 0,
            top.get("probability", 0),
            -(m.get("league", {}).get("priority", 50)),
        )
        safe_cands.append((score, m, top))
    safe_cands.sort(key=lambda x: x[0], reverse=True)
    safe_picks: List[Dict[str, Any]] = []
    safe_seen: set[str] = set()
    safe_leagues: set[str] = set()
    # Pass 1: distinct leagues when enough candidates exist
    for _, m, p in safe_cands:
        lg = (m.get("league") or {}).get("name_ar", "")
        if m["id"] in safe_seen or (lg and lg in safe_leagues and len(safe_cands) >= 5):
            continue
        safe_picks.append(_format_coupon_pick(m, p))
        safe_seen.add(m["id"])
        used_ids.add(m["id"])
        if lg:
            safe_leagues.add(lg)
        if len(safe_picks) >= 3:
            break
    if len(safe_picks) < 3:
        for _, m, p in safe_cands:
            if m["id"] in safe_seen:
                continue
            safe_picks.append(_format_coupon_pick(m, p))
            safe_seen.add(m["id"])
            used_ids.add(m["id"])
            if len(safe_picks) >= 3:
                break
    if len(safe_picks) >= 3:
        coupons.append(_finalize_coupon("safe", safe_picks, COUPON_META["safe"]["default_summary_ar"], False))

    # 2) GOALS COUPON (3-4 distinct matches, goal markets only, prefer unused matches)
    goal_cands = []
    for m in pool:
        goal_probs = [p for p in (m.get("probabilities") or []) if p.get("market_key") in GOAL_MARKET_KEYS]
        if not goal_probs:
            continue
        best_g = max(goal_probs, key=lambda x: (1 if x.get("confidence") == "high" else 0, x.get("probability", 0)))
        unused_bonus = 1 if m["id"] not in used_ids else 0
        goal_cands.append(((unused_bonus, best_g.get("probability", 0), 1 if best_g.get("confidence") == "high" else 0), m, best_g))
    goal_cands.sort(key=lambda x: x[0], reverse=True)
    goal_target = 4 if len(goal_cands) >= 4 else 3
    goal_picks: List[Dict[str, Any]] = []
    goal_seen: set[str] = set()
    for _, m, p in goal_cands:
        if m["id"] in goal_seen:
            continue
        goal_picks.append(_format_coupon_pick(m, p))
        goal_seen.add(m["id"])
        used_ids.add(m["id"])
        if len(goal_picks) >= goal_target:
            break
    if len(goal_picks) >= 3:
        coupons.append(_finalize_coupon("goals", goal_picks, COUPON_META["goals"]["default_summary_ar"], False))

    # 3) BALANCED COUPON (3-4 distinct matches diversified across leagues & markets)
    bal_cands = []
    for m in pool:
        probs = [p for p in (m.get("probabilities") or []) if p.get("probability", 0) >= 62]
        if not probs:
            probs = m.get("probabilities") or []
        if not probs:
            continue
        bal_cands.append((m, probs))
    bal_cands.sort(key=lambda item: (0 if item[0]["id"] not in used_ids else 1, -max(p.get("probability", 0) for p in item[1])))

    bal_target = 4 if len(pool) >= 4 else 3
    bal_picks: List[Dict[str, Any]] = []
    bal_seen: set[str] = set()
    used_leagues: set[str] = set()
    used_markets: set[str] = set()

    # Pass 1: prefer distinct leagues & distinct markets
    for m, probs in bal_cands:
        lg = (m.get("league") or {}).get("name_ar", "")
        if m["id"] in bal_seen or (lg and lg in used_leagues and len(bal_cands) > bal_target):
            continue
        chosen = next((p for p in probs if p["market_key"] not in used_markets), probs[0])
        bal_picks.append(_format_coupon_pick(m, chosen))
        bal_seen.add(m["id"])
        if lg:
            used_leagues.add(lg)
        used_markets.add(chosen["market_key"])
        if len(bal_picks) >= bal_target:
            break

    # Pass 2: fill any remaining slots up to bal_target
    if len(bal_picks) < bal_target:
        for m, probs in bal_cands:
            if m["id"] in bal_seen:
                continue
            chosen = next((p for p in probs if p["market_key"] not in used_markets), probs[0])
            bal_picks.append(_format_coupon_pick(m, chosen))
            bal_seen.add(m["id"])
            used_markets.add(chosen["market_key"])
            if len(bal_picks) >= bal_target:
                break

    if len(bal_picks) >= 3:
        coupons.append(_finalize_coupon("balanced", bal_picks, COUPON_META["balanced"]["default_summary_ar"], False))

    return coupons


def build_and_validate_coupons(
    matches: List[Dict[str, Any]],
    ai_coupons_raw: Optional[List[Dict[str, Any]]] = None,
    learning_summary: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Build the 3 daily coupons, adopting valid Gemini selections & Arabic rationales while recalculating all math in Python."""
    defaults = build_default_coupons(matches, learning_summary=learning_summary)
    if not defaults:
        return []
    if not ai_coupons_raw:
        return defaults

    by_id = {m["id"]: m for m in matches}
    ai_map = {str(c.get("id")): c for c in ai_coupons_raw if isinstance(c, dict) and c.get("id") in COUPON_META}
    result: List[Dict[str, Any]] = []

    for fallback_c in defaults:
        cid = fallback_c["id"]
        ai_c = ai_map.get(cid)
        if not ai_c:
            result.append(fallback_c)
            continue

        raw_picks = ai_c.get("picks") or []
        valid_picks: List[Dict[str, Any]] = []
        seen_matches: set[str] = set()
        for rp in raw_picks:
            mid = str(rp.get("match_id") or "")
            mkey = str(rp.get("market_key") or "")
            if mid in seen_matches or mid not in by_id:
                continue
            if cid == "goals" and mkey not in GOAL_MARKET_KEYS:
                continue
            match_obj = by_id[mid]
            prob_obj = next((p for p in (match_obj.get("probabilities") or []) if p.get("market_key") == mkey), None)
            if not prob_obj:
                continue
            valid_picks.append(_format_coupon_pick(match_obj, prob_obj))
            seen_matches.add(mid)

        min_len = 3
        max_len = 3 if cid == "safe" else 4
        # Enforce strict quality bar on the safe coupon (no weak picks when >=80% picks exist)
        safe_ok = True
        if cid == "safe" and valid_picks:
            avg_p = sum(p["probability"] for p in valid_picks) / len(valid_picks)
            if avg_p + 2.0 < fallback_c["average_probability"]:
                safe_ok = False
        raw_summary = str(ai_c.get("summary_ar") or fallback_c["summary_ar"]).strip()
        if any(bad in raw_summary for bad in ("ضمان", "مضمون", "أكيد 100")):
            raw_summary = fallback_c["summary_ar"]

        if safe_ok and min_len <= len(valid_picks) <= max_len:
            result.append(_finalize_coupon(cid, valid_picks, raw_summary, True))
        else:
            result.append(fallback_c)

    return result


def refresh_coupon_statuses(coupons: List[Dict[str, Any]], matches: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Sync live/finished scores & hit/miss icons inside existing coupons during hourly light runs."""
    by_id = {m["id"]: m for m in matches}
    refreshed: List[Dict[str, Any]] = []
    for c in coupons or []:
        cid = c.get("id")
        if cid not in COUPON_META:
            continue
        updated_picks: List[Dict[str, Any]] = []
        for p in c.get("picks", []):
            m = by_id.get(p.get("match_id"))
            if not m:
                updated_picks.append(p)
                continue
            prob_obj = {
                "market_key": p["market_key"],
                "label_ar": p["market_label_ar"],
                "short_ar": p["market_short_ar"],
                "probability": p["probability"],
                "confidence": p.get("confidence", "medium"),
                "confidence_ar": p.get("confidence_ar", confidence_label_ar("medium")),
            }
            updated_picks.append(_format_coupon_pick(m, prob_obj))
        refreshed.append(
            _finalize_coupon(
                cid,
                updated_picks,
                c.get("summary_ar", ""),
                bool(c.get("ai_validated", False)),
            )
        )
    return refreshed


# ---------------------------------------------------------------------------
# Track Record Evaluation
# ---------------------------------------------------------------------------
def evaluate_market_outcome(market_key: str, home_goals: int, away_goals: int) -> bool:
    tot = home_goals + away_goals
    if market_key == "home_win":
        return home_goals > away_goals
    if market_key == "draw":
        return home_goals == away_goals
    if market_key == "away_win":
        return away_goals > home_goals
    if market_key == "double_chance_1x":
        return home_goals >= away_goals
    if market_key == "double_chance_x2":
        return away_goals >= home_goals
    if market_key == "over_15":
        return tot >= 2
    if market_key == "over_25":
        return tot >= 3
    if market_key == "under_35":
        return tot <= 3
    if market_key == "btts_yes":
        return home_goals > 0 and away_goals > 0
    if market_key == "btts_no":
        return home_goals == 0 or away_goals == 0
    return False


def update_track_record(
    prev_data: Optional[Dict[str, Any]],
    newly_merged_matches: List[Dict[str, Any]],
    now_iso: str,
    coupons: Optional[List[Dict[str, Any]]] = None,
    date_str: Optional[str] = None,
) -> Dict[str, Any]:
    """Update cumulative hit rate for finished picks >=80% and completed coupons without growing JSON unbounded."""
    default_tr = {
        "high_80_total": 0,
        "high_80_hits": 0,
        "hit_rate_80": 0.0,
        "medium_65_total": 0,
        "medium_65_hits": 0,
        "hit_rate_65": 0.0,
        "last_evaluated": now_iso,
        "recent_results": [],
        "evaluated_ids": [],
        "coupons_total": 0,
        "coupons_hits": 0,
        "coupons_hit_rate": 0.0,
        "coupons_by_type": {
            "safe": {"total": 0, "hits": 0, "hit_rate": 0.0},
            "goals": {"total": 0, "hits": 0, "hit_rate": 0.0},
            "balanced": {"total": 0, "hits": 0, "hit_rate": 0.0},
        },
        "recent_coupons": [],
        "evaluated_coupon_ids": [],
    }
    tr = dict(default_tr)
    if prev_data and isinstance(prev_data.get("track_record"), dict):
        old_tr = prev_data["track_record"]
        tr.update(old_tr)
        tr["recent_results"] = list(old_tr.get("recent_results", []))
        tr["evaluated_ids"] = list(old_tr.get("evaluated_ids", []))
        tr["recent_coupons"] = list(old_tr.get("recent_coupons", []))
        tr["evaluated_coupon_ids"] = list(old_tr.get("evaluated_coupon_ids", []))
        old_by_type = old_tr.get("coupons_by_type") or {}
        tr["coupons_by_type"] = {
            cid: {
                "total": int((old_by_type.get(cid) or {}).get("total", 0)),
                "hits": int((old_by_type.get(cid) or {}).get("hits", 0)),
                "hit_rate": float((old_by_type.get(cid) or {}).get("hit_rate", 0.0)),
            }
            for cid in ("safe", "goals", "balanced")
        }

    seen = set(tr["evaluated_ids"])

    # Evaluate finished matches from both previous snapshot & current merged snapshot
    candidate_matches: Dict[str, Dict[str, Any]] = {}
    if prev_data:
        for m in prev_data.get("matches", []):
            candidate_matches[m["id"]] = m
    for m in newly_merged_matches:
        candidate_matches[m["id"]] = m

    for m in candidate_matches.values():
        if m.get("status") != "finished":
            continue
        score = m.get("score") or {}
        if score.get("home") is None or score.get("away") is None:
            continue
        hg, ag = int(score["home"]), int(score["away"])
        top = m.get("top_pick")
        if not top:
            continue
        eval_id = f"{m['id']}:{top['market_key']}"
        if eval_id in seen:
            continue

        hit = evaluate_market_outcome(top["market_key"], hg, ag)
        prob = int(top.get("probability", 0))
        if prob >= 80:
            tr["high_80_total"] += 1
            if hit:
                tr["high_80_hits"] += 1
        if prob >= 65:
            tr["medium_65_total"] += 1
            if hit:
                tr["medium_65_hits"] += 1

        if prob >= 65:
            tr["recent_results"].insert(
                0,
                {
                    "match_id": m["id"],
                    "match_label": f"{m['home']['name_ar']} {hg}-{ag} {m['away']['name_ar']}",
                    "pick_ar": top["short_ar"],
                    "probability": prob,
                    "hit": hit,
                    "date": (m.get("kickoff") or now_iso)[:10],
                },
            )
            seen.add(eval_id)
            tr["evaluated_ids"].insert(0, eval_id)

    # Track completed daily coupons (won/lost) with full per-type & leg-level log
    seen_coupons = set(tr["evaluated_coupon_ids"])
    c_date = date_str or (prev_data.get("meta", {}).get("date") if prev_data else None) or now_iso[:10]
    for c in (coupons or []):
        st = c.get("status")
        if st not in {"won", "lost"}:
            continue
        cid = str(c.get("id") or "")
        cid_key = f"{c_date}:{cid}"
        if cid_key in seen_coupons:
            continue
        won = st == "won"
        picks = c.get("picks") or []
        hits_count = sum(1 for p in picks if p.get("hit") is True)
        tr["coupons_total"] = int(tr.get("coupons_total", 0)) + 1
        if won:
            tr["coupons_hits"] = int(tr.get("coupons_hits", 0)) + 1
        if cid in tr["coupons_by_type"]:
            tr["coupons_by_type"][cid]["total"] += 1
            if won:
                tr["coupons_by_type"][cid]["hits"] += 1

        tr["recent_coupons"].insert(
            0,
            {
                "key": cid_key,
                "date": c_date,
                "id": cid,
                "title_ar": c.get("title_ar", cid),
                "badge_ar": c.get("badge_ar", cid),
                "match_count": len(picks),
                "hits_count": hits_count,
                "won": won,
                "average_probability": float(c.get("average_probability", 0.0)),
                "combined_probability": float(c.get("combined_probability", 0.0)),
                "picks": [
                    {
                        "match_label": f"{p.get('home_name_ar', '')} × {p.get('away_name_ar', '')}",
                        "score": (
                            f"{p['score']['home']}-{p['score']['away']}"
                            if (p.get("score") or {}).get("home") is not None
                            and (p.get("score") or {}).get("away") is not None
                            else ""
                        ),
                        "market_short_ar": p.get("market_short_ar", ""),
                        "probability": int(p.get("probability", 0)),
                        "hit": bool(p.get("hit")),
                    }
                    for p in picks
                ],
            },
        )
        seen_coupons.add(cid_key)
        tr["evaluated_coupon_ids"].insert(0, cid_key)

    for cid, bucket in tr["coupons_by_type"].items():
        bucket["hit_rate"] = round((bucket["hits"] / bucket["total"]) * 100, 1) if bucket["total"] > 0 else 0.0

    tr["recent_coupons"] = tr["recent_coupons"][:30]
    tr["evaluated_coupon_ids"] = tr["evaluated_coupon_ids"][:MAX_EVALUATED_IDS]
    tr["coupons_hit_rate"] = (
        round((tr["coupons_hits"] / tr["coupons_total"]) * 100, 1) if tr.get("coupons_total", 0) > 0 else 0.0
    )

    tr["recent_results"] = tr["recent_results"][:MAX_RECENT_EVALUATIONS]
    tr["evaluated_ids"] = tr["evaluated_ids"][:MAX_EVALUATED_IDS]
    tr["hit_rate_80"] = (
        round((tr["high_80_hits"] / tr["high_80_total"]) * 100, 1) if tr["high_80_total"] > 0 else 0.0
    )
    tr["hit_rate_65"] = (
        round((tr["medium_65_hits"] / tr["medium_65_total"]) * 100, 1) if tr["medium_65_total"] > 0 else 0.0
    )
    tr["last_evaluated"] = now_iso
    return tr


# ---------------------------------------------------------------------------
# Realistic Mock Sample Data (Immediate UI Preview without API Keys)
# ---------------------------------------------------------------------------
def build_mock_dataset(date_str: str, now_iso: str) -> Dict[str, Any]:
    """Generate a rich, realistic sample dataset for today's date."""

    def make_form(pills: List[str], gf: float, ga: float, matches_spec: List[Tuple[str, str, int, int, str]]) -> Dict[str, Any]:
        pts = sum(3 if r == "W" else (1 if r == "D" else 0) for r in pills)
        o15 = sum(1 for _, _, x, y, _ in matches_spec if (x + y) >= 2) / max(1, len(matches_spec))
        btts = sum(1 for _, _, x, y, _ in matches_spec if x > 0 and y > 0) / max(1, len(matches_spec))
        return {
            "sample_size": len(matches_spec),
            "pills": pills,
            "weighted_gf": gf,
            "weighted_ga": ga,
            "avg_gf": gf,
            "avg_ga": ga,
            "over_15_rate": round(o15, 2),
            "btts_rate": round(btts, 2),
            "points": pts,
            "recent_matches": [
                {
                    "date": d,
                    "opponent": opp,
                    "venue": venue,
                    "gf": x,
                    "ga": y,
                    "result": "W" if x > y else ("D" if x == y else "L"),
                }
                for d, opp, x, y, venue in matches_spec
            ],
        }

    def mk_probs(specs: List[Tuple[str, int, str, str]]) -> List[Dict[str, Any]]:
        out = []
        for key, pct, conf, reason in specs:
            meta = MARKET_META[key]
            out.append(
                {
                    "market_key": key,
                    "label_ar": meta["label_ar"],
                    "short_ar": meta["short_ar"],
                    "category": meta["category"],
                    "probability": pct,
                    "confidence": conf,
                    "confidence_ar": confidence_label_ar(conf),
                    "reason_ar": reason,
                }
            )
        out.sort(key=lambda x: x["probability"], reverse=True)
        return out

    base_date = dt.datetime.strptime(date_str, "%Y-%m-%d")

    def kick(hour: int, minute: int) -> str:
        return (base_date + dt.timedelta(hours=hour, minutes=minute)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def d_ago(days: int) -> str:
        return (base_date - dt.timedelta(days=days)).strftime("%Y-%m-%d")

    matches: List[Dict[str, Any]] = [
        {
            "id": "mock-1001",
            "kickoff": kick(16, 30),
            "status": "upcoming",
            "status_short": "NS",
            "minute": None,
            "league": {
                "id": 39,
                "name": "Premier League",
                "name_ar": "الدوري الإنجليزي الممتاز",
                "country": "England",
                "logo": "",
                "priority": 4,
            },
            "home": {"id": 40, "name": "Liverpool", "name_ar": "ليفربول", "logo": ""},
            "away": {"id": 42, "name": "Arsenal", "name_ar": "أرسنال", "logo": ""},
            "score": {"home": None, "away": None},
            "stats": {
                "xg_home": 1.85,
                "xg_away": 1.32,
                "xg_total": 3.17,
                "home_form": make_form(
                    ["W", "W", "D", "W", "W"], 2.3, 0.8,
                    [(d_ago(4), "برايتون", 2, 1, "H"), (d_ago(9), "تشيلسي", 2, 1, "A"), (d_ago(15), "توتنهام", 1, 1, "H"), (d_ago(22), "وست هام", 3, 0, "A"), (d_ago(29), "أستون فيلا", 3, 1, "H")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "D", "W"], 2.6, 0.7,
                    [(d_ago(4), "برايتون", 2, 1, "H"), (d_ago(15), "توتنهام", 1, 1, "H"), (d_ago(29), "أستون فيلا", 3, 1, "H"), (d_ago(42), "نيوكاسل", 4, 0, "H"), (d_ago(55), "إيفرتون", 2, 0, "H")]
                ),
                "away_form": make_form(
                    ["W", "D", "W", "W", "L"], 1.9, 0.9,
                    [(d_ago(5), "نيوكاسل", 2, 0, "H"), (d_ago(11), "مانشستر يونايتد", 1, 1, "A"), (d_ago(18), "فولهام", 3, 1, "H"), (d_ago(25), "إيفرتون", 2, 0, "A"), (d_ago(33), "مانشستر سيتي", 1, 2, "A")]
                ),
                "away_split": make_form(
                    ["D", "W", "L", "W", "D"], 1.4, 1.0,
                    [(d_ago(11), "مانشستر يونايتد", 1, 1, "A"), (d_ago(25), "إيفرتون", 2, 0, "A"), (d_ago(33), "مانشستر سيتي", 1, 2, "A"), (d_ago(46), "وولفرهامبتون", 2, 1, "A"), (d_ago(60), "برينتفورد", 1, 1, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 2,
                    "draws": 2,
                    "away_wins": 1,
                    "avg_goals": 3.2,
                    "btts_rate": 80,
                    "over_15_rate": 100,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2025,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-04-12", "home_name": "أرسنال", "away_name": "ليفربول", "home_goals": 2, "away_goals": 2, "is_old": False},
                        {"date": "2025-11-08", "home_name": "ليفربول", "away_name": "أرسنال", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-05-11", "home_name": "ليفربول", "away_name": "أرسنال", "home_goals": 2, "away_goals": 2, "is_old": False},
                        {"date": "2025-02-02", "home_name": "أرسنال", "away_name": "ليفربول", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-01-07", "home_name": "أرسنال", "away_name": "ليفربول", "home_goals": 0, "away_goals": 2, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("over_15", 86, "high", "جميع المواجهات المباشرة الخمس الأخيرة شهدت هدفين على الأقل بمعدل 3.2 هدف."),
                ("double_chance_1x", 76, "high", "ليفربول لم يخسر على ملعبه في آخر 5 مباريات مع فاعلية هجومية مرتفعة (2.6 هدف/مباراة)."),
                ("btts_yes", 73, "medium", "الفريقان سجلا معاً في 4 من أصل 5 مواجهات مباشرة أخيرة."),
                ("over_25", 64, "medium", "معدل الأهداف المتوقعة يبلغ 3.17 ما يبقي خيار أكثر من 2.5 قوياً نسبياً."),
                ("under_35", 57, "medium", "توازن المواجهات الكبرى قد يحد من تجاوز 3 أهداف رغم القوة الهجومية."),
                ("home_win", 51, "low", "أفضلية الأرض تمنح ليفربول تقدماً طفيفاً لكن الفارق الفني محدود."),
                ("btts_no", 27, "low", "احتمال خروج أحد الفريقين بشباك نظيفة منخفض وفق الأرقام الهجومية."),
                ("draw", 25, "low", "التعادل وارد إحصائياً بالنظر لانتهاء مواجهتين أخيرتين بالتعادل."),
                ("away_win", 24, "low", "أرسنال يملك جودة هجومية لكنه يواجه ملعباً صعباً أمام متصدر قوي هجومياً."),
                ("double_chance_x2", 49, "low", "خيار متوازن نسبياً لكن أفضلية المضيف ترجح كفة 1X."),
            ]),
            "ai_summary_ar": "قمة هجومية واعدة بمعدل 3.2 هدف متوقع، حيث تبرز احتمالية +1.5 هدف كأقوى قراءة إحصائية.",
            "ai_validated": True,
        },
        {
            "id": "mock-1002",
            "kickoff": kick(20, 0),
            "status": "upcoming",
            "status_short": "NS",
            "minute": None,
            "league": {
                "id": 140,
                "name": "La Liga",
                "name_ar": "الدوري الإسباني",
                "country": "Spain",
                "logo": "",
                "priority": 5,
            },
            "home": {"id": 541, "name": "Real Madrid", "name_ar": "ريال مدريد", "logo": ""},
            "away": {"id": 530, "name": "Atletico Madrid", "name_ar": "أتلتيكو مدريد", "logo": ""},
            "score": {"home": None, "away": None},
            "stats": {
                "xg_home": 1.68,
                "xg_away": 0.92,
                "xg_total": 2.60,
                "home_form": make_form(
                    ["W", "W", "W", "D", "W"], 2.4, 0.7,
                    [(d_ago(2), "إشبيلية", 2, 0, "A"), (d_ago(8), "فياريال", 3, 1, "H"), (d_ago(14), "ريال بيتيس", 2, 0, "H"), (d_ago(21), "ريال سوسيداد", 1, 1, "A"), (d_ago(28), "أتلتيك بلباو", 4, 1, "H")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "W", "D"], 2.7, 0.6,
                    [(d_ago(8), "فياريال", 3, 1, "H"), (d_ago(14), "ريال بيتيس", 2, 0, "H"), (d_ago(28), "أتلتيك بلباو", 4, 1, "H"), (d_ago(41), "فالنسيا", 3, 0, "H"), (d_ago(53), "سيلتا فيغو", 1, 1, "H")]
                ),
                "away_form": make_form(
                    ["D", "W", "D", "L", "W"], 1.2, 0.9,
                    [(d_ago(4), "خيتافي", 1, 1, "H"), (d_ago(10), "فالنسيا", 2, 0, "H"), (d_ago(16), "إشبيلية", 0, 0, "A"), (d_ago(23), "برشلونة", 0, 2, "A"), (d_ago(30), "أوساسونا", 2, 1, "H")]
                ),
                "away_split": make_form(
                    ["D", "L", "D", "W", "L"], 0.8, 1.2,
                    [(d_ago(16), "إشبيلية", 0, 0, "A"), (d_ago(23), "برشلونة", 0, 2, "A"), (d_ago(36), "فياريال", 1, 1, "A"), (d_ago(49), "ألافيس", 2, 1, "A"), (d_ago(61), "سوسيداد", 0, 2, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 2,
                    "draws": 2,
                    "away_wins": 1,
                    "avg_goals": 2.4,
                    "btts_rate": 60,
                    "over_15_rate": 80,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2025,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-05-03", "home_name": "أتلتيكو مدريد", "away_name": "ريال مدريد", "home_goals": 1, "away_goals": 1, "is_old": False},
                        {"date": "2026-01-19", "home_name": "ريال مدريد", "away_name": "أتلتيكو مدريد", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-09-21", "home_name": "أتلتيكو مدريد", "away_name": "ريال مدريد", "home_goals": 1, "away_goals": 2, "is_old": False},
                        {"date": "2025-03-14", "home_name": "ريال مدريد", "away_name": "أتلتيكو مدريد", "home_goals": 1, "away_goals": 1, "is_old": False},
                        {"date": "2025-02-08", "home_name": "أتلتيكو مدريد", "away_name": "ريال مدريد", "home_goals": 1, "away_goals": 0, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": True, "days_rest": 2}, "away": {"alert": False, "days_rest": 4}, "any": True},
            },
            "probabilities": mk_probs([
                ("double_chance_1x", 82, "high", "قوة ريال مدريد في ملعبه (2.7 هدف) مقابل تراجع أتلتيكو خارج أرضه تدعم 1X."),
                ("under_35", 74, "medium", "ديربيات مدريد تميل للتحفظ التكتيكي بمعدل 2.4 هدف في آخر 5 مواجهات."),
                ("over_15", 72, "medium", "4 من أصل 5 مواجهات مباشرة انتهت بهدفين على الأقل رغم الحذر الدفاعي."),
                ("home_win", 56, "medium", "أفضلية واضحة لريال مدريد لكن ضغط المباريات (يومين راحة فقط) يفرض حذراً."),
                ("btts_yes", 49, "low", "ضعف مردود أتلتيكو الهجومي خارج الديار (0.8 هدف) يوازن احتمالية التسجيل."),
                ("btts_no", 51, "low", "الانضباط الدفاعي في الديربي قد يمنع أحد الطرفين من التسجيل."),
                ("over_25", 46, "low", "مواجهات الفريقين غالباً ما تنتهي بنتائج متقاربة مثل 1-1 أو 2-1."),
                ("draw", 26, "low", "التعادل نتيجة متكررة في الديربي وحدثت مرتين في آخر 5 لقاءات."),
                ("double_chance_x2", 44, "low", "يبقى صعباً إحصائياً مقارنة بثبات ريال مدريد في البرنابيو."),
                ("away_win", 18, "low", "فوز أتلتيكو خارج ملعبه يظل الأقل ترجيحاً وفق المعطيات الحالية."),
            ]),
            "ai_summary_ar": "ديربي تكتيكي يميل لصاحب الأرض مع تنبيه إجهاد لريال مدريد (يومين راحة فقط).",
            "ai_validated": True,
        },
        {
            "id": "mock-1003",
            "kickoff": kick(14, 0),
            "status": "live",
            "status_short": "2H",
            "minute": 64,
            "league": {
                "id": 307,
                "name": "Saudi Pro League",
                "name_ar": "دوري روشن السعودي",
                "country": "Saudi-Arabia",
                "logo": "",
                "priority": 9,
            },
            "home": {"id": 2932, "name": "Al-Hilal", "name_ar": "الهلال", "logo": ""},
            "away": {"id": 2938, "name": "Al-Shabab", "name_ar": "الشباب", "logo": ""},
            "score": {"home": 2, "away": 0},
            "stats": {
                "xg_home": 2.45,
                "xg_away": 0.78,
                "xg_total": 3.23,
                "home_form": make_form(
                    ["W", "W", "W", "W", "W"], 3.0, 0.6,
                    [(d_ago(4), "القادسية", 3, 1, "H"), (d_ago(9), "الاتحاد", 2, 0, "A"), (d_ago(16), "الأهلي", 3, 1, "H"), (d_ago(23), "الفيحاء", 4, 0, "H"), (d_ago(30), "التعاون", 3, 1, "A")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "W", "W"], 3.2, 0.5,
                    [(d_ago(4), "القادسية", 3, 1, "H"), (d_ago(16), "الأهلي", 3, 1, "H"), (d_ago(23), "الفيحاء", 4, 0, "H"), (d_ago(38), "الفتح", 3, 0, "H"), (d_ago(50), "الرائد", 3, 1, "H")]
                ),
                "away_form": make_form(
                    ["L", "D", "W", "L", "D"], 1.0, 1.8,
                    [(d_ago(5), "النصر", 1, 3, "A"), (d_ago(11), "الاتفاق", 1, 1, "H"), (d_ago(18), "الخلود", 2, 0, "H"), (d_ago(25), "الأهلي", 0, 3, "A"), (d_ago(32), "ضمك", 1, 1, "A")]
                ),
                "away_split": make_form(
                    ["L", "L", "D", "L", "W"], 0.8, 2.2,
                    [(d_ago(5), "النصر", 1, 3, "A"), (d_ago(25), "الأهلي", 0, 3, "A"), (d_ago(32), "ضمك", 1, 1, "A"), (d_ago(45), "التعاون", 0, 2, "A"), (d_ago(59), "العروبة", 2, 1, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 4,
                    "draws": 1,
                    "away_wins": 0,
                    "avg_goals": 3.4,
                    "btts_rate": 60,
                    "over_15_rate": 100,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2024,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-04-20", "home_name": "الهلال", "away_name": "الشباب", "home_goals": 3, "away_goals": 1, "is_old": False},
                        {"date": "2025-11-30", "home_name": "الشباب", "away_name": "الهلال", "home_goals": 1, "away_goals": 2, "is_old": False},
                        {"date": "2025-05-05", "home_name": "الهلال", "away_name": "الشباب", "home_goals": 4, "away_goals": 0, "is_old": False},
                        {"date": "2025-01-12", "home_name": "الشباب", "away_name": "الهلال", "home_goals": 1, "away_goals": 1, "is_old": False},
                        {"date": "2024-12-03", "home_name": "الهلال", "away_name": "الشباب", "home_goals": 3, "away_goals": 1, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("double_chance_1x", 91, "high", "تفوق كاسح للهلال بسلسلة انتصارات كاملة ومعدل 3.2 هدف على أرضه."),
                ("over_15", 89, "high", "جميع اللقاءات المباشرة الخمسة الأخيرة تجاوزت 1.5 هدف بمعدل 3.4 هدف."),
                ("home_win", 74, "high", "الفارق الفني الكبير ومردود الشباب خارج الديار (استقبال 2.2) يرجحان فوز الهلال."),
                ("over_25", 68, "medium", "الهجوم القوي للهلال يبقي خيار أكثر من 2.5 هدف مرجحاً بدرجة جيدة."),
                ("btts_no", 56, "medium", "انخفاض فاعلية الشباب خارج ملعبه يزيد فرص نظافة شباك الهلال."),
                ("under_35", 52, "low", "غزارة الهلال التهديفية تجعل سقف 3.5 هدف قريباً من التوازن."),
                ("btts_yes", 44, "low", "الشباب سجل في 3 من آخر 5 مواجهات لكنه يعاني هجومياً هذا الموسم خارجياً."),
                ("double_chance_x2", 26, "low", "تحقيق الشباب لنتيجة إيجابية يتعارض مع سلسلة الهلال القوية."),
                ("draw", 17, "low", "احتمالية التعادل ضعيفة أمام الفارق التهديفي الكبير."),
                ("away_win", 9, "low", "أقل السيناريوهات ترجيحاً إحصائياً."),
            ]),
            "ai_summary_ar": "أفضلية هجومية واضحة للهلال على أرضه مع مؤشرات مرتفعة لتجاوز 1.5 هدف (وتقدم حالي 2-0).",
            "ai_validated": True,
        },
        {
            "id": "mock-1004",
            "kickoff": kick(11, 30),
            "status": "finished",
            "status_short": "FT",
            "minute": 90,
            "league": {
                "id": 78,
                "name": "Bundesliga",
                "name_ar": "الدوري الألماني",
                "country": "Germany",
                "logo": "",
                "priority": 7,
            },
            "home": {"id": 157, "name": "Bayern Munich", "name_ar": "بايرن ميونخ", "logo": ""},
            "away": {"id": 165, "name": "Borussia Dortmund", "name_ar": "بوروسيا دورتموند", "logo": ""},
            "score": {"home": 3, "away": 1},
            "stats": {
                "xg_home": 2.22,
                "xg_away": 1.38,
                "xg_total": 3.60,
                "home_form": make_form(
                    ["W", "W", "W", "D", "W"], 2.8, 1.0,
                    [(d_ago(4), "لايبزيغ", 3, 1, "H"), (d_ago(11), "فرانكفورت", 2, 1, "A"), (d_ago(18), "شتوتغارت", 4, 0, "H"), (d_ago(25), "ليفركوزن", 1, 1, "A"), (d_ago(31), "فرايبورغ", 4, 2, "H")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "W", "W"], 3.1, 0.9,
                    [(d_ago(4), "لايبزيغ", 3, 1, "H"), (d_ago(18), "شتوتغارت", 4, 0, "H"), (d_ago(31), "فرايبورغ", 4, 2, "H"), (d_ago(44), "هوفنهايم", 3, 1, "H"), (d_ago(56), "ماينز", 2, 1, "H")]
                ),
                "away_form": make_form(
                    ["W", "L", "W", "D", "W"], 2.0, 1.6,
                    [(d_ago(5), "شتوتغارت", 2, 1, "H"), (d_ago(12), "ليفركوزن", 1, 3, "A"), (d_ago(19), "بريمن", 3, 1, "H"), (d_ago(26), "فرانكفورت", 2, 2, "A"), (d_ago(33), "غلادباخ", 2, 1, "H")]
                ),
                "away_split": make_form(
                    ["L", "D", "W", "L", "D"], 1.4, 2.0,
                    [(d_ago(12), "ليفركوزن", 1, 3, "A"), (d_ago(26), "فرانكفورت", 2, 2, "A"), (d_ago(40), "فرايبورغ", 2, 1, "A"), (d_ago(51), "لايبزيغ", 0, 2, "A"), (d_ago(63), "أوغسبورغ", 1, 1, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 3,
                    "draws": 1,
                    "away_wins": 1,
                    "avg_goals": 3.8,
                    "btts_rate": 80,
                    "over_15_rate": 100,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2024,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-04-04", "home_name": "دورتموند", "away_name": "بايرن ميونخ", "home_goals": 2, "away_goals": 2, "is_old": False},
                        {"date": "2025-11-22", "home_name": "بايرن ميونخ", "away_name": "دورتموند", "home_goals": 4, "away_goals": 2, "is_old": False},
                        {"date": "2025-03-30", "home_name": "بايرن ميونخ", "away_name": "دورتموند", "home_goals": 3, "away_goals": 1, "is_old": False},
                        {"date": "2024-11-30", "home_name": "دورتموند", "away_name": "بايرن ميونخ", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2024-03-30", "home_name": "بايرن ميونخ", "away_name": "دورتموند", "home_goals": 4, "away_goals": 0, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("over_15", 90, "high", "كلاسيكو ألمانيا يشهد تاريخياً غزارة تهديفية بمعدل 3.8 هدف في آخر 5 مواجهات."),
                ("double_chance_1x", 83, "high", "بايرن ميونخ حقق العلامة الكاملة على أرضه في آخر 5 مباريات مع تفوق هجومي."),
                ("btts_yes", 79, "high", "كلا الفريقين سجل في 4 من أصل 5 مواجهات مباشرة مع متوسط دفاعي مرتفع للضيف."),
                ("over_25", 76, "high", "الأهداف المتوقعة تبلغ 3.6 ما يدعم بقوة تجاوز حاجز 2.5 هدف."),
                ("home_win", 62, "medium", "أفضلية واضحة لبايرن ميونخ لكن قدرات دورتموند الهجومية تبقي الحذر قائماً."),
                ("under_35", 46, "low", "ارتفاع معدل الأهداف في الكلاسيكو يضعف خيار أقل من 3.5 هدف."),
                ("double_chance_x2", 38, "low", "استقبال دورتموند هدفين في المتوسط خارج أرضه يصعب مهمته."),
                ("btts_no", 21, "low", "نادراً ما يغيب التسجيل عن الطرفين في مواجهات الكلاسيكو."),
                ("draw", 21, "low", "التعادل أقل احتمالية مع الإيقاع الهجومي المفتوح."),
                ("away_win", 17, "low", "انتصار دورتموند في أليانز أرينا يظل مستبعداً نسبياً."),
            ]),
            "ai_summary_ar": "مواجهة مفتوحة هجومياً انتهت فعلياً بنتيجة 3-1 مؤكدةً صحة قراءات +1.5 و+2.5 و1X.",
            "ai_validated": True,
        },
        {
            "id": "mock-1005",
            "kickoff": kick(18, 45),
            "status": "upcoming",
            "status_short": "NS",
            "minute": None,
            "league": {
                "id": 135,
                "name": "Serie A",
                "name_ar": "الدوري الإيطالي",
                "country": "Italy",
                "logo": "",
                "priority": 6,
            },
            "home": {"id": 505, "name": "Inter", "name_ar": "إنتر ميلان", "logo": ""},
            "away": {"id": 496, "name": "Juventus", "name_ar": "يوفنتوس", "logo": ""},
            "score": {"home": None, "away": None},
            "stats": {
                "xg_home": 1.38,
                "xg_away": 0.89,
                "xg_total": 2.27,
                "home_form": make_form(
                    ["W", "W", "D", "W", "D"], 1.8, 0.7,
                    [(d_ago(4), "روما", 1, 0, "A"), (d_ago(10), "لاتسيو", 2, 1, "H"), (d_ago(17), "ميلان", 1, 1, "H"), (d_ago(24), "فيورنتينا", 3, 1, "H"), (d_ago(31), "أتالانتا", 1, 1, "A")]
                ),
                "home_split": make_form(
                    ["W", "D", "W", "W", "W"], 2.0, 0.6,
                    [(d_ago(10), "لاتسيو", 2, 1, "H"), (d_ago(17), "ميلان", 1, 1, "H"), (d_ago(24), "فيورنتينا", 3, 1, "H"), (d_ago(37), "بولونيا", 2, 0, "H"), (d_ago(49), "جنوى", 2, 0, "H")]
                ),
                "away_form": make_form(
                    ["D", "W", "D", "D", "W"], 1.2, 0.6,
                    [(d_ago(5), "نابولي", 0, 0, "H"), (d_ago(11), "بولونيا", 2, 0, "H"), (d_ago(18), "روما", 1, 1, "A"), (d_ago(25), "لاتسيو", 1, 1, "H"), (d_ago(33), "تورينو", 2, 1, "A")]
                ),
                "away_split": make_form(
                    ["D", "W", "D", "W", "D"], 1.1, 0.7,
                    [(d_ago(18), "روما", 1, 1, "A"), (d_ago(33), "تورينو", 2, 1, "A"), (d_ago(46), "أودينيزي", 1, 1, "A"), (d_ago(58), "فيورنتينا", 1, 0, "A"), (d_ago(70), "ميلان", 0, 0, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 2,
                    "draws": 2,
                    "away_wins": 1,
                    "avg_goals": 1.8,
                    "btts_rate": 40,
                    "over_15_rate": 60,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2025,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-03-16", "home_name": "يوفنتوس", "away_name": "إنتر ميلان", "home_goals": 0, "away_goals": 0, "is_old": False},
                        {"date": "2025-10-27", "home_name": "إنتر ميلان", "away_name": "يوفنتوس", "home_goals": 1, "away_goals": 0, "is_old": False},
                        {"date": "2025-04-06", "home_name": "يوفنتوس", "away_name": "إنتر ميلان", "home_goals": 1, "away_goals": 1, "is_old": False},
                        {"date": "2025-02-14", "home_name": "إنتر ميلان", "away_name": "يوفنتوس", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-01-05", "home_name": "يوفنتوس", "away_name": "إنتر ميلان", "home_goals": 1, "away_goals": 0, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("under_35", 83, "high", "الصلابة الدفاعية للطرفين (معدل استقبال 0.6) ومواجهات 1.8 هدف ترجح -3.5 بقوة."),
                ("double_chance_1x", 78, "high", "إنتر لم يخسر على ملعبه في آخر 5 مباريات مع تنظيم دفاعي متماسك."),
                ("over_15", 66, "medium", "مواجهة متوازنة لكن معدل الأهداف المنخفض يخفض الثقة نسبياً."),
                ("btts_no", 58, "medium", "3 من أصل 5 مواجهات مباشرة شهدت عدم تسجيل أحد الفريقين أو التعادل السلبي."),
                ("home_win", 46, "medium", "أفضلية طفيفة للإنتر على ملعبه في مباراة قليلة الفرص."),
                ("btts_yes", 42, "low", "تحفظ يوفنتوس الدفاعي خارج الأرض يقلل فرص تسجيل الطرفين."),
                ("over_25", 37, "low", "متوسط 1.8 هدف في المواجهات الأخيرة يجعل تجاوز 2.5 غير مرجح."),
                ("draw", 32, "low", "التعادل احتمال معتبر في ديربي إيطاليا نظراً لكثرة التعادلات الأخيرة."),
                ("double_chance_x2", 54, "medium", "يوفنتوس صعب المراس خارج أرضه ولم يخسر في آخر 5 رحلات."),
                ("away_win", 22, "low", "خيار أقل ترجيحاً مع قوة إنتر في جوزيبي مياتزا."),
            ]),
            "ai_summary_ar": "ديربي إيطالي دفاعي بامتياز؛ أقل من 3.5 هدف هو الخيار الأكثر اتساقاً مع السجل الحديث.",
            "ai_validated": True,
        },
        {
            "id": "mock-1006",
            "kickoff": kick(19, 30),
            "status": "upcoming",
            "status_short": "NS",
            "minute": None,
            "league": {
                "id": 61,
                "name": "Ligue 1",
                "name_ar": "الدوري الفرنسي",
                "country": "France",
                "logo": "",
                "priority": 8,
            },
            "home": {"id": 85, "name": "Paris Saint Germain", "name_ar": "باريس سان جيرمان", "logo": ""},
            "away": {"id": 81, "name": "Marseille", "name_ar": "مارسيليا", "logo": ""},
            "score": {"home": None, "away": None},
            "stats": {
                "xg_home": 2.15,
                "xg_away": 1.05,
                "xg_total": 3.20,
                "home_form": make_form(
                    ["W", "W", "D", "W", "W"], 2.5, 0.9,
                    [(d_ago(3), "ليل", 2, 1, "H"), (d_ago(9), "موناكو", 2, 2, "A"), (d_ago(16), "نيس", 3, 0, "H"), (d_ago(22), "رين", 3, 1, "H"), (d_ago(29), "ليون", 2, 0, "A")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "W", "D"], 2.7, 0.7,
                    [(d_ago(3), "ليل", 2, 1, "H"), (d_ago(16), "نيس", 3, 0, "H"), (d_ago(22), "رين", 3, 1, "H"), (d_ago(35), "تولوز", 4, 1, "H"), (d_ago(48), "لانس", 1, 1, "H")]
                ),
                "away_form": make_form(
                    ["W", "L", "W", "D", "L"], 1.5, 1.5,
                    [(d_ago(5), "ليون", 2, 1, "H"), (d_ago(12), "موناكو", 1, 3, "A"), (d_ago(19), "نانت", 2, 0, "H"), (d_ago(26), "ليل", 1, 1, "A"), (d_ago(33), "نيس", 1, 2, "A")]
                ),
                "away_split": make_form(
                    ["L", "D", "L", "W", "L"], 1.0, 1.8,
                    [(d_ago(12), "موناكو", 1, 3, "A"), (d_ago(26), "ليل", 1, 1, "A"), (d_ago(33), "نيس", 1, 2, "A"), (d_ago(47), "مونبلييه", 2, 1, "A"), (d_ago(60), "ستراسبورغ", 0, 2, "A")]
                ),
                "h2h": {
                    "count": 4,
                    "home_wins": 3,
                    "draws": 0,
                    "away_wins": 1,
                    "avg_goals": 2.75,
                    "btts_rate": 50,
                    "over_15_rate": 75,
                    "age_warning": True,
                    "stale_count": 2,
                    "oldest_year": 2023,
                    "age_note_ar": "تنبيه: 2 من أصل 4 مواجهات مباشرة أقدم من سنتين (بعضها يعود إلى 2023).",
                    "matches": [
                        {"date": "2026-02-22", "home_name": "باريس سان جيرمان", "away_name": "مارسيليا", "home_goals": 3, "away_goals": 1, "is_old": False},
                        {"date": "2025-10-18", "home_name": "مارسيليا", "away_name": "باريس سان جيرمان", "home_goals": 0, "away_goals": 2, "is_old": False},
                        {"date": "2024-03-31", "home_name": "مارسيليا", "away_name": "باريس سان جيرمان", "home_goals": 0, "away_goals": 2, "is_old": True},
                        {"date": "2023-09-24", "home_name": "باريس سان جيرمان", "away_name": "مارسيليا", "home_goals": 3, "away_goals": 0, "is_old": True},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 3}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("double_chance_1x", 84, "high", "باريس سان جيرمان قوي جداً على ملعبه (2.7 هدف) أمام معاناة مارسيليا خارجياً."),
                ("over_15", 82, "medium", "المعدل التهديفي المتوقع 3.2 هدف رغم تنبيه قدم جزء من مواجهات H2H."),
                ("over_25", 63, "medium", "القوة الهجومية لأصحاب الأرض تدعم تجاوز هدفين بدرجة متوسطة."),
                ("home_win", 65, "medium", "أفضلية باريس واضحة لكن الكلاسيكو الفرنسي يشهد أحياناً تقلبات."),
                ("under_35", 58, "medium", "إحصائيات الكلاسيكو الحديثة تشير لسقف 3 أهداف في اغلب اللقاءات."),
                ("btts_yes", 51, "low", "تذبذب مارسيليا هجومياً خارج أرضه يبقي الاحتمال متقارباً."),
                ("btts_no", 49, "low", "قدرة باريس على نظافة الشباك تقترب من 50%."),
                ("double_chance_x2", 35, "low", "خيار منخفض الترجيح قياساً بنتائج مارسيليا خارج الديار."),
                ("draw", 19, "low", "نادراً ما تنتهي مواجهات الفريقين بالتعادل مؤخراً."),
                ("away_win", 16, "low", "احتمالية ضعيفة نسبياً خارج حديقة الأمراء."),
            ]),
            "ai_summary_ar": "كلاسيكو فرنسا يرجح كفة باريس (1X)، مع تنبيه بأن نصف بيانات المواجهات المباشرة أقدم من سنتين.",
            "ai_validated": True,
        },
        {
            "id": "mock-1007",
            "kickoff": kick(17, 0),
            "status": "upcoming",
            "status_short": "NS",
            "minute": None,
            "league": {
                "id": 233,
                "name": "Egyptian Premier League",
                "name_ar": "الدوري المصري الممتاز",
                "country": "Egypt",
                "logo": "",
                "priority": 10,
            },
            "home": {"id": 1029, "name": "Al Ahly", "name_ar": "الأهلي المصري", "logo": ""},
            "away": {"id": 1030, "name": "Pyramids", "name_ar": "بيراميدز", "logo": ""},
            "score": {"home": None, "away": None},
            "stats": {
                "xg_home": 1.48,
                "xg_away": 1.02,
                "xg_total": 2.50,
                "home_form": make_form(
                    ["W", "W", "D", "W", "W"], 1.9, 0.7,
                    [(d_ago(4), "المصري", 2, 0, "H"), (d_ago(11), "فيوتشر", 2, 1, "A"), (d_ago(18), "الزمالك", 1, 1, "H"), (d_ago(25), "سموحة", 2, 0, "H"), (d_ago(32), "إنبي", 2, 1, "A")]
                ),
                "home_split": make_form(
                    ["W", "D", "W", "W", "W"], 2.0, 0.6,
                    [(d_ago(4), "المصري", 2, 0, "H"), (d_ago(18), "الزمالك", 1, 1, "H"), (d_ago(25), "سموحة", 2, 0, "H"), (d_ago(39), "الإسماعيلي", 3, 1, "H"), (d_ago(52), "البنك الأهلي", 2, 1, "H")]
                ),
                "away_form": make_form(
                    ["W", "D", "W", "L", "W"], 1.5, 1.0,
                    [(d_ago(2), "سيراميكا", 2, 1, "H"), (d_ago(9), "طلائع الجيش", 1, 1, "A"), (d_ago(16), "الاتحاد", 2, 0, "H"), (d_ago(23), "الزمالك", 0, 2, "A"), (d_ago(30), "المقاولون", 2, 1, "H")]
                ),
                "away_split": make_form(
                    ["D", "L", "W", "D", "W"], 1.1, 1.1,
                    [(d_ago(9), "طلائع الجيش", 1, 1, "A"), (d_ago(23), "الزمالك", 0, 2, "A"), (d_ago(37), "فاركو", 2, 1, "A"), (d_ago(49), "المصري", 1, 1, "A"), (d_ago(61), "الجونة", 2, 1, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 2,
                    "draws": 2,
                    "away_wins": 1,
                    "avg_goals": 2.4,
                    "btts_rate": 60,
                    "over_15_rate": 80,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2025,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-05-14", "home_name": "بيراميدز", "away_name": "الأهلي المصري", "home_goals": 1, "away_goals": 1, "is_old": False},
                        {"date": "2026-01-26", "home_name": "الأهلي المصري", "away_name": "بيراميدز", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-07-22", "home_name": "بيراميدز", "away_name": "الأهلي المصري", "home_goals": 1, "away_goals": 0, "is_old": False},
                        {"date": "2025-07-12", "home_name": "الأهلي المصري", "away_name": "بيراميدز", "home_goals": 3, "away_goals": 2, "is_old": False},
                        {"date": "2025-03-04", "home_name": "الأهلي المصري", "away_name": "بيراميدز", "home_goals": 0, "away_goals": 0, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": True, "days_rest": 2}, "any": True},
            },
            "probabilities": mk_probs([
                ("double_chance_1x", 80, "high", "استقرار الأهلي دفاعياً وتعب بيراميدز البدني (يومين راحة) يدعمان 1X."),
                ("under_35", 76, "high", "طبيعة مواجهات القمة في الدوري المصري تميل للانضباط والتوازن التكتيكي."),
                ("over_15", 70, "medium", "4 من آخر 5 مواجهات مباشرة شهدت هدفين أو أكثر."),
                ("btts_yes", 53, "medium", "التكافؤ النسبي يدعم تسجيل الطرفين لكن الإجهاد قد يحد من بيراميدز."),
                ("home_win", 49, "medium", "أفضلية الأرض للأهلي مع تفوق طفيف في الاستقرار الدفاعي."),
                ("btts_no", 47, "low", "قيمة متقاربة جداً تعتمد على إيقاع الشوط الأول."),
                ("over_25", 44, "low", "التحفظ التكتيكي يقلص احتمالية تجاوز هدفين."),
                ("double_chance_x2", 51, "low", "بيراميدز خصم عنيد لكنه يخوض اللقاء بفترة راحة قصيرة."),
                ("draw", 28, "low", "التعادل حاضر في مواجهتين من آخر 5 لقاءات بين الفريقين."),
                ("away_win", 23, "low", "فوز بيراميدز خارجياً أقل ترجيحاً مع ضغط الجدول."),
            ]),
            "ai_summary_ar": "قمة مصرية متوازنة يرجح فيها استقرار الأهلي (1X) مع تنبيه إجهاد لبيراميدز.",
            "ai_validated": True,
        },
        {
            "id": "mock-1008",
            "kickoff": kick(12, 0),
            "status": "finished",
            "status_short": "FT",
            "minute": 90,
            "league": {
                "id": 39,
                "name": "Premier League",
                "name_ar": "الدوري الإنجليزي الممتاز",
                "country": "England",
                "logo": "",
                "priority": 4,
            },
            "home": {"id": 50, "name": "Manchester City", "name_ar": "مانشستر سيتي", "logo": ""},
            "away": {"id": 49, "name": "Chelsea", "name_ar": "تشيلسي", "logo": ""},
            "score": {"home": 2, "away": 1},
            "stats": {
                "xg_home": 2.04,
                "xg_away": 1.18,
                "xg_total": 3.22,
                "home_form": make_form(
                    ["W", "W", "W", "D", "W"], 2.5, 0.9,
                    [(d_ago(4), "توتنهام", 3, 1, "H"), (d_ago(10), "برايتون", 2, 1, "A"), (d_ago(17), "أستون فيلا", 3, 0, "H"), (d_ago(24), "نيوكاسل", 1, 1, "A"), (d_ago(30), "إيفرتون", 3, 1, "H")]
                ),
                "home_split": make_form(
                    ["W", "W", "W", "W", "W"], 2.8, 0.7,
                    [(d_ago(4), "توتنهام", 3, 1, "H"), (d_ago(17), "أستون فيلا", 3, 0, "H"), (d_ago(30), "إيفرتون", 3, 1, "H"), (d_ago(44), "فولهام", 3, 1, "H"), (d_ago(56), "وست هام", 2, 0, "H")]
                ),
                "away_form": make_form(
                    ["D", "W", "L", "W", "D"], 1.6, 1.3,
                    [(d_ago(5), "برينتفورد", 1, 1, "H"), (d_ago(12), "وست هام", 2, 0, "A"), (d_ago(19), "ليفربول", 1, 2, "A"), (d_ago(26), "وولفرهامبتون", 3, 1, "H"), (d_ago(34), "أرسنال", 1, 1, "H")]
                ),
                "away_split": make_form(
                    ["W", "L", "D", "L", "W"], 1.3, 1.5,
                    [(d_ago(12), "وست هام", 2, 0, "A"), (d_ago(19), "ليفربول", 1, 2, "A"), (d_ago(38), "نيوكاسل", 1, 1, "A"), (d_ago(50), "برايتون", 0, 2, "A"), (d_ago(62), "بورنموث", 2, 1, "A")]
                ),
                "h2h": {
                    "count": 5,
                    "home_wins": 3,
                    "draws": 2,
                    "away_wins": 0,
                    "avg_goals": 3.0,
                    "btts_rate": 80,
                    "over_15_rate": 100,
                    "age_warning": False,
                    "stale_count": 0,
                    "oldest_year": 2024,
                    "age_note_ar": "بيانات المواجهات المباشرة حديثة وموثوقة نسبياً.",
                    "matches": [
                        {"date": "2026-04-18", "home_name": "تشيلسي", "away_name": "مانشستر سيتي", "home_goals": 1, "away_goals": 2, "is_old": False},
                        {"date": "2025-11-12", "home_name": "مانشستر سيتي", "away_name": "تشيلسي", "home_goals": 2, "away_goals": 1, "is_old": False},
                        {"date": "2025-02-25", "home_name": "مانشستر سيتي", "away_name": "تشيلسي", "home_goals": 3, "away_goals": 1, "is_old": False},
                        {"date": "2024-08-18", "home_name": "تشيلسي", "away_name": "مانشستر سيتي", "home_goals": 0, "away_goals": 2, "is_old": False},
                        {"date": "2024-02-17", "home_name": "مانشستر سيتي", "away_name": "تشيلسي", "home_goals": 1, "away_goals": 1, "is_old": False},
                    ],
                },
                "congestion": {"home": {"alert": False, "days_rest": 4}, "away": {"alert": False, "days_rest": 5}, "any": False},
            },
            "probabilities": mk_probs([
                ("over_15", 87, "high", "المواجهات المباشرة الخمس الأخيرة كلها انتهت بهدفين على الأقل بمعدل 3 أهداف."),
                ("double_chance_1x", 84, "high", "سيتي لم يخسر أمام تشيلسي في آخر 5 مواجهات وفاز بآخر 5 مباريات على ملعبه."),
                ("btts_yes", 71, "medium", "معدل تسجيل تشيلسي يبقي احتمال هز شباك الطرفين مرتفعاً نسبياً."),
                ("over_25", 66, "medium", "القوة الهجومية لأصحاب الأرض (2.8 هدف) تدعم خيار +2.5."),
                ("home_win", 60, "medium", "تفوق واضح للسيتي على ملعب الاتحاد لكن تشيلسي يمتلك تحولات سريعة."),
                ("under_35", 55, "medium", "انضباط المباريات الكبرى يبقي النتيجة غالباً دون 4 أهداف."),
                ("double_chance_x2", 36, "low", "تشيلسي لم ينتصر على سيتي في آخر 5 مواجهات."),
                ("btts_no", 29, "low", "صعوبة الحفاظ على نظافة الشباك أمام خط هجوم الطرفين."),
                ("draw", 22, "low", "احتمال التعادل محدود مقارنة بأفضلية المضيف."),
                ("away_win", 18, "low", "سيناريو أقل ترجيحاً وفق السجل الحديث."),
            ]),
            "ai_summary_ar": "مباراة انتهت بنتيجة 2-1 لصالح مانشستر سيتي لتتحقق احتمالات +1.5 و1X وكلا الفريقين يسجل.",
            "ai_validated": True,
        },
    ]

    # Sample historical track record reflecting realistic performance (no false 100% guarantee!)
    track_record = {
        "high_80_total": 26,
        "high_80_hits": 21,
        "hit_rate_80": 80.8,
        "medium_65_total": 48,
        "medium_65_hits": 35,
        "hit_rate_65": 72.9,
        "last_evaluated": now_iso,
        "recent_results": [
            {"match_id": "mock-1004", "match_label": "بايرن ميونخ 3-1 بوروسيا دورتموند", "pick_ar": "أكثر من 1.5 هدف", "probability": 90, "hit": True, "date": date_str},
            {"match_id": "mock-1008", "match_label": "مانشستر سيتي 2-1 تشيلسي", "pick_ar": "أكثر من 1.5 هدف", "probability": 87, "hit": True, "date": date_str},
            {"match_id": "hist-901", "match_label": "برشلونة 2-0 ريال سوسيداد", "pick_ar": "1X فرصة مزدوجة", "probability": 86, "hit": True, "date": d_ago(1)},
            {"match_id": "hist-902", "match_label": "نابولي 0-1 لاتسيو", "pick_ar": "أكثر من 1.5 هدف", "probability": 81, "hit": False, "date": d_ago(1)},
            {"match_id": "hist-903", "match_label": "باير ليفركوزن 3-1 فرانكفورت", "pick_ar": "أكثر من 1.5 هدف", "probability": 88, "hit": True, "date": d_ago(2)},
            {"match_id": "hist-904", "match_label": "الهلال 3-0 الاتفاق", "pick_ar": "1X فرصة مزدوجة", "probability": 91, "hit": True, "date": d_ago(2)},
        ],
        "evaluated_ids": ["mock-1004:over_15", "mock-1008:over_15"],
        "coupons_total": 9,
        "coupons_hits": 6,
        "coupons_hit_rate": 66.7,
        "coupons_by_type": {
            "safe": {"total": 3, "hits": 3, "hit_rate": 100.0},
            "goals": {"total": 3, "hits": 2, "hit_rate": 66.7},
            "balanced": {"total": 3, "hits": 1, "hit_rate": 33.3},
        },
        "recent_coupons": [
            {
                "key": f"{d_ago(1)}:safe",
                "date": d_ago(1),
                "id": "safe",
                "title_ar": "الكوبون الآمن",
                "badge_ar": "آمن",
                "match_count": 3,
                "hits_count": 3,
                "won": True,
                "average_probability": 87.0,
                "combined_probability": 65.8,
                "picks": [
                    {"match_label": "برشلونة × ريال سوسيداد", "score": "2-0", "market_short_ar": "1X فرصة مزدوجة", "probability": 86, "hit": True},
                    {"match_label": "باير ليفركوزن × فرانكفورت", "score": "3-1", "market_short_ar": "أكثر من 1.5 هدف", "probability": 88, "hit": True},
                    {"match_label": "الهلال × الاتفاق", "score": "3-0", "market_short_ar": "1X فرصة مزدوجة", "probability": 87, "hit": True},
                ],
            },
            {
                "key": f"{d_ago(1)}:goals",
                "date": d_ago(1),
                "id": "goals",
                "title_ar": "كوبون الأهداف",
                "badge_ar": "أهداف",
                "match_count": 4,
                "hits_count": 3,
                "won": False,
                "average_probability": 82.5,
                "combined_probability": 46.2,
                "picks": [
                    {"match_label": "بايرن ميونخ × دورتموند", "score": "3-1", "market_short_ar": "أكثر من 1.5 هدف", "probability": 86, "hit": True},
                    {"match_label": "مانشستر سيتي × تشيلسي", "score": "2-1", "market_short_ar": "أكثر من 1.5 هدف", "probability": 84, "hit": True},
                    {"match_label": "نابولي × لاتسيو", "score": "0-1", "market_short_ar": "أكثر من 1.5 هدف", "probability": 81, "hit": False},
                    {"match_label": "ليفربول × أرسنال", "score": "2-2", "market_short_ar": "أكثر من 1.5 هدف", "probability": 79, "hit": True},
                ],
            },
        ],
        "evaluated_coupon_ids": [f"{d_ago(1)}:safe", f"{d_ago(1)}:goals"],
    }

    for m in matches:
        m["top_pick"] = m["probabilities"][0]

    coupons = build_default_coupons(matches)

    mock_ls = default_learning_state(now_iso)
    mock_ls["last_reflection_ar"] = (
        "بيانات تعلّم ذاتي تجريبية للمعاينة: يراقب النظام الفارق بين النسبة المتوقعة ونسبة التحقق الفعلية لكل سوق بعد 20 مباراة."
    )
    mock_summary = build_learning_summary(mock_ls)

    return {
        "meta": {
            "date": date_str,
            "last_updated": now_iso,
            "timezone": "UTC",
            "mode": "mock",
            "is_sample_data": True,
            "provider": "mock-preview",
            "gemini_used": False,
            "gemini_model": DEFAULT_GEMINI_MODEL,
            "gemini_status": "mock_preview",
            "note_ar": "بيانات تجريبية واقعية للمعاينة الفورية. أضف FOOTBALL_API_KEY و GEMINI_API_KEY لتفعيل التحديث المباشر.",
            "quota": {
                "date": date_str,
                "daily_budget": 95,
                "requests_used_today": 0,
                "requests_used_last_run": 0,
                "api_remaining": None,
            },
            "learning_summary": mock_summary,
        },
        "track_record": track_record,
        "coupons": coupons,
        "matches": matches,
    }


# ---------------------------------------------------------------------------
# Execution Modes: Heavy Fetch & Light Score Merge
# ---------------------------------------------------------------------------
def run_heavy_mode(
    provider: BaseFootballProvider,
    date_str: str,
    max_matches: int,
    gemini_key: str,
    gemini_model: str,
    prev_data: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    now_iso = iso_utc()
    print(f"[info] Running HEAVY FETCH mode via {provider.name} for {date_str} (max {max_matches} matches)...")
    fixtures = provider.fetch_fixtures_by_date(date_str)
    alg_client: Optional[Scores365AlgeriaClient] = None
    alg_fixtures: List[Dict[str, Any]] = []
    if isinstance(provider, EspnSoccerProvider):
        try:
            alg_client = Scores365AlgeriaClient()
            alg_fixtures = alg_client.fetch_fixtures_by_date(date_str)
        except Exception as exc:
            print(f"[warn] Algerian Ligue 1 fixture fetch skipped: {exc}", file=sys.stderr)
    if not fixtures and not alg_fixtures:
        print("[warn] No fixtures returned from providers for today.")
        if isinstance(provider, EspnSoccerProvider):
            export_all_league_standings(provider, now_iso)
        ls = load_learning_state(LEARNING_FILE)
        return {
            "meta": {
                "date": date_str,
                "last_updated": now_iso,
                "timezone": "UTC",
                "mode": "heavy",
                "is_sample_data": False,
                "provider": provider.name,
                "gemini_used": False,
                "gemini_model": gemini_model,
                "gemini_status": "no_matches",
                "note_ar": "لا توجد مباريات مجدولة لليوم وفق استجابة مزود البيانات.",
                "quota": provider.quota.to_dict(),
                "learning_summary": build_learning_summary(ls),
            },
            "track_record": update_track_record(prev_data, [], now_iso),
            "coupons": [],
            "matches": [],
        }

    # Prioritize major leagues, then upcoming/live over finished, then kickoff time
    status_rank = {"live": 0, "upcoming": 1, "finished": 2, "postponed": 3}
    fixtures.sort(
        key=lambda f: (
            f["league"]["priority"],
            status_rank.get(f["status"], 4),
            f.get("kickoff") or "",
        )
    )
    # Exclude postponed when selecting top matches
    eligible = [f for f in fixtures if f["status"] != "postponed"]
    selected = eligible[:max_matches]

    # Grade any finished matches from previous snapshot & update Elo ratings before calibrating today's matches
    learning_state = load_learning_state(LEARNING_FILE)
    elo_state = load_elo_state(ELO_FILE)
    if prev_data and prev_data.get("matches"):
        learning_state, _ = update_learning_state(learning_state, prev_data.get("matches") or [], now_iso)
        update_elo_ratings(elo_state, prev_data.get("matches") or [], now_iso)
    ens_model_w = float((learning_state.get("ensemble") or {}).get("model_weight") or 0.75)
    calibration_offsets = get_calibration_offsets(learning_state)

    processed_matches: List[Dict[str, Any]] = []
    espn_discipline_items: List[Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]] = []
    for fx in selected:
        # Each match uses up to 3 calls (or cached summary/schedule on ESPN)
        if provider.name != "espn" and not provider.quota.can_spend(3):
            print(
                f"[warn] Stopping heavy loop early at {len(processed_matches)} matches to protect daily quota "
                f"({provider.quota.used_today}/{provider.quota.daily_budget})."
            )
            break
        try:
            fx_season = fx.get("season")
            market_consensus = None
            standings_snap = None
            lineups_snap = None
            if isinstance(provider, EspnSoccerProvider):
                slug = fx.get("espn_slug") or "eng.1"
                home_recent = provider.fetch_team_recent_matches(
                    fx["home"]["id"],
                    limit=15,
                    fixture_id=fx["fixture_id_num"],
                    slug=slug,
                )
                away_recent = provider.fetch_team_recent_matches(
                    fx["away"]["id"],
                    limit=15,
                    fixture_id=fx["fixture_id_num"],
                    slug=slug,
                )
                summ_obj = provider._get_summary(slug, str(fx["fixture_id_num"]))
                market_consensus = merge_market_line_movement(None, extract_market_consensus(summ_obj))
                league_table = provider.fetch_league_table(slug)
                standings_snap = provider.lookup_standings_from_table(
                    slug, fx["home"]["id"], fx["home"]["name"], fx["away"]["id"], fx["away"]["name"], summ_obj
                )
                lineups_snap = extract_lineups_snapshot(summ_obj, fx["home"]["id"], fx["away"]["id"])
                inj_snap = extract_injuries_and_officials(summ_obj, fx["home"]["id"], fx["away"]["id"])
                h_sos = compute_team_sos(home_recent, fx["home"]["id"], league_table, limit=6)
                a_sos = compute_team_sos(away_recent, fx["away"]["id"], league_table, limit=6)
            else:
                home_recent = provider.fetch_team_recent_matches(fx["home"]["id"], limit=10, season=fx_season)
                away_recent = provider.fetch_team_recent_matches(fx["away"]["id"], limit=10, season=fx_season)
                inj_snap = None
                h_sos = None
                a_sos = None
            h2h_raw = provider.fetch_h2h(fx["home"]["id"], fx["away"]["id"], fx["fixture_id_num"], limit=5)
            fx_lg_id = str((fx.get("league") or {}).get("id") or "")
            fx_offsets = get_calibration_offsets(learning_state, league_id=fx_lg_id)
            fx_elo = (get_elo_rating(elo_state, fx_lg_id, fx["home"]["id"]), get_elo_rating(elo_state, fx_lg_id, fx["away"]["id"]))
            espn_pool = []
            if isinstance(provider, EspnSoccerProvider):
                seen_e = set()
                for (c_lg, _), s_list in provider._schedule_cache.items():
                    if c_lg == fx_lg_id:
                        for sm in s_list:
                            sid = sm.get("id")
                            if sid and sid not in seen_e:
                                seen_e.add(sid)
                                espn_pool.append(sm)
            espn_mle = fit_league_dc_mle(espn_pool, parse_iso(fx.get("kickoff")) or utc_now()) if espn_pool else None
            model_match = calculate_match_model(
                fx, home_recent, away_recent, h2h_raw,
                calibration_offsets=fx_offsets,
                market_consensus=market_consensus,
                standings=standings_snap,
                lineups=lineups_snap,
                injuries=inj_snap,
                home_sos=h_sos,
                away_sos=a_sos,
                elo_ratings=fx_elo,
                ensemble_model_weight=ens_model_w,
                league_mle=espn_mle,
                logit_temp=float(learning_state.get("logit_temp", DEFAULT_LOGIT_TEMP)),
            )
            if isinstance(provider, EspnSoccerProvider):
                fx_ref = dict(fx)
                fx_ref["_model_ref"] = model_match
                espn_discipline_items.append((fx_ref, home_recent, away_recent))
            processed_matches.append(model_match)
        except Exception as exc:
            print(f"[warn] Failed to enrich match {fx['id']} ({fx['home']['name']} vs {fx['away']['name']}): {exc}", file=sys.stderr)

    # Enrich all ESPN matches concurrently with REAL corners, cards, shots, fouls, possession, 1H goals & Proxy-xG
    if isinstance(provider, EspnSoccerProvider) and espn_discipline_items:
        provider.compute_discipline_stats(espn_discipline_items, sample_per_team=6)
        # Also pull actual live/final match boxscores for any match already live or finished today
        provider.enrich_actual_match_stats(processed_matches)

    if selected and not processed_matches:
        raise RuntimeError(
            f"All {len(selected)} selected fixtures failed during enrichment — refusing to overwrite with empty matches list."
        )

    # Hide internal ESPN helper keys from final JSON output
    for m in processed_matches:
        m.pop("espn_event_id", None)
        m.pop("espn_slug", None)
        m.pop("s365_id", None)
        m.pop("group_num", None)
        m.pop("season", None)
        m.pop("_cal_offsets", None)

    # Also enrich Arab leagues (Algeria, Morocco, Tunisia, Egypt) via 365Scores free live Arabic API
    if alg_client is not None and alg_fixtures:
        try:
            print(f"[info] Found {len(alg_fixtures)} Arab league (365Scores) matches for {date_str}.")
            alg_items = []
            for fx in alg_fixtures:
                if fx["status"] == "postponed":
                    continue
                fx_slug = str((fx.get("league") or {}).get("id") or "alg.1")
                comp_id = ARAB_365_BY_SLUG.get(fx_slug, {}).get("comp_id", 560)
                full_tbl = alg_client.fetch_standings(comp_id)
                h_id, a_id = fx["home"]["id"], fx["away"]["id"]
                grp_num = fx.get("group_num")
                if not grp_num and fx_slug == "alg.2" and full_tbl.get("by_id"):
                    grp_num = (full_tbl["by_id"].get(h_id) or full_tbl["by_id"].get(a_id) or {}).get("group_num")
                # Treat each group (East / West) as a 100% independent league in ALL calculations!
                calc_tbl = alg_client.build_group_table(full_tbl, grp_num) if fx_slug == "alg.2" else full_tbl
                calc_lg_key = f"alg.2.g{grp_num}" if (fx_slug == "alg.2" and grp_num) else fx_slug
                h_rec = alg_client.get_team_recent(h_id, comp_id=comp_id, limit=15)
                a_rec = alg_client.get_team_recent(a_id, comp_id=comp_id, limit=15)
                h2h_raw = alg_client.get_h2h(h_id, a_id, comp_id=comp_id, limit=5)
                st_snap = alg_client.lookup_standings(h_id, a_id, calc_tbl)
                h_sos = compute_team_sos(h_rec, h_id, calc_tbl, limit=6)
                a_sos = compute_team_sos(a_rec, a_id, calc_tbl, limit=6)
                meta_info = alg_client.fetch_game_meta(fx["s365_id"], h_id, a_id)
                fx_offsets = get_calibration_offsets(learning_state, league_id=calc_lg_key)
                fx_elo = (get_elo_rating(elo_state, calc_lg_key, h_id), get_elo_rating(elo_state, calc_lg_key, a_id))
                past_all = alg_client.fetch_past_results(comp_id)
                if fx_slug == "alg.2" and grp_num and calc_tbl.get("by_id"):
                    grp_tids = set(calc_tbl["by_id"].keys())
                    past_lg = [pm for pm in past_all if pm["home"]["id"] in grp_tids and pm["away"]["id"] in grp_tids]
                else:
                    past_lg = past_all
                lg_mle = fit_league_dc_mle(past_lg, parse_iso(fx.get("kickoff")) or utc_now())
                model_m = calculate_match_model(
                    fx, h_rec, a_rec, h2h_raw,
                    calibration_offsets=fx_offsets,
                    standings=st_snap,
                    lineups=meta_info.get("lineups"),
                    injuries=meta_info.get("injuries"),
                    home_sos=h_sos,
                    away_sos=a_sos,
                    elo_ratings=fx_elo,
                    ensemble_model_weight=ens_model_w,
                    league_mle=lg_mle,
                    logit_temp=float(learning_state.get("logit_temp", DEFAULT_LOGIT_TEMP)),
                )
                if fx_slug == "alg.2" and grp_num:
                    model_m["stats"]["calc_league_key"] = calc_lg_key
                    model_m["stats"]["group_avg_gf"] = calc_tbl.get("avg_gf")
                    model_m["stats"]["group_avg_ppg"] = calc_tbl.get("avg_ppg")
                fx_ref = dict(fx)
                fx_ref["_model_ref"] = model_m
                alg_items.append((fx_ref, h_rec, a_rec))
                processed_matches.append(model_m)
            alg_client.enrich_discipline_stats(alg_items, sample_per_team=5)
            alg_client.enrich_actual_stats(processed_matches)
        except Exception as exc:
            print(f"[warn] Arab leagues (365Scores) enrichment skipped: {exc}", file=sys.stderr)

    # Sort matches by kickoff time for display
    processed_matches.sort(key=lambda m: m.get("kickoff") or "")

    # Single batched Gemini call for ALL matches + 3 daily smart coupons + learning reflection
    learning_summary = build_learning_summary(learning_state)
    gemini_used, gemini_status, ai_coupons_raw, reflection_ar = enhance_with_gemini(
        processed_matches, gemini_key, gemini_model, learning_summary=learning_summary
    )
    if reflection_ar:
        learning_state["last_reflection_ar"] = reflection_ar
    learning_state, _ = update_learning_state(learning_state, processed_matches, now_iso)
    atomic_write_json(LEARNING_FILE, learning_state)
    update_elo_ratings(elo_state, processed_matches, now_iso)
    atomic_write_json(ELO_FILE, elo_state)
    learning_summary = build_learning_summary(learning_state)
    coupons = build_and_validate_coupons(processed_matches, ai_coupons_raw, learning_summary=learning_summary)

    # Also persist full standings tables for the standalone Standings page (reuses cached ESPN v2 tables)
    if isinstance(provider, EspnSoccerProvider):
        export_all_league_standings(provider, now_iso)

    free_tier_note = (
        f" (ملاحظة: استخدمت الخطة المجانية موسم {provider.fallback_season_used} لمتوسطات الأداء مع مواجهات H2H محدثة)."
        if provider.fallback_season_used
        else ""
    )
    if gemini_used:
        note_ar = f"تم تحديث الإحصاءات والاحتمالات والتحليل الذكي عبر دفعة واحدة.{free_tier_note}"
    elif gemini_status == "model_not_found_404":
        note_ar = f"تم حفظ الاحتمالات الإحصائية محلياً (نموذج Gemini '{gemini_model}' غير متاح - HTTP 404).{free_tier_note}"
    elif gemini_status == "rate_limited_429":
        note_ar = f"تم حفظ الاحتمالات الإحصائية محلياً (تم تجاوز حد طلبات Gemini مؤقتاً - HTTP 429).{free_tier_note}"
    elif gemini_status == "http_503":
        note_ar = f"تم حفظ الاحتمالات الإحصائية محلياً (خادم Gemini مزدحم مؤقتاً - HTTP 503).{free_tier_note}"
    else:
        note_ar = f"تم تحديث الإحصاءات والاحتمالات محلياً (تحليل Gemini غير مفعّل أو تعذر الوصول إليه).{free_tier_note}"

    track_record = update_track_record(prev_data, processed_matches, now_iso, coupons=coupons, date_str=date_str)
    return {
        "meta": {
            "date": date_str,
            "last_updated": now_iso,
            "timezone": "UTC",
            "mode": "heavy",
            "is_sample_data": False,
            "provider": provider.name,
            "gemini_used": gemini_used,
            "gemini_model": gemini_model,
            "gemini_status": gemini_status,
            "note_ar": note_ar,
            "quota": provider.quota.to_dict(),
            "learning_summary": learning_summary,
        },
        "track_record": track_record,
        "coupons": coupons,
        "matches": processed_matches,
    }


def grade_special_markets_on_match(m: Dict[str, Any]) -> None:
    """Populate `hit: True/False` on corner & yellow card markets when final actual_stats exist."""
    if m.get("status") != "finished":
        return
    act = m.get("actual_stats") or {}
    c_tot = act.get("corners_total")
    y_tot = act.get("yellow_total")
    for p in m.get("special_markets") or []:
        mk = p.get("market_key", "")
        if mk == "corners_over_75" and c_tot is not None:
            p["hit"] = c_tot >= 8
        elif mk == "corners_over_85" and c_tot is not None:
            p["hit"] = c_tot >= 9
        elif mk == "corners_over_95" and c_tot is not None:
            p["hit"] = c_tot >= 10
        elif mk == "cards_over_25" and y_tot is not None:
            p["hit"] = y_tot >= 3
        elif mk == "cards_over_35" and y_tot is not None:
            p["hit"] = y_tot >= 4
        elif mk == "cards_over_45" and y_tot is not None:
            p["hit"] = y_tot >= 5


class Scores365AlgeriaClient:
    """Zero-key free public client for Arab leagues via 365Scores (Algeria, Morocco, Tunisia, Egypt) with native Arabic names."""

    BASE_URL = "https://webws.365scores.com/web"
    HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "Accept": "application/json"}

    def __init__(self) -> None:
        self._table_cache: Dict[int, Dict[str, Any]] = {}
        self._past_cache: Dict[int, List[Dict[str, Any]]] = {}
        self._stats_cache: Dict[str, Dict[int, Dict[str, float]]] = {}

    @staticmethod
    def _logo_url(comp: Dict[str, Any]) -> str:
        cid = comp.get("id")
        if not cid:
            return ""
        img_v = comp.get("imageVersion") or 1
        return f"https://imagecache.365scores.com/image/upload/f_png,w_96,h_96,c_limit,q_auto:eco/v{img_v}/Competitors/{cid}"

    @staticmethod
    def _normalize_status(status_group: int, status_text: str = "") -> Tuple[str, str]:
        if status_group == 3:
            return "live", ("HT" if "استراحة" in status_text or "HT" in status_text.upper() else "LIVE")
        if status_group == 4:
            if any(k in (status_text or "") for k in ("مؤجل", "ألغي", "ملغ")):
                return "postponed", "PST"
            return "finished", "FT"
        if any(k in (status_text or "") for k in ("مؤجل", "ألغي", "ملغ")):
            return "postponed", "PST"
        return "upcoming", "NS"

    def _normalize_game(self, gm: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        lg_info = ARAB_365_BY_COMP.get(gm.get("competitionId"))
        if not lg_info:
            return None
        gid = gm.get("id")
        hc = gm.get("homeCompetitor") or {}
        ac = gm.get("awayCompetitor") or {}
        if not gid or not hc.get("id") or not ac.get("id"):
            return None
        grp = int(gm.get("statusGroup") or 2)
        st_txt = str(gm.get("statusText") or "")
        st, st_short = self._normalize_status(grp, st_txt)
        gt = gm.get("gameTime")
        minute = 90 if st == "finished" else (int(gt) if st == "live" and gt is not None and gt >= 0 else None)
        hs = hc.get("score")
        as_ = ac.get("score")
        h_score = int(round(float(hs))) if hs is not None and float(hs) >= 0 and st != "upcoming" else None
        a_score = int(round(float(as_))) if as_ is not None and float(as_) >= 0 and st != "upcoming" else None
        # Detect group (East / West) for multi-group leagues like Algerian Ligue 2 (alg.2)
        grp_num = gm.get("groupNum")
        grp_by = str(gm.get("competitionGroupByName") or "")
        lg_display_ar = lg_info["name_ar"]
        group_name_ar = ""
        if lg_info["slug"] == "alg.2":
            if grp_num == 1 or "شرق" in grp_by:
                group_name_ar = "شرق"
                lg_display_ar = "الدوري الجزائري القسم الثاني — شرق"
            elif grp_num == 2 or "غرب" in grp_by:
                group_name_ar = "غرب"
                lg_display_ar = "الدوري الجزائري القسم الثاني — غرب"
        return {
            "id": f"s365-{gid}",
            "s365_id": str(gid),
            "fixture_id_num": int(gid),
            "group_num": int(grp_num) if grp_num in (1, 2) else None,
            "kickoff": normalize_utc_iso(gm.get("startTime")),
            "status": st,
            "status_short": st_short,
            "minute": minute,
            "league": {
                "id": lg_info["slug"],
                "name": lg_info["name_en"],
                "name_ar": lg_display_ar,
                "country": lg_info["country"],
                "logo": "",
                "priority": lg_info["priority"],
                **({"group_name_ar": group_name_ar} if group_name_ar else {}),
            },
            "home": {"id": int(hc["id"]), "name": hc.get("name") or "Home", "name_ar": hc.get("name") or "Home", "logo": self._logo_url(hc)},
            "away": {"id": int(ac["id"]), "name": ac.get("name") or "Away", "name_ar": ac.get("name") or "Away", "logo": self._logo_url(ac)},
            "score": {"home": h_score, "away": a_score},
        }

    def fetch_fixtures_by_date(self, date_str: str) -> List[Dict[str, Any]]:
        dt_obj = dt.datetime.strptime(date_str, "%Y-%m-%d")
        dmy = dt_obj.strftime("%d/%m/%Y")
        url = f"{self.BASE_URL}/games/allscores/?appTypeId=5&langId=27&startDate={dmy}&endDate={dmy}&sports=1"
        body, _ = http_get_json(url, self.HEADERS, timeout=15)
        out: List[Dict[str, Any]] = []
        for gm in (body.get("games") or []):
            norm = self._normalize_game(gm)
            if norm:
                out.append(norm)
        return out

    def fetch_standings(self, comp_id: int = 560) -> Dict[str, Any]:
        if comp_id in self._table_cache:
            return self._table_cache[comp_id]
        url = f"{self.BASE_URL}/standings/?appTypeId=5&langId=27&competitions={comp_id}"
        table: Dict[str, Any] = {"available": False, "by_id": {}, "by_name": {}, "groups": [], "avg_ppg": 1.35, "avg_gf": 1.1}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=15)
            tbls = body.get("standings") or []
            st_obj = tbls[0] if tbls else {}
            rows = st_obj.get("rows") or []
            raw_groups = st_obj.get("groups") or []
            group_labels = {int(g.get("num")): str(g.get("name") or "").strip() for g in raw_groups if g.get("num") is not None}
            grouped_teams: Dict[int, List[Dict[str, Any]]] = {}
            embedded_games: List[Dict[str, Any]] = []
            seen_emb: set[str] = set()
            ppgs: List[float] = []
            gfs: List[float] = []
            for r in rows:
                c = r.get("competitor") or {}
                tid = int(c.get("id") or 0)
                nm = str(c.get("name") or "").strip()
                gnum = int(r.get("groupNum") or 0)
                gp = int(r.get("gamePlayed") or 0)
                pts = int(round(float(r.get("points") or 0)))
                gf = int(round(float(r.get("for") or 0)))
                ga = int(round(float(r.get("against") or 0)))
                gd = int(round(float(r.get("ratio") if r.get("ratio") is not None else (gf - ga))))
                ppg = round(pts / gp, 2) if gp > 0 else 0.0
                gf_pg = round(gf / gp, 2) if gp > 0 else 0.0
                ga_pg = round(ga / gp, 2) if gp > 0 else 0.0
                rec = {
                    "id": tid,
                    "name": nm,
                    "name_ar": nm,
                    "logo": self._logo_url(c),
                    "rank": int(r.get("position") or 0),
                    "rank_change": int(r.get("positionChange") or 0),
                    "group_num": gnum if gnum else None,
                    "group_name_ar": group_labels.get(gnum, ""),
                    "points": pts,
                    "gp": gp,
                    "gf": gf,
                    "ga": ga,
                    "gd": gd,
                    "ppg": ppg,
                    "gf_pg": gf_pg,
                    "ga_pg": ga_pg,
                    "wins": int(r.get("gamesWon") or 0),
                    "draws": int(r.get("gamesEven") or 0),
                    "losses": int(r.get("gamesLost") or 0),
                }
                if tid:
                    table["by_id"][tid] = rec
                if nm:
                    table["by_name"][nm.lower()] = rec
                if gnum:
                    grouped_teams.setdefault(gnum, []).append(rec)
                if gp >= 3:
                    ppgs.append(ppg)
                    gfs.append(gf_pg)
                # Harvest embedded detailedRecentForm matches (unlocks real MLE & form pills for Ligue 2!)
                for eg in (r.get("detailedRecentForm") or []):
                    egid = str(eg.get("id") or "")
                    if egid and egid not in seen_emb:
                        seen_emb.add(egid)
                        norm_eg = self._normalize_game(eg)
                        if norm_eg and norm_eg["status"] == "finished" and norm_eg["score"]["home"] is not None:
                            embedded_games.append(norm_eg)
            if len(grouped_teams) >= 2:
                for gn in sorted(grouped_teams):
                    glbl = group_labels.get(gn) or f"المجموعة {gn}"
                    gt = sorted(grouped_teams[gn], key=lambda x: (x.get("rank") or 999, -(x.get("points") or 0), -(x.get("gd") or 0)))
                    table["groups"].append({"num": gn, "name_ar": f"مجموعة {glbl}" if not glbl.startswith("مجموع") else glbl, "teams": gt})
            if embedded_games:
                existing_past = self._past_cache.get(comp_id) or []
                by_pid = {m["id"]: m for m in existing_past}
                for em in embedded_games:
                    by_pid.setdefault(em["id"], em)
                merged_past = sorted(by_pid.values(), key=lambda m: m.get("kickoff") or "", reverse=True)
                self._past_cache[comp_id] = merged_past
            if table["by_id"]:
                table["available"] = True
                if ppgs:
                    table["avg_ppg"] = round(sum(ppgs) / len(ppgs), 2)
                if gfs:
                    table["avg_gf"] = round(sum(gfs) / len(gfs), 2)
        except Exception as exc:
            print(f"[warn] 365Scores standings skipped for comp {comp_id}: {exc}", file=sys.stderr)
        self._table_cache[comp_id] = table
        return table

    def lookup_standings(self, home_id: int, away_id: int, tbl: Dict[str, Any]) -> Dict[str, Any]:
        if tbl.get("available"):
            h = tbl["by_id"].get(int(home_id))
            a = tbl["by_id"].get(int(away_id))
            if h and a:
                out: Dict[str, Any] = {"available": True, "home": h, "away": a}
                if tbl.get("avg_gf"):
                    out["group_avg_gf"] = tbl["avg_gf"]
                if tbl.get("avg_ppg"):
                    out["group_avg_ppg"] = tbl["avg_ppg"]
                return out
        return {"available": False}

    @staticmethod
    def build_group_table(tbl: Dict[str, Any], group_num: Optional[int]) -> Dict[str, Any]:
        """Treat a group (e.g., Algerian Ligue 2 East/West) as a completely independent league table."""
        if not group_num or not tbl.get("groups"):
            return tbl
        grp = next((g for g in tbl["groups"] if int(g.get("num") or 0) == int(group_num)), None)
        if not grp or not grp.get("teams"):
            return tbl
        teams = grp["teams"]
        by_id = {int(t["id"]): t for t in teams if t.get("id")}
        by_name = {str(t["name"]).strip().lower(): t for t in teams if t.get("name")}
        ppgs = [float(t["ppg"]) for t in teams if int(t.get("gp") or 0) >= 3]
        gfs = [float(t["gf_pg"]) for t in teams if int(t.get("gp") or 0) >= 3]
        return {
            "available": True,
            "by_id": by_id,
            "by_name": by_name,
            "avg_ppg": round(sum(ppgs) / len(ppgs), 2) if ppgs else tbl.get("avg_ppg", 1.35),
            "avg_gf": round(sum(gfs) / len(gfs), 2) if gfs else tbl.get("avg_gf", 1.1),
            "group_num": int(group_num),
            "group_name_ar": grp.get("name_ar", ""),
        }

    def fetch_past_results(self, comp_id: int = 560) -> List[Dict[str, Any]]:
        if comp_id in self._past_cache and len(self._past_cache[comp_id]) >= 15:
            return self._past_cache[comp_id]
        url = f"{self.BASE_URL}/games/results/?appTypeId=5&langId=27&competitions={comp_id}&onlyMajorGames=false"
        by_pid: Dict[str, Dict[str, Any]] = {m["id"]: m for m in (self._past_cache.get(comp_id) or [])}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=15)
            for gm in (body.get("games") or []):
                if gm.get("competitionId") != comp_id:
                    continue
                norm = self._normalize_game(gm)
                if norm and norm["status"] == "finished" and norm["score"]["home"] is not None:
                    by_pid.setdefault(norm["id"], norm)
        except Exception as exc:
            print(f"[warn] 365Scores past results skipped for comp {comp_id}: {exc}", file=sys.stderr)
        out = sorted(by_pid.values(), key=lambda m: m.get("kickoff") or "", reverse=True)
        self._past_cache[comp_id] = out
        return out

    def get_team_recent(self, team_id: int, comp_id: int = 560, limit: int = 15) -> List[Dict[str, Any]]:
        past = self.fetch_past_results(comp_id)
        return [m for m in past if m["home"]["id"] == team_id or m["away"]["id"] == team_id][:limit]

    def get_h2h(self, home_id: int, away_id: int, comp_id: int = 560, limit: int = 5) -> List[Dict[str, Any]]:
        pair = {int(home_id), int(away_id)}
        return [m for m in self.fetch_past_results(comp_id) if {m["home"]["id"], m["away"]["id"]} == pair][:limit]

    def fetch_game_stats(self, game_id: str) -> Tuple[str, Dict[int, Dict[str, float]]]:
        gid = str(game_id).replace("s365-", "").strip()
        if gid in self._stats_cache:
            return gid, self._stats_cache[gid]
        url = f"{self.BASE_URL}/game/stats/?appTypeId=5&langId=1&games={gid}"
        parsed: Dict[int, Dict[str, float]] = {}
        try:
            body, _ = http_get_json(url, self.HEADERS, timeout=14)
            for s in (body.get("statistics") or []):
                cid = int(s.get("competitorId") or 0)
                if not cid:
                    continue
                nm = str(s.get("name") or "").strip().lower()
                val = parse_stat_num(str(s.get("value") or "").replace("%", ""))
                if val is None:
                    continue
                bucket = parsed.setdefault(cid, {"corners": -1.0, "yellows": -1.0, "reds": -1.0, "sot": -1.0, "total_shots": -1.0, "poss": -1.0})
                if nm == "corners":
                    bucket["corners"] = val
                elif nm == "yellow cards":
                    bucket["yellows"] = val
                elif nm == "red cards":
                    bucket["reds"] = val
                elif nm == "shots on target":
                    bucket["sot"] = val
                elif nm == "total shots":
                    bucket["total_shots"] = val
                elif nm == "possession":
                    bucket["poss"] = val
        except Exception:
            pass
        self._stats_cache[gid] = parsed
        return gid, parsed

    def fetch_game_meta(self, game_id: str, home_id: int, away_id: int) -> Dict[str, Any]:
        gid = str(game_id).replace("s365-", "").strip()
        out: Dict[str, Any] = {"lineups": {"confirmed": False}, "injuries": {"available": False, "home": [], "away": [], "referee": None, "venue": None}}
        try:
            url = f"{self.BASE_URL}/game/?appTypeId=5&langId=27&gameId={gid}"
            body, _ = http_get_json(url, self.HEADERS, timeout=12)
            gm = body.get("game") or {}
            venue = ((gm.get("venue") or {}).get("name") or "").strip() or None
            out["injuries"]["venue"] = venue
            for side, comp in [("home", gm.get("homeCompetitor") or {}), ("away", gm.get("awayCompetitor") or {})]:
                lu = comp.get("lineups") or {}
                members = [m for m in (lu.get("members") or []) if m.get("status") == 1]
                if len(members) >= 9:
                    out["lineups"][f"{side}_starters"] = len(members)
                    out["lineups"][f"{side}_formation"] = lu.get("formation")
                    out["lineups"][f"{side}_key_players"] = [m.get("name") for m in members[:5] if m.get("name")]
            out["lineups"]["confirmed"] = int(out["lineups"].get("home_starters") or 0) >= 9 and int(out["lineups"].get("away_starters") or 0) >= 9
        except Exception:
            pass
        return out

    def enrich_discipline_stats(self, items: List[Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]], sample_per_team: int = 5) -> None:
        gids: set[str] = set()
        for _, hr, ar in items:
            for rec in (hr[:sample_per_team], ar[:sample_per_team]):
                for m in rec:
                    if m.get("s365_id"):
                        gids.add(str(m["s365_id"]))
        if gids:
            with ThreadPoolExecutor(max_workers=8) as pool:
                futs = [pool.submit(self.fetch_game_stats, gid) for gid in gids]
                for fut in as_completed(futs):
                    try:
                        fut.result()
                    except Exception:
                        pass

        def summ(tid: int, rec: List[Dict[str, Any]]) -> Dict[str, Any]:
            cf, ca, yf, ya, sf, tsf, psf = [], [], [], [], [], [], []
            for m in rec[:sample_per_team]:
                bx = self._stats_cache.get(str(m.get("s365_id") or "")) or {}
                if not bx:
                    continue
                own = bx.get(tid)
                opp = next((v for k, v in bx.items() if k != tid), None)
                if own:
                    if own["corners"] >= 0: cf.append(own["corners"])
                    if own["yellows"] >= 0: yf.append(own["yellows"])
                    if own["sot"] >= 0: sf.append(own["sot"])
                    if own["total_shots"] >= 0: tsf.append(own["total_shots"])
                    if own["poss"] >= 0: psf.append(own["poss"])
                if opp:
                    if opp["corners"] >= 0: ca.append(opp["corners"])
                    if opp["yellows"] >= 0: ya.append(opp["yellows"])
            avg_sot = round(sum(sf) / len(sf), 1) if sf else None
            avg_ts = round(sum(tsf) / len(tsf), 1) if tsf else None
            avg_cf = round(sum(cf) / len(cf), 1) if cf else None
            pxg = round(clamp(0.055 * (avg_ts or ((avg_sot or 3.5) * 2.5)) + 0.21 * (avg_sot or 3.5) + 0.015 * (avg_cf or 4.0), 0.3, 3.2), 2) if avg_sot is not None else None
            return {
                "c_n": len(cf), "cf": avg_cf, "ca": round(sum(ca) / len(ca), 1) if ca else None,
                "y_n": len(yf), "yf": round(sum(yf) / len(yf), 1) if yf else None, "ya": round(sum(ya) / len(ya), 1) if ya else None,
                "s_n": len(sf), "sot": avg_sot, "ts": avg_ts, "poss": round(sum(psf) / len(psf), 1) if psf else None, "pxg": pxg,
            }

        for fx, hr, ar in items:
            mm = fx.get("_model_ref")
            if not mm:
                continue
            hs, as_ = summ(fx["home"]["id"], hr), summ(fx["away"]["id"], ar)
            specials: List[Dict[str, Any]] = []
            c_blk: Dict[str, Any] = {"available": False}
            if hs["cf"] is not None and as_["cf"] is not None:
                hc = ((hs["cf"] + (as_["ca"] if as_["ca"] is not None else hs["cf"])) / 2.0) * 1.04
                ac = ((as_["cf"] + (hs["ca"] if hs["ca"] is not None else as_["cf"])) / 2.0) * 0.96
                tc = clamp(hc + ac, 4.5, 15.0)
                c_ok = hs["c_n"] >= 3 and as_["c_n"] >= 3
                c_blk = {
                    "available": True, "expected_home": round(hc, 1), "expected_away": round(ac, 1), "expected_total": round(tc, 1),
                    "home": {"sample": hs["c_n"], "avg_for": hs["cf"], "avg_against": hs["ca"]},
                    "away": {"sample": as_["c_n"], "avg_for": as_["cf"], "avg_against": as_["ca"]},
                }
                for key, line in [("corners_over_75", 7.5), ("corners_over_85", 8.5), ("corners_over_95", 9.5)]:
                    raw_p = int(round(clamp(poisson_sf_ge(tc, line) * 100.0, 10.0, 93.0)))
                    c_off = int(clamp((mm.get("_cal_offsets") or {}).get(key, 0), -MAX_CALIBRATION_ADJ, MAX_CALIBRATION_ADJ))
                    pct = int(clamp(raw_p + c_off, 10.0, 93.0))
                    conf = "high" if (pct >= 76 and c_ok) else ("medium" if pct >= 58 else "low")
                    specials.append({
                        "market_key": key, "label_ar": MARKET_META[key]["label_ar"], "short_ar": MARKET_META[key]["short_ar"],
                        "category": MARKET_META[key]["category"], "probability": pct, "confidence": conf, "confidence_ar": confidence_label_ar(conf),
                        "reason_ar": f"المتوسط المتوقع {tc:.1f} ركنية ({fx['home']['name_ar']} {hs['cf']} • {fx['away']['name_ar']} {as_['cf']}).",
                    })
            y_blk: Dict[str, Any] = {"available": False}
            specials.sort(key=lambda x: x["probability"], reverse=True)
            mm["stats"]["corners"] = c_blk
            mm["stats"]["cards"] = y_blk
            mm["stats"]["shots_on_target"] = {"available": hs["sot"] is not None and as_["sot"] is not None, "home": hs["sot"], "away": as_["sot"]}
            mm["stats"]["advanced_metrics"] = {
                "available": any(v is not None for v in (hs["pxg"], hs["poss"], hs["ts"])),
                "sample_size": max(hs["s_n"], as_["s_n"]),
                "home": {"proxy_xg": hs["pxg"], "total_shots": hs["ts"], "sot": hs["sot"], "possession_pct": hs["poss"]},
                "away": {"proxy_xg": as_["pxg"], "total_shots": as_["ts"], "sot": as_["sot"], "possession_pct": as_["poss"]},
            }
            specials.append(compute_ht_over_05_pick(float(mm["stats"].get("xg_total") or 2.0), mm["stats"]["advanced_metrics"]))
            specials.sort(key=lambda x: x["probability"], reverse=True)
            mm["special_markets"] = specials

    def enrich_actual_stats(self, matches: List[Dict[str, Any]]) -> int:
        updated = 0
        for m in matches:
            mid = str(m.get("id") or "")
            if not mid.startswith("s365-") or m.get("status") not in ("live", "finished"):
                continue
            gid = mid.replace("s365-", "")
            hid = int((m.get("home") or {}).get("id") or 0)
            aid = int((m.get("away") or {}).get("id") or 0)
            _, parsed = self.fetch_game_stats(gid)
            hs = parsed.get(hid) or {}
            as_ = parsed.get(aid) or {}
            if not hs and not as_:
                continue
            def iv(d: Dict[str, float], k: str) -> Optional[int]:
                v = d.get(k, -1.0)
                return int(round(v)) if v is not None and v >= 0 else None
            def fv(d: Dict[str, float], k: str) -> Optional[float]:
                v = d.get(k, -1.0)
                return round(v, 1) if v is not None and v >= 0 else None
            ch, ca = iv(hs, "corners"), iv(as_, "corners")
            yh, ya = iv(hs, "yellows"), iv(as_, "yellows")
            rh, ra = iv(hs, "reds"), iv(as_, "reds")
            soth, sota = iv(hs, "sot"), iv(as_, "sot")
            posh, posa = fv(hs, "poss"), fv(as_, "poss")
            if all(v is None for v in (ch, ca, yh, ya, soth, sota, posh, posa)):
                continue
            m["actual_stats"] = {
                "is_final": m.get("status") == "finished",
                "corners_home": ch, "corners_away": ca,
                "corners_total": (ch + ca) if (ch is not None and ca is not None) else None,
                "yellow_home": yh, "yellow_away": ya,
                "yellow_total": (yh + ya) if (yh is not None and ya is not None) else None,
                "red_home": rh, "red_away": ra,
                "shots_on_target_home": soth, "shots_on_target_away": sota,
                "possession_home": posh, "possession_away": posa,
            }
            grade_special_markets_on_match(m)
            updated += 1
        return updated


def export_all_league_standings(provider: "EspnSoccerProvider", now_iso: str) -> Dict[str, Any]:
    """Export all 14 major domestic league tables into data/standings.json (ESPN v2 + 4 Arab leagues on 365Scores)."""
    missing = [slug for slug, _ in STANDINGS_LEAGUES if slug not in ARAB_365_BY_SLUG and slug not in provider._league_table_cache]
    if missing:
        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = [pool.submit(provider.fetch_league_table, sl) for sl in missing]
            for fut in as_completed(futs):
                try:
                    fut.result()
                except Exception:
                    pass
    arab_client = Scores365AlgeriaClient()
    arab_tables: Dict[str, Dict[str, Any]] = {}
    for info in ARAB_365_LEAGUES:
        try:
            arab_tables[info["slug"]] = arab_client.fetch_standings(info["comp_id"])
        except Exception as exc:
            print(f"[warn] Could not export {info['slug']} standings: {exc}", file=sys.stderr)
    leagues_out: List[Dict[str, Any]] = []
    for slug, name_ar in STANDINGS_LEAGUES:
        tbl = arab_tables.get(slug) if slug in ARAB_365_BY_SLUG else (provider._league_table_cache.get(slug) or {})
        if not tbl or not tbl.get("available"):
            continue
        teams = list((tbl.get("by_id") or {}).values())
        if not teams:
            teams = list((tbl.get("by_name") or {}).values())
        teams.sort(key=lambda r: (r.get("rank") or 999, -(r.get("points") or 0), -(r.get("gd") or 0)))
        lg_entry: Dict[str, Any] = {
            "id": slug,
            "name_ar": name_ar,
            "avg_ppg": tbl.get("avg_ppg", 1.35),
            "avg_gf": tbl.get("avg_gf", 1.35),
            "teams": teams,
        }
        if tbl.get("groups"):
            lg_entry["groups"] = tbl["groups"]
        leagues_out.append(lg_entry)
    payload = {
        "meta": {
            "last_updated": now_iso,
            "leagues_count": len(leagues_out),
            "source": "espn_v2_and_365scores",
        },
        "leagues": leagues_out,
    }
    if leagues_out:
        atomic_write_json(STANDINGS_FILE, payload)
        print(f"[info] Saved {len(leagues_out)} league standings tables -> {STANDINGS_FILE}")
    return payload


def run_light_mode(
    provider: BaseFootballProvider,
    date_str: str,
    prev_data: Dict[str, Any],
) -> Dict[str, Any]:
    now_iso = iso_utc()
    print(f"[info] Running HOURLY FULL-STATS UPDATE mode via {provider.name} (scores + goals + corners + cards)...")
    fixtures = provider.fetch_fixtures_by_date(date_str)
    by_id = {f["id"]: f for f in fixtures}
    alg_client: Optional[Scores365AlgeriaClient] = None
    if any(str(m.get("id") or "").startswith("s365-") for m in prev_data.get("matches", [])):
        try:
            alg_client = Scores365AlgeriaClient()
            for afx in alg_client.fetch_fixtures_by_date(date_str):
                by_id[afx["id"]] = afx
        except Exception as exc:
            print(f"[warn] Hourly Algerian Ligue 1 refresh skipped: {exc}", file=sys.stderr)

    merged: List[Dict[str, Any]] = []
    updated_count = 0
    for old_m in prev_data.get("matches", []):
        m = dict(old_m)
        latest = by_id.get(m["id"])
        if latest:
            if latest.get("kickoff"):
                m["kickoff"] = latest["kickoff"]
            m["status"] = latest["status"]
            m["status_short"] = latest["status_short"]
            m["minute"] = latest["minute"]
            m["score"] = latest["score"]
            updated_count += 1
        merged.append(m)

    # Refresh live/final boxscores (corners, cards, shots, possession) + lineups (~1h before kickoff)
    stats_updated = 0
    if isinstance(provider, EspnSoccerProvider):
        stats_updated = provider.enrich_actual_match_stats(merged)
    if alg_client is not None:
        stats_updated += alg_client.enrich_actual_stats(merged)
        # Also check confirmed lineups for upcoming matches starting within ~2h
        for m in merged:
            if m.get("status") != "upcoming":
                continue
            k_dt = parse_iso(m.get("kickoff"))
            if not k_dt or abs((k_dt - utc_now()).total_seconds()) > 7200:
                continue
            slug = (m.get("league") or {}).get("id") or "eng.1"
            eid = str(m.get("id") or "").replace("espn-", "")
            if not eid.isdigit():
                continue
            summ = provider._get_summary(slug, eid)
            lu = extract_lineups_snapshot(summ, (m.get("home") or {}).get("id", 0), (m.get("away") or {}).get("id", 0))
            if lu.get("confirmed"):
                m.setdefault("stats", {})["lineups"] = lu
            mc_fresh = extract_market_consensus(summ)
            if mc_fresh.get("available"):
                prev_mc = (m.get("stats") or {}).get("market_consensus")
                m.setdefault("stats", {})["market_consensus"] = merge_market_line_movement(prev_mc, mc_fresh)
            inj = extract_injuries_and_officials(summ, (m.get("home") or {}).get("id", 0), (m.get("away") or {}).get("id", 0))
            if inj.get("available") or inj.get("referee"):
                m.setdefault("stats", {})["injuries"] = inj

    coupons = refresh_coupon_statuses(prev_data.get("coupons") or [], merged)
    if not coupons and len(merged) >= 3:
        coupons = build_default_coupons(merged)

    learning_state = load_learning_state(LEARNING_FILE)
    learning_state, graded_now = update_learning_state(learning_state, merged, now_iso)
    if graded_now > 0 or not LEARNING_FILE.exists():
        atomic_write_json(LEARNING_FILE, learning_state)
        print(f"[info] Learning state updated: graded {graded_now} new market outcomes (total {learning_state['total_graded']}).")
    elo_state = load_elo_state(ELO_FILE)
    elo_upd = update_elo_ratings(elo_state, merged, now_iso)
    if elo_upd > 0 or not ELO_FILE.exists():
        atomic_write_json(ELO_FILE, elo_state)
    learning_summary = build_learning_summary(learning_state)

    track_record = update_track_record(prev_data, merged, now_iso, coupons=coupons, date_str=date_str)
    meta = dict(prev_data.get("meta", {}))
    meta.update(
        {
            "date": date_str,
            "last_updated": now_iso,
            "timezone": "UTC",
            "mode": "light",
            "is_sample_data": False,
            "provider": provider.name,
            "note_ar": (
                f"تحديث ساعي شامل: النتائج والأهداف ({updated_count} مباراة)"
                + (f" وإحصاءات الركنيات ({stats_updated} مباراة)." if stats_updated else ".")
            ),
            "quota": provider.quota.to_dict(),
            "learning_summary": learning_summary,
        }
    )
    return {
        "meta": meta,
        "track_record": track_record,
        "coupons": coupons,
        "matches": merged,
    }


def decide_mode(requested: str, prev_data: Optional[Dict[str, Any]], date_str: str, quiet_skip: bool, provider_name: str = "") -> str:
    req = (requested or "auto").strip().lower()
    if req in {"heavy", "light", "mock"}:
        return req

    # Auto mode decision logic
    same_provider = (not provider_name) or (prev_data and prev_data.get("meta", {}).get("provider") == provider_name)
    has_today_real = bool(
        prev_data
        and same_provider
        and prev_data.get("meta", {}).get("date") == date_str
        and not prev_data.get("meta", {}).get("is_sample_data", False)
        and len(prev_data.get("matches", [])) > 0
    )
    if not has_today_real:
        return "heavy"

    # Quiet hours guard (only applies when explicitly enabled for capped API providers)
    now_hour = utc_now().hour
    any_live = any(m.get("status") == "live" for m in prev_data.get("matches", []))
    if quiet_skip and provider_name != "espn" and (now_hour in QUIET_HOURS_UTC) and not any_live:
        return "skip"

    return "light"


def main() -> int:
    parser = argparse.ArgumentParser(description="Update data/today_matches.json safely within free API quota.")
    parser.add_argument("--mode", choices=["auto", "heavy", "light", "mock"], default=None, help="Override update mode.")
    parser.add_argument("--date", default=None, help="Target date YYYY-MM-DD (default: today UTC).")
    parser.add_argument("--max-matches", type=int, default=None, help="Cap number of prioritized matches in heavy mode.")
    args = parser.parse_args()

    load_dotenv_file(ENV_FILE)

    date_str = args.date or utc_now().strftime("%Y-%m-%d")
    provider_name = os.getenv("FOOTBALL_PROVIDER", DEFAULT_PROVIDER).strip().lower() or DEFAULT_PROVIDER
    football_key = os.getenv("FOOTBALL_API_KEY", "").strip()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    max_matches = args.max_matches or int(os.getenv("MAX_HEAVY_MATCHES", "32"))
    daily_budget = int(os.getenv("DAILY_REQUEST_BUDGET", "95"))
    quiet_skip = os.getenv("QUIET_HOURS_SKIP", "false").strip().lower() not in {"0", "false", "no"}
    requested_mode = args.mode or os.getenv("UPDATE_MODE", "auto")

    prev_data = load_existing_data(OUTPUT_FILE)

    # Graceful fallback to realistic mock sample data if mock requested or keyed provider lacks a key
    needs_key = provider_name not in {"espn", "espn-soccer"}
    if requested_mode == "mock" or (needs_key and is_placeholder_key(football_key)):
        if requested_mode != "mock":
            print(f"[info] FOOTBALL_API_KEY not configured for provider '{provider_name}' — generating mock sample data.")
        data = build_mock_dataset(date_str, iso_utc())
        atomic_write_json(OUTPUT_FILE, data)
        print(f"[done] Wrote {len(data['matches'])} sample matches to {OUTPUT_FILE}")
        return 0

    mode = decide_mode(requested_mode, prev_data, date_str, quiet_skip, provider_name=provider_name)
    if mode == "skip":
        print(f"[info] Quiet hours ({utc_now().strftime('%H:%M')} UTC) and no live matches — skipping API call to save quota.")
        return 0

    prev_quota = prev_data.get("meta", {}).get("quota") if prev_data else None
    quota = QuotaTracker(date_str=date_str, daily_budget=daily_budget, prev_quota=prev_quota)
    provider = build_provider(provider_name, football_key, quota)

    try:
        if mode == "light" and prev_data and prev_data.get("meta", {}).get("date") == date_str:
            new_data = run_light_mode(provider, date_str, prev_data)
        else:
            new_data = run_heavy_mode(provider, date_str, max_matches, gemini_key, gemini_model, prev_data)
    except Exception as exc:
        print(f"[error] Update failed: {exc}", file=sys.stderr)
        # Keep existing valid data intact instead of corrupting it
        if prev_data:
            print("[info] Preserving existing data/today_matches.json intact.", file=sys.stderr)
            return 1
        print("[info] No existing file found — writing mock fallback data.", file=sys.stderr)
        new_data = build_mock_dataset(date_str, iso_utc())
        new_data["meta"]["note_ar"] = f"تم استخدام بيانات تجريبية بسبب تعذر الاتصال بالمزود: {exc}"

    atomic_write_json(OUTPUT_FILE, new_data)
    print(
        f"[done] Mode={new_data['meta']['mode']} | Matches={len(new_data['matches'])} | "
        f"Quota used today={quota.used_today}/{quota.daily_budget} -> {OUTPUT_FILE}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
