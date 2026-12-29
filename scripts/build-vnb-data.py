#!/usr/bin/env python3
"""
build-vnb-data.py — Offline-Datenpipeline für netzentgelte-rechner.de

Quellen (alle öffentlich, mit lokalem Cache in scripts/.cache/):
  1. OpenPLZ API   — alle deutschen PLZ + Ortsnamensliste je Bundesland
                     https://openplzapi.org/de/FederalStates/{01..16}/Localities
  2. Par14a-Database (github.com/the78mole/Par14a-Database)
                     data/vnb.csv, data/{jahr}/preisblatt.csv, data/{jahr}/m3_zeitfenster.csv
                     — Jahr 2027 wird zuerst versucht und pro VNB bevorzugt,
                       ohne 2027-Zeile gilt die 2026-Zeile (nie erfundene Preise).
  3. Optional: vnbdigital-API (Paket `vnbdigital-client`, API-Key via
     Umgebungsvariable VNBDIGITAL_API_KEY) für PLZ -> VNB-Mapping.
     Ohne Key: kuratierte Stadt-Map + Orts-Match + Bundesland-Fallback.

Ausgabe:
  src/data/plz-map.json       — PLZ, Stadt, Kreis, Bundesland, VNB-Zuordnung
  src/data/vnb-tariffs.json   — §14a-Tarife je Netzbetreiber (brutto, 19 % USt)
  src/data/top-plz-slugs.json— Slugs der bevölkerungsreichsten PLZ (für SEO-Seiten, Round-Robin nach Stadtrang)
  src/data/stats.json         — Kennzahlen (u. a. Bundesdurchschnitt)
  src/data/plz-{0..9}.json     — PLZ-Shards nach erster Ziffer (clientseitiges Lazy-Laden)
  Kopien davon unter public/data/ für den clientseitigen Fetch zur Laufzeit.

Aufruf:
  python3 scripts/build-vnb-data.py            # voller Lauf (alle ~8.200 PLZ)
  python3 scripts/build-vnb-data.py --sample   # schneller Testlauf (erste 50 PLZ)
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "scripts" / ".cache"
SRC_DATA = ROOT / "src" / "data"
PUBLIC_DATA = ROOT / "public" / "data"

OPENPLZ = "https://openplzapi.org/de/FederalStates/{state}/Localities?page={page}&pageSize=50"
PAR14A_RAW = "https://raw.githubusercontent.com/the78mole/Par14a-Database/main/data/{path}"

DATA_STAND = "2026/2027"
VAT = 1.19  # 19 % USt: Preisblätter sind netto
ESTIMATED_MODUL1 = 145.0   # €/Jahr brutto — Bundesdurchschnitt
ESTIMATED_AP = 8.50        # ct/kWh brutto — Bundesdurchschnitt

STATE_KEYS = [f"{i:02d}" for i in range(1, 17)]

REQUEST_TIMEOUT = 30
REQUEST_SLEEP = 0.15  # Sekunden zwischen API-Requests (Rate-Limit)

# ---------------------------------------------------------------------------
# Kuratierte Maps
# ---------------------------------------------------------------------------

# Größte Städte: Stadtname -> Name-Substring des zuständigen VNB (aus vnb.csv verifiziert)
CITY_VNB_OVERRIDES = {
    "münchen": "SWM Infrastruktur",
    "köln": "Rheinische NETZGesellschaft",
    "frankfurt am main": "NRM Netzdienste",
    "düsseldorf": "Netzgesellschaft Düsseldorf",
    "essen": "Westnetz",
    "dortmund": "Dortmunder Netz",
    "bremen": "wesernetz Bremen",
    "dresden": "SachsenNetze GmbH",
    "hannover": "enercity Netz",
    "nürnberg": "N-ERGIE Netz",
    "leipzig": "Netz Leipzig",
    "duisburg": "Netze Duisburg",
    "bochum": "Stadtwerke Bochum Netz",
    "wuppertal": "Wuppertaler Stadtwerke",
    "bielefeld": "Bielefelder Netz",
    "bonn": "Bonn-Netz",
    "münster": "Stadtnetze Münster",
    "karlsruhe": "Stadtwerke Karlsruhe",
    "mannheim": "MVV Netze",
    "augsburg": "LEW Verteilnetz",
    "wiesbaden": "Stadtwerke Wiesbaden",
    "mönchengladbach": "NEW Netz",
    "gelsenkirchen": "Westnetz",
    "aachen": "Regionetz",
    "kiel": "SWKiel Netz",
    "halle (saale)": "Energieversorgung Halle Netz",
    "magdeburg": "Netze Magdeburg",
    "freiburg im breisgau": "bnNETZE",
    "krefeld": "Netzgesellschaft Krefeld",
    "lübeck": "Stadtwerke Lübeck",
    "oberhausen": "Oberhausener Netzgesellschaft",
    "rostock": "Stadtwerke Rostock",
    "mainz": "Mainzer Netze",
    "erfurt": "SWE Netz",
    "kassel": "EAM Netz",
    "saarbrücken": "Stadtwerke Saarbrücken",
    "potsdam": "Netzgesellschaft Potsdam",
    "oldenburg": "EWE NETZ",
    "osnabrück": "Stadtwerke Osnabrück",
    "solingen": "SWS Netze Solingen",
    "heidelberg": "Stadtwerke Heidelberg",
    "darmstadt": "e-netz Südhessen",
    "regensburg": "Regensburg Netz",
    "paderborn": "Westfalen Weser",
    "ingolstadt": "Stadtwerke Ingolstadt",
    "würzburg": "Stadtwerke Würzburg",
    "heilbronn": "NHF Netzgesellschaft",
    "ulm": "Stadtwerke Ulm/Neu-Ulm",
    "wolfsburg": "LSW Netz",
    "göttingen": "Stadtwerke Göttingen",
    "chemnitz": "eins energie",
    "braunschweig": "Braunschweiger Netz",
    "kaiserslautern": "SWK Stadtwerke Kaiserslautern",
    "schwerin": "Netzgesellschaft Schwerin",
    "coburg": "Stadtwerke Coburg",
    "bamberg": "Stadtwerke Bamberg",
    "augsburg": "LEW Verteilnetz",
    "offenbach am main": "Energienetze Offenbach",
    "ludwigshafen am rhein": "Pfalzwerke Netz",
    "trier": "SWT Stadtwerke Trier",
    "jena": "Stadtwerke Jena",
    "dortmund": "Dortmunder Netz",
    "hagen": "Mark-E",
    "hamm": "Energie- und Wasserversorgung Hamm",
    "mülheim an der ruhr": "Westnetz",
    "herne": "Stadtwerke Herne",
    "bottrop": "Westnetz",
    "recklinghausen": "Westnetz",
    "moers": "Westnetz",
    "siegen": "Westnetz",
    "koblenz": "Energieversorgung Koblenz",
    "bergisch gladbach": "GL Netze",
    "cottbus": "Elektroenergieversorgung Cottbus",
    "neubrandenburg": "WEMAG Netz",
    "flensburg": "Stadtwerke Flensburg",
    "neumünster": "Stadtwerke Neumünster",
    "passau": "Stadtwerke Passau",
    "bayreuth": "Stadtwerke Bayreuth",
    "rosenheim": "Stadtwerke Rosenheim",
    "landshut": "Stadtwerke Landshut",
    "schweinfurt": "Stadtwerke Schweinfurt",
    "ansbach": "Stadtwerke Ansbach",
    "kempten (allgäu)": "KEW",
    "aalen": "Stadtwerke Aalen",
    "tübingen": "Stadtwerke Tübingen",
    "konstanz": "Stadtwerke Konstanz",
    "villingen-schwenningen": "Stadtwerke Villingen-Schwenningen",
    "rastatt": "Stadtwerke Rastatt",
    "freiburg im breisgau": "bnNETZE",
    "offenburg": "bnNETZE",
    "lörrach": "bnNETZE",
    "fellbach": "Stadtwerke Fellbach",
    "waiblingen": "Stadtwerke Waiblingen",
    "sindelfingen": "Stadtwerke Sindelfingen",
    "ludwigsburg": "Stadtwerke Ludwigsburg-Kornwestheim",
    "esslingen am neckar": "Stadtwerke Esslingen",
    "reutlingen": "FairNetz",
    "pforzheim": "SWP Stadtwerke Pforzheim",
    "baden-baden": "Stadtwerke Baden-Baden",
    "hanau": "Hanau Netz",
    "rüsselsheim am main": "Energieversorgung Rüsselsheim",
    "viernheim": "e-netz Südhessen",
    "darmstadt": "e-netz Südhessen",
    "maintal": "e-netz Südhessen",
    "rodgau": "Stadtwerke Rodgau",
    "langen (hessen)": "Stadtwerke Langen",
    "dietzenbach": "Stadtwerke Dietzenbach",
    "düsseldorf": "Netzgesellschaft Düsseldorf",
    "neuss": "Stadtwerke Neuss",
    "viersen": "NEW Netz",
    "grevenbroich": "NEW Netz",
    "moers": "Westnetz",
    "kaarst": "Stadtwerke Kaarst",
    "erkrath": "Stadtwerke Erkrath",
    "hilden": "Stadtwerke Hilden",
    "ratingen": "Stadtwerke Ratingen",
    "würselen": "STAWAG",
    "stolberg (rhld.)": "STAWAG",
    "aachen": "Regionetz",
    "düren": "Westnetz",
    "jülich": "Westnetz",
    "brilon": "Westnetz",
    "soest": "Stadtwerke Soest",
    "lüdenscheid": "Mark-E",
    "iserlohn": "Stadtwerke Iserlohn",
    "hagen": "Mark-E",
    "iserlohn": "Stadtwerke Iserlohn",
    "gütersloh": "Netzgesellschaft Gütersloh",
    "herford": "Westfalen Weser",
    "bünde": "Westfalen Weser",
    "minden": "Mindener Stadtwerke" ,
    "bünde": "Westfalen Weser",
    "detmold": "Stadtwerke Lippe-Weser",
    "paderborn": "Westfalen Weser",
    "gütersloh": "Netzgesellschaft Gütersloh",
    "bielefeld": "Bielefelder Netz",
    "bocholt": "Bocholter Energie",
    "ahaus": "Stadtwerke Ahaus",
    "steinfurt": "Stadtwerke Steinfurt",
    "coesfeld": "Stadtwerke Coesfeld",
    "datteln": "Westnetz",
    "haltern am see": "Stadtwerke Haltern",
    "herten": "Hertener Stadtwerke",
    "marl": "Westnetz",
    "recklinghausen": "Westnetz",
    "castrop-rauxel": "Westnetz",
    "gladbeck": "Westnetz",
    "dorsten": "Westnetz",
    "wuppertal": "Wuppertaler Stadtwerke",
    "solingen": "SWS Netze Solingen",
    "remscheid": "Stadtwerke Remscheid",
    "velbert": "Stadtwerke Velbert",
    "mettmann": "Stadtwerke Mettmann",
    "erlangen": "ESTW",
    "fürth": "infra fürth",
    "nürnberg": "N-ERGIE Netz",
    "regensburg": "Regensburg Netz",
    "ingolstadt": "Stadtwerke Ingolstadt",
    "fürstenfeldbruck": "SWM Infrastruktur",
    "dachau": "Stadtwerke Dachau",
    "germering": "SWM Infrastruktur",
    "puchheim": "SWM Infrastruktur",
    "münchen": "SWM Infrastruktur",
    "starnberg": "SWM Infrastruktur",
    "gauting": "SWM Infrastruktur",
    "unterschleißheim": "SWM Infrastruktur",
    "oberschleißheim": "SWM Infrastruktur",
    "neubiberg": "SWM Infrastruktur",
    "ottobrunn": "SWM Infrastruktur",
    "pullach im isartal": "SWM Infrastruktur",
    "planegg": "SWM Infrastruktur",
    "krailling": "SWM Infrastruktur",
    "grünwald": "SWM Infrastruktur",
    "haar": "SWM Infrastruktur",
    "vaterstetten": "SWM Infrastruktur",
    " Markt schwaben": "SWM Infrastruktur",
    "strasslach-dingharting": "SWM Infrastruktur",
    "brunnthal": "SWM Infrastruktur",
    "haching": "SWM Infrastruktur",
    "taufkirchen": "SWM Infrastruktur",
}

# Bundesland -> Standard-VNB (Fallback), Schlüssel = Bundeslandname
BUNDESLAND_DEFAULT = {
    "schleswig-holstein": "Schleswig-Holstein Netz",
    "hamburg": "Hamburger Energienetze",
    "niedersachsen": "EWE NETZ",
    "bremen": "wesernetz Bremen",
    "nordrhein-westfalen": "Westnetz",
    "hessen": "EAM Netz",
    "rheinland-pfalz": "Pfalzwerke Netz",
    "baden-württemberg": "Netze BW",
    "bayern": "Bayernwerk Netz",
    "saarland": "VSE Verteilnetz",
    "berlin": "Stromnetz Berlin",
    "brandenburg": "E.DIS Netz",
    "mecklenburg-vorpommern": "WEMAG Netz",
    "sachsen": "SachsenNetze",
    "sachsen-anhalt": "Avacon Netz",
    "thüringen": "Thüringer Energienetze",
}

# Bekannte PLZ mit zwei Netzbetreibern (Beispiele; erweiterbar)
SECONDARY_VNB_OVERRIDES: dict[str, str] = {
    # "12057": "Stromnetz Berlin",  # Beispiel für überlappende Versorgungsgebiete
}

# Top-Städte nach Einwohnerzahl (Auswahl, ~300 größte Städte Deutschlands)
TOP_CITIES = [
    "Berlin", "Hamburg", "München", "Köln", "Frankfurt am Main", "Stuttgart", "Düsseldorf",
    "Leipzig", "Dortmund", "Essen", "Bremen", "Dresden", "Hannover", "Nürnberg", "Duisburg",
    "Bochum", "Wuppertal", "Bielefeld", "Bonn", "Münster", "Karlsruhe", "Mannheim", "Augsburg",
    "Wiesbaden", "Mönchengladbach", "Gelsenkirchen", "Aachen", "Krefeld", "Kiel", "Halle (Saale)",
    "Magdeburg", "Freiburg im Breisgau", "Lübeck", "Oberhausen", "Rostock", "Mainz", "Erfurt",
    "Kassel", "Saarbrücken", "Potsdam", "Oldenburg", "Leverkusen", "Osnabrück", "Solingen",
    "Heidelberg", "Darmstadt", "Regensburg", "Paderborn", "Offenbach am Main", "Ingolstadt",
    "Würzburg", "Heilbronn", "Ulm", "Wolfsburg", "Göttingen", "Bottrop", "Recklinghausen",
    "Herne", "Moers", "Siegen", "Koblenz", "Bergisch Gladbach", "Cottbus", "Chemnitz",
    "Braunschweig", "Gera", "Hagen", "Kaiserslautern", "Schwerin", "Neumünster", "Flensburg",
    "Ludwigshafen am Rhein", "Wismar", "Gießen", "Marburg", "Trier", "Jena", "Iserlohn",
    "Gütersloh", "Zwickau", "Düren", "Ratingen", "Velbert", "Minden", "Lünen", "Willich",
    "Hilden", "Gladbeck", "Konstanz", "Tübingen", "Villingen-Schwenningen", "Rastatt",
    "Offenburg", "Friedrichshafen", "Sindelfingen", "Ludwigsburg", "Esslingen am Neckar",
    "Reutlingen", "Baden-Baden", "Aalen", "Waiblingen", "Landshut", "Bayreuth", "Coburg",
    "Ansbach", "Rosenheim", "Weiden in der Oberpfalz", "Amberg", "Schweinfurt", "Passau",
    "Bamberg", "Aschaffenburg", "Fulda", "Lörrach", "Rüsselsheim am Main", "Hanau",
    "Kempten (Allgäu)", "Neu-Ulm", "Dachau", "Fürstenfeldbruck", "Germering", "Puchheim",
    "Hagen", "Hamm", "Mülheim an der Ruhr", "Neuss", "Viersen", "Grevenbroich", "Kaarst",
    "Erkrath", "Mettmann", "Würselen", "Stolberg (Rhld.)", "Datteln", "Haltern am See",
    "Herten", "Marl", "Castrop-Rauxel", "Dorsten", "Bocholt", "Ahaus", "Steinfurt", "Coesfeld",
    "Soest", "Lüdenscheid", "Remscheid", "Witten", "Brilon", "Arnsberg", "Herford", "Bünde",
    "Detmold", "Paderborn", "Bünde", "Lemgo", "Minden", "Bad Oeynhausen", "Herford",
    "Erlangen", "Fürth", "Schwabach", "Forchheim", "Bamberg", "Coburg", "Hof", "Bayreuth",
    "Weiden in der Oberpfalz", "Amberg", "Neumarkt in der Oberpfalz", "Regensburg",
    "Landshut", "Passau", "Straubing", "Deggendorf", "Rosenheim", "Traunstein", "Mühldorf am Inn",
    "Altötting", "Ingolstadt", "Neu-Ulm", "Ulm", "Aalen", "Schwäbisch Hall", "Heilbronn",
    "Karlsruhe", "Pforzheim", "Rastatt", "Baden-Baden", "Offenburg", "Freiburg im Breisgau",
    "Lörrach", "Konstanz", "Villingen-Schwenningen", "Rottweil", "Tuttlingen", "Tübingen",
    "Reutlingen", "Esslingen am Neckar", "Ludwigsburg", "Sindelfingen", "Böblingen",
    "Waiblingen", "Fellbach", "Leonberg", "Sindelfingen", "Stuttgart", "Heilbronn",
    "Kaiserslautern", "Trier", "Saarbrücken", "Neunkirchen", "Homburg", "Völklingen",
    "Merzig", "Saarlouis", "Zweibrücken", "Pirmasens", "Speyer", "Worms", "Mainz",
    "Ludwigshafen am Rhein", "Frankenthal (Pfalz)", "Neustadt an der Weinstraße",
    "Bad Kreuznach", "Wiesbaden", "Frankfurt am Main", "Offenbach am Main", "Hanau",
    "Rüsselsheim am Main", "Darmstadt", "Viernheim", "Lampertheim", "Bensheim", "Heppenheim",
    "Michelstadt", "Erbach", "Obernburg am Main", "Miltenberg", "Karlstadt", "Gemünden am Main",
    "Lohr am Main", "Aschaffenburg", "Obernburg am Main", "Kassel", "Fulda", "Bad Hersfeld",
    "Marburg", "Gießen", "Wetzlar", "Limburg an der Lahn", "Dillenburg", "Herborn",
    "Gelnhausen", "Schlüchtern", "Fulda", "Hünfeld", "Bebra", "Eschwege", "Witzenhausen",
    "Thüringen: Erfurt", "Jena", "Gera", "Weimar", "Gotha", "Nordhausen", "Mühlhausen",
    "Sömmerda", "Arnstadt", "Ilmenau", "Suhl", "Sonneberg", "Meiningen", "Schmalkalden",
    "Sachsen: Dresden", "Chemnitz", "Zwickau", "Plauen", "Görlitz", "Bautzen", "Cottbus",
    "Sachsen-Anhalt: Magdeburg", "Halle (Saale)", "Dessau-Roßlau", "Stendal", "Halberstadt",
    "Weißenfels", "Naumburg (Saale)", "Merseburg", "Zeitz", "Wittenberg", "Quedlinburg",
    "Brandenburg: Potsdam", "Cottbus", "Brandenburg an der Havel", "Frankfurt (Oder)",
    "Oranienburg", "Neuruppin", "Prenzlau", "Eberswalde", "Bernau bei Berlin",
    "Königs Wusterhausen", "Falkensee", "Hennigsdorf", "Oranienburg",
    "Mecklenburg-Vorpommern: Rostock", "Schwerin", "Stralsund", "Greifswald", "Wismar",
    "Güstrow", "Neubrandenburg", "Waren (Müritz)", "Anklam", "Pasewalk", "Ueckermünde",
    "Niedersachsen: Hannover", "Braunschweig", "Osnabrück", "Oldenburg", "Göttingen",
    "Wolfsburg", "Salzgitter", "Hildesheim", "Celle", "Lüneburg", "Cuxhaven", "Stade",
    "Wilhelmshaven", "Emden", "Delmenhorst", "Hameln", "Wunstorf", "Nienburg/Weser",
    "Verden (Aller)", "Aurich", "Leer (Ostfriesland)", "Nordhorn", "Meppen", "Papenburg",
    "Bremerhaven", "Bremen", "Bremen-Nord", "Osterholz-Scharmbeck", "Rotenburg (Wümme)",
    "Nordrhein-Westfalen: Köln", "Düsseldorf", "Dortmund", "Essen", "Duisburg", "Bochum",
    "Wuppertal", "Bielefeld", "Bonn", "Münster", "Mönchengladbach", "Gelsenkirchen",
    "Aachen", "Krefeld", "Oberhausen", "Hagen", "Hamm", "Mülheim an der Ruhr",
    "Leverkusen", "Solingen", "Herne", "Neuss", "Paderborn", "Darmstadt", "Recklinghausen",
    "Bottrop", "Moers", "Siegen", "Gütersloh", "Witten", "Iserlohn", "Düren", "Ratingen",
    "Velbert", "Lünen", "Marl", "Gladbeck", "Herten", "Castrop-Rauxel", "Datteln",
    "Haltern am See", "Bocholt", "Ahaus", "Steinfurt", "Coesfeld", "Dorsten", "Greven",
    "Steinfurt", "Borken", "Wesel", "Moers", "Kamp-Lintfort", "Kempen", "Viersen",
    "Willich", "Kaarst", "Grevenbroich", "Erkrath", "Hilden", "Mettmann", "Langenfeld (Rhld.)",
    "Monheim am Rhein", "Haan", "Wermelskirchen", "Bergisch Gladbach", "Königswinter",
    "Troisdorf", "Hennef (Sieg)", "Sankt Augustin", "Siegburg", "Bad Honnef", "Meckenheim",
    "Rheinbach", "Euskirchen", "Zülpich", "Mechernich", "Düren", "Jülich", "Heinsberg",
    "Wegberg", "Erkelenz", "Hückelhoven", "Geilenkirchen", "Würselen", "Stolberg (Rhld.)",
    "Eschweiler", "Herzogenrath", "Walsrode", "Soltau", "Buchholz in der Nordheide",
    "Buxtehude", "Wedel", "Pinneberg", "Elmshorn", "Itzehoe", "Heide", "Rendsburg",
    "Eckernförde", "Schleswig", "Husum", "Nordfriesland", "Flensburg", "Neumünster",
    "Kiel", "Plön", "Bad Segeberg", "Ratzeburg", "Mölln", "Lübeck", "Bad Oldesloe",
    "Bad Schwartau", "Eutin", "Oldenburg in Holstein", "Heiligenhafen", "Fehmarn",
]

# ---------------------------------------------------------------------------
# Hilfsfunktionen
# ---------------------------------------------------------------------------

UMLAUT = {"ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue", "ß": "ss"}


def slugify(s: str) -> str:
    s = "".join(UMLAUT.get(c, c) for c in s)
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")


def norm(s: str) -> str:
    s = "".join(UMLAUT.get(c, c) for c in s)
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _clean_city_name(c: str) -> str:
    """Entfernt versehentliche 'Bundesland: '-Präfixe (z. B. 'Sachsen: Dresden') und trimmt."""
    return re.sub(r"^[A-Za-zÄÖÜäöüß.\- ]+:\s*", "", c).strip()


def _dedupe_top_cities(raw: list[str]) -> list[str]:
    """Dedupliziert TOP_CITIES über norm() — das ERSTE Vorkommen gewinnt (Reihenfolge = Rang)."""
    seen: set[str] = set()
    out: list[str] = []
    for c in raw:
        c = _clean_city_name(c)
        if not c:
            continue
        key = norm(c)
        if key in seen:
            continue
        seen.add(key)
        out.append(c)
    return out


# TOP_CITIES bereinigen: Duplikate und 'Bundesland: '-Präfixe entfernen (vor der ersten Verwendung)
TOP_CITIES = _dedupe_top_cities(TOP_CITIES)


def cache_path(name: str) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    return CACHE / name


def fetch_text(url: str, cache_name: str) -> str:
    """GET mit lokalem Datei-Cache: erneuter Lauf belastet die APIs nicht."""
    cp = cache_path(cache_name)
    if cp.exists():
        return cp.read_text(encoding="utf-8")
    r = requests.get(url, timeout=REQUEST_TIMEOUT, headers={"User-Agent": "netzentgelte-rechner-data-pipeline/1.0"})
    r.raise_for_status()
    cp.write_text(r.text, encoding="utf-8")
    time.sleep(REQUEST_SLEEP)
    return r.text


def fetch_json(url: str, cache_name: str):
    cp = cache_path(cache_name)
    if cp.exists():
        return json.loads(cp.read_text(encoding="utf-8"))
    r = requests.get(url, timeout=REQUEST_TIMEOUT, headers={"User-Agent": "netzentgelte-rechner-data-pipeline/1.0"})
    r.raise_for_status()
    data = r.json()
    cp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    time.sleep(REQUEST_SLEEP)
    return data


def parse_csv(text: str) -> list[dict]:
    return list(csv.DictReader(io.StringIO(text)))


def parse_range(rng: str) -> tuple[str, str] | None:
    """'16:30-20:15' -> ('16:30', '20:15')"""
    if not rng or "-" not in rng:
        return None
    von, bis = rng.split("-", 1)
    return von.strip(), bis.strip()


def fnum(v: str | None) -> float | None:
    if v is None:
        return None
    v = v.strip().replace(",", ".")
    if not v:
        return None
    try:
        return float(v)
    except ValueError:
        return None


# ---------------------------------------------------------------------------
# Schritt 1: OpenPLZ — alle PLZ + Orte
# ---------------------------------------------------------------------------

def build_plz_map(sample: bool) -> list[dict]:
    plz_agg: dict[str, dict] = {}
    for state in STATE_KEYS:
        page = 1
        while True:
            url = OPENPLZ.format(state=state, page=page)
            data = fetch_json(url, f"openplz_{state}_{page}.json")
            if not data:
                break
            for item in data:
                plz = item.get("postalCode", "").strip()
                if not plz:
                    continue
                name = (item.get("name") or "").strip()
                district = ((item.get("district") or {}).get("name") or "").strip()
                fstate = ((item.get("federalState") or {}).get("name") or "").strip()
                e = plz_agg.setdefault(
                    plz,
                    {"plz": plz, "city_counter": Counter(), "district": district, "federalState": fstate},
                )
                if name:
                    e["city_counter"][name] += 1
                if district and not e["district"]:
                    e["district"] = district
                if fstate and not e["federalState"]:
                    e["federalState"] = fstate
            if len(data) < 50:
                break
            page += 1

    entries = []
    for plz, e in sorted(plz_agg.items()):
        # Häufigster Ortsname = Hauptort des PLZ-Gebiets
        city = sorted(e["city_counter"].items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        cities = sorted(e["city_counter"].keys())
        entries.append(
            {
                "plz": plz,
                "city": city,
                "cities": cities,
                "slug": f"{plz}-{slugify(city)}",
                "district": e["district"],
                "federalState": e["federalState"],
            }
        )
    if sample:
        entries = entries[:50]
    print(f"[openplz] {len(entries)} PLZ aggregiert" + (" (SAMPLE)" if sample else ""))
    return entries


# ---------------------------------------------------------------------------
# Schritt 2: Par14a-Database — VNB + Tarife
# ---------------------------------------------------------------------------

def fetch_year_csv(year: int) -> tuple[list[dict], list[dict]] | None:
    """
    Holt preisblatt.csv + m3_zeitfenster.csv für ein Jahr aus der Par14a-Database.
    Liefert None, wenn das Jahr (noch) nicht existiert (404) oder das Netz nicht
    erreichbar ist — der Aufrufer fällt dann auf das Vorjahr zurück. Nichts wird
    erfunden: Es werden ausschließlich wirklich geladene Zeilen verwendet.
    """
    try:
        pb_rows = parse_csv(fetch_text(PAR14A_RAW.format(path=f"{year}/preisblatt.csv"), f"par14a_preisblatt_{year}.csv"))
    except requests.exceptions.RequestException:
        return None
    try:
        zf_rows = parse_csv(fetch_text(PAR14A_RAW.format(path=f"{year}/m3_zeitfenster.csv"), f"par14a_m3_{year}.csv"))
    except requests.exceptions.RequestException:
        zf_rows = []
    return pb_rows, zf_rows


def build_tariffs() -> tuple[list[dict], dict[str, dict]]:
    vnb_rows = parse_csv(fetch_text(PAR14A_RAW.format(path="vnb.csv"), "par14a_vnb.csv"))

    # 2027 zuerst versuchen (zukünftige Periode), pro VNB bevorzugen; je VNB ohne
    # 2027-Zeile gilt die 2026-Zeile (Fallback). Offline/404: nur gecachte 2026-Daten.
    years: list[int] = [2027, 2026]
    fetched: dict[int, tuple[list[dict], list[dict]] | None] = {}
    for y in years:
        data = fetch_year_csv(y)
        if data is not None:
            fetched[y] = data
            print(f"[par14a] Jahr {y}: {len(data[0])} Preisblatt-Zeilen, {len(data[1])} Zeitfenster-Zeilen")
        else:
            print(f"[par14a] Jahr {y}: nicht verfügbar (404/offline) — Fallback auf Vorjahr")
    if not fetched:
        raise RuntimeError("Weder 2027 noch 2026 Preisblatt-Daten verfügbar (offline ohne Cache?)")

    # Globalen Datenstand auf das neueste tatsächlich geladene Jahr setzen
    # (offline/404 bleibt es bei 2026/2027 aus dem Cache).
    global DATA_STAND
    max_year = max(fetched)
    DATA_STAND = f"{max_year}/{max_year + 1}"

    # Pro VNB: neueste verfügbare Zeile gewinnt (2027 überschreibt 2026)
    pb_by_vnb: dict[str, tuple[dict, int]] = {}
    zf_by_vnb: dict[str, tuple[list[dict], int]] = defaultdict(lambda: ([], 2026))
    for y in sorted(fetched):  # 2026 zuerst, dann 2027 überschreibt
        pb_rows, zf_rows = fetched[y]
        for r in pb_rows:
            if r.get("jahr") == str(y):
                pb_by_vnb[r["vnb_id"]] = (r, y)
        zf_acc: dict[str, list[dict]] = defaultdict(list)
        for r in zf_rows:
            if r.get("jahr") != str(y):
                continue
            q = int(r["quartal"])
            for stufe in ("ht", "nt"):
                pr = parse_range(r.get(stufe, ""))
                if pr:
                    zf_acc[r["vnb_id"]].append(
                        {"quartal": q, "stufe": stufe.upper(), "von": pr[0], "bis": pr[1]}
                    )
        for vid, lst in zf_acc.items():
            zf_by_vnb[vid] = (lst, y)

    tariffs = []
    vnb_index: dict[str, dict] = {}
    for v in vnb_rows:
        vid = v["vnb_id"].strip()
        pb_entry = pb_by_vnb.get(vid)
        pb, pb_year = pb_entry if pb_entry else (None, 2026)
        name = v["name"].strip()
        bdew = (v.get("bdew_code") or "").strip() or None
        slug = f"{slugify(name)}-{vid}"

        m1_netto = fnum(pb["m1_reduzierung_eur_a"]) if pb else None
        ap_netto = fnum(pb["std_arbeitspreis_ct_kwh"]) if pb else None
        gp_netto = fnum(pb["std_grundpreis_eur_a"]) if pb else None
        nt = fnum(pb["m3_nt_ct_kwh"]) if pb else None
        st = fnum(pb["m3_st_ct_kwh"]) if pb else None
        ht = fnum(pb["m3_ht_ct_kwh"]) if pb else None

        is_estimated = m1_netto is None or ap_netto is None
        modul1 = round(m1_netto * VAT, 2) if m1_netto is not None else ESTIMATED_MODUL1
        ap = round(ap_netto * VAT, 2) if ap_netto is not None else ESTIMATED_AP
        gp = round(gp_netto * VAT, 2) if gp_netto is not None else None

        m3 = None
        if nt is not None and st is not None and ht is not None:
            zf_entry = zf_by_vnb.get(vid)
            zeitfenster = sorted(zf_entry[0], key=lambda z: (z["quartal"], z["von"])) if zf_entry else []
            m3 = {
                "nt_ct": round(nt * VAT, 2),
                "st_ct": round(st * VAT, 2),
                "ht_ct": round(ht * VAT, 2),
                "zeitfenster": zeitfenster,
                "is_fallback": False,
            }

        rec = {
            "bdew_code": bdew,
            "vnb_id": vid,
            "name": name,
            "slug": slug,
            "homepage": (v.get("website") or "").strip() or None,
            "preisblatt_url": (pb["preisblatt_url"].strip() if pb and pb.get("preisblatt_url") else None),
            # Datenstand je VNB = Jahr des verwendeten Preisblatts (2027 bevorzugt, 2026 Fallback)
            "data_stand": f"{pb_year}/{pb_year + 1}" if pb else DATA_STAND,
            "is_estimated": is_estimated,
            "modul1_eur_brutto": modul1,
            "arbeitspreis_ct_brutto": ap,
            "grundpreis_eur_brutto": gp,
            "m3": m3,
        }
        tariffs.append(rec)
        vnb_index[vid] = rec

    print(f"[par14a] {len(tariffs)} VNB mit Tarifen" )
    return tariffs, vnb_index


# ---------------------------------------------------------------------------
# Schritt 3: PLZ -> VNB Mapping
# ---------------------------------------------------------------------------

def vnb_key(rec: dict) -> str:
    return rec["bdew_code"] or f"vnbdigital:{rec['vnb_id']}"


def map_plz_to_vnb(plz_entries: list[dict], vnb_index: dict[str, dict]) -> list[dict]:
    # Override-Keys normalisieren (Umlaute -> ae/oe/ue), damit norm(city) matcht
    global CITY_VNB_OVERRIDES
    CITY_VNB_NORMED = {norm(k): v for k, v in CITY_VNB_OVERRIDES.items()}
    # vnb.csv enthält ort/plz — Roh-CSV erneut lesen und Orts-Index aufbauen:
    vnb_rows = parse_csv(fetch_text(PAR14A_RAW.format(path="vnb.csv"), "par14a_vnb.csv"))
    ort_to_vid: dict[str, str] = {}
    for v in vnb_rows:
        o = norm(v.get("ort", ""))
        if o:
            ort_to_vid.setdefault(o, v["vnb_id"].strip())

    def find_by_name(substr: str) -> str | None:
        s = norm(substr)
        for v in vnb_rows:
            if s in norm(v["name"]):
                return v["vnb_id"].strip()
        return None

    state_default_vid: dict[str, str] = {}
    for state_name, substr in BUNDESLAND_DEFAULT.items():
        vid = find_by_name(substr)
        if vid:
            state_default_vid[norm(state_name)] = vid

    # Optional: vnbdigital-API (nur mit Key; fällt sonst sauber zurück)
    vnbdigital_map: dict[str, str] = {}
    api_key = os.environ.get("VNBDIGITAL_API_KEY")
    if api_key:
        try:
            from vnbdigital_client import Client  # type: ignore

            client = Client(api_key=api_key)
            for e in plz_entries:
                try:
                    res = client.netzbetreiber_by_plz(e["plz"])
                    if res:
                        vnbdigital_map[e["plz"]] = str(res[0].get("vnb_id") or res[0].get("id"))
                    time.sleep(0.2)
                except Exception:
                    pass
            print(f"[vnbdigital] {len(vnbdigital_map)} PLZ via API gemappt")
        except ImportError:
            print("[vnbdigital] Paket nicht installiert — Fallback-Mapping wird genutzt")

    out = []
    for e in plz_entries:
        plz = e["plz"]
        primary = None
        source = "none"
        # 1) vnbdigital-API
        if plz in vnbdigital_map and vnbdigital_map[plz] in vnb_index:
            primary = vnbdigital_map[plz]
            source = "curated"
        # 2) kuratierte Stadt-Map (alle Ortsnamensvarianten des PLZ)
        if primary is None:
            for city in e["cities"]:
                key = norm(city)
                if key in CITY_VNB_NORMED:
                    vid = find_by_name(CITY_VNB_NORMED[key])
                    if vid:
                        primary = vid
                        source = "curated"
                        break
        # 3) exakter Orts-Match gegen VNB-Sitz
        if primary is None:
            for city in e["cities"]:
                vid = ort_to_vid.get(norm(city))
                if vid:
                    primary = vid
                    source = "ort_match"
                    break
        # 4) Bundesland-Standard
        if primary is None:
            vid = state_default_vid.get(norm(e["federalState"]))
            if vid:
                primary = vid
                source = "bundesland_default"

        secondary = SECONDARY_VNB_OVERRIDES.get(plz)
        if secondary:
            vid = find_by_name(secondary)
            secondary = vid if vid else None

        rec = dict(e)
        rec["primary_vnb_bdew"] = vnb_key(vnb_index[primary]) if primary else None
        rec["secondary_vnb_bdew"] = vnb_key(vnb_index[secondary]) if secondary and secondary in vnb_index else None
        rec["vnb_source"] = source
        out.append(rec)

    mapped = sum(1 for r in out if r["primary_vnb_bdew"])
    print(f"[mapping] {mapped}/{len(out)} PLZ einem VNB zugeordnet")
    return out


# ---------------------------------------------------------------------------
# Hauptprogramm
# ---------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description="Datenpipeline für netzentgelte-rechner.de")
    ap.add_argument("--sample", action="store_true", help="Nur erste 50 PLZ (Testlauf)")
    args = ap.parse_args()

    SRC_DATA.mkdir(parents=True, exist_ok=True)
    PUBLIC_DATA.mkdir(parents=True, exist_ok=True)

    plz_entries = build_plz_map(sample=args.sample)
    tariffs, vnb_index = build_tariffs()
    plz_entries = map_plz_to_vnb(plz_entries, vnb_index)

    # Top-PLZ nach Stadt-Rang (für SEO-Seiten; Astro schneidet via MAX_PLZ_PAGES zu).
    # WICHTIG: Round-Robin nach Stadtrang — erst die 1. (niedrigste) PLZ jeder Top-Stadt,
    # dann die 2. usw. So decken MAX_PLZ_PAGES=500 über 200+ Städte ab statt nur 7.
    top_set = {norm(c) for c in TOP_CITIES}
    rank: dict[str, int] = {}
    for i, c in enumerate(TOP_CITIES):
        rank.setdefault(norm(c), i)  # erstes Vorkommen gewinnt, nie überschreiben
    slugs_by_city: dict[str, list[str]] = defaultdict(list)
    for e in plz_entries:
        nc = norm(e["city"])
        if nc in top_set:
            slugs_by_city[nc].append(e["slug"])
    for nc in slugs_by_city:
        slugs_by_city[nc].sort()
    cities_by_rank = sorted(slugs_by_city, key=lambda nc: rank.get(nc, 10**9))
    top_slugs: list[str] = []
    max_len = max((len(v) for v in slugs_by_city.values()), default=0)
    for round_i in range(max_len):
        for nc in cities_by_rank:
            if round_i < len(slugs_by_city[nc]):
                top_slugs.append(slugs_by_city[nc][round_i])
    if args.sample:
        top_slugs = [e["slug"] for e in plz_entries][:50]

    # Bundesdurchschnitt (gewichtet, geschätzt vs. echt getrennt)
    real = [t for t in tariffs if not t["is_estimated"]]
    avg_m1 = round(sum(t["modul1_eur_brutto"] for t in real) / max(1, len(real)), 2)
    avg_ap = round(sum(t["arbeitspreis_ct_brutto"] for t in real) / max(1, len(real)), 2)
    stats = {
        "data_stand": DATA_STAND,
        "plz_count": len(plz_entries),
        "vnb_count": len(tariffs),
        "vnb_estimated_count": sum(1 for t in tariffs if t["is_estimated"]),
        "bundesdurchschnitt_modul1_eur_brutto": avg_m1,
        "bundesdurchschnitt_arbeitspreis_ct_brutto": avg_ap,
        "estimated_modul1_eur_brutto": ESTIMATED_MODUL1,
        "estimated_arbeitspreis_ct_brutto": ESTIMATED_AP,
    }

    outputs = {
        "plz-map.json": plz_entries,
        "vnb-tariffs.json": tariffs,
        "top-plz-slugs.json": top_slugs,
        "stats.json": stats,
    }
    for name, data in outputs.items():
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        (SRC_DATA / name).write_text(text, encoding="utf-8")
        (PUBLIC_DATA / name).write_text(text, encoding="utf-8")
        print(f"[write] {name} ({len(text)/1024:.0f} KB)")

    # PLZ-Shards nach erster Ziffer (plz-0.json … plz-9.json): Der Client lädt beim
    # Eintippen einer Ziffer nur den passenden Shard (~1/10 der Daten) statt der
    # vollen 1,9 MB plz-map.json. Mirror wie alle generierten Daten in src/ + public/.
    shards: dict[str, list[dict]] = defaultdict(list)
    for e in plz_entries:
        if e.get("plz"):
            shards[e["plz"][0]].append(e)
    for digit in sorted(shards):
        text = json.dumps(shards[digit], ensure_ascii=False, separators=(",", ":"))
        (SRC_DATA / f"plz-{digit}.json").write_text(text, encoding="utf-8")
        (PUBLIC_DATA / f"plz-{digit}.json").write_text(text, encoding="utf-8")
        print(f"[write] plz-{digit}.json ({len(text)/1024:.0f} KB, {len(shards[digit])} PLZ)")

    print("Fertig. data_stand =", DATA_STAND)
    return 0


if __name__ == "__main__":
    sys.exit(main())
