#!/usr/bin/env python3
"""Build the telecaller GST-inclusive rate-list PDF from public/rates.json."""

import json
import math
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RATES_PATH = ROOT / "public" / "rates.json"
HTML_PATH = ROOT / "Ellipse_Solar_Telecaller_Rate_List.html"
PDF_PATH = ROOT / "Ellipse_Solar_Telecaller_Rate_List.pdf"

with RATES_PATH.open() as f:
    RATES = json.load(f)


def nearest_panel_count(target_kw, watt):
    target = target_kw * 1000
    candidates = [math.floor(target / watt), round(target / watt), math.ceil(target / watt)]
    best = candidates[0]
    best_diff = float("inf")
    for count in candidates:
        diff = abs(target - count * watt)
        if diff < best_diff:
            best_diff = diff
            best = count
    return 1 if best < 1 else int(best)


def inverter_price(config, capacity_kw, phase_type):
    if config.get("pricePerKW"):
        return capacity_kw * config["pricePerKW"]
    tiers = config.get("pricingTiers") or {}
    phase = "3Ph" if phase_type in ("3phase", "3ph") else "1Ph"
    if capacity_kw <= 4:
        phase = "1Ph"
    matching = []
    for key, tier in tiers.items():
        if tier.get("phase") != phase:
            continue
        kw_match = None
        for i, ch in enumerate(str(key)):
            if ch != "." and not ch.isdigit():
                kw_match = str(key)[:i]
                break
        if kw_match is None:
            kw_match = str(key)
        try:
            matching.append((float(kw_match), tier["price"]))
        except ValueError:
            continue
    matching.sort()
    exact = next((p for kw, p in matching if kw == capacity_kw), None)
    if exact is not None:
        return exact
    higher = next((p for kw, p in matching if kw >= capacity_kw), None)
    if higher is not None:
        return higher
    if matching:
        return matching[-1][1]
    all_tiers = []
    for key, tier in tiers.items():
        digits = ""
        for ch in str(key):
            if ch.isdigit() or (ch == "." and "." not in digits):
                digits += ch
            else:
                break
        if digits:
            all_tiers.append((float(digits), tier["price"]))
    all_tiers.sort()
    higher = next((p for kw, p in all_tiers if kw >= capacity_kw), None)
    if higher is not None:
        return higher
    if all_tiers:
        return all_tiers[-1][1]
    return capacity_kw * 44450


def brand_profit(brand_config, system_size):
    table = brand_config.get("profitByCapacity") or {}
    key = str(round(system_size))
    if key in table and table[key] is not None:
        return float(table[key]) or 0
    return 0


def quote(brand_key, tech_key, category, system_size, dcr_kw=None, ndcr_kw=None):
    brand = RATES["solarPanels"][brand_key]
    tech = brand[tech_key]
    watt = tech["defaultCapacity"]
    ppw = lambda key: tech[key]["pricePerWatt"]
    phase = "1ph" if system_size <= 5 else "3ph"
    inverter_kw = system_size

    if category == "mixed":
        segments = [("dcr", dcr_kw), ("nonDcr", ndcr_kw)]
        segments = [(k, v) for k, v in segments if v and v > 0]
    elif category == "nonDcr":
        segments = [("nonDcr", system_size)]
    else:
        segments = [("dcr", system_size)]

    panel_cost = 0
    panel_count = 0
    for key, kw in segments:
        panels = nearest_panel_count(kw, watt)
        panel_count += panels
        panel_cost += round(ppw(key) * panels * watt)

    inverter_cfg = RATES["inverters"]["ongrid"]["polycab"]
    inverter_cost = inverter_price(inverter_cfg, inverter_kw, phase)

    comps = RATES["components"]
    total_comp = 0

    cap_key = str(round(system_size))
    structure = comps["structure"]["pricingByCapacity"].get(cap_key) or comps["structure"]["pricingByCapacity"]["10"]
    total_comp += structure

    db_key = "1ph_1_6" if phase == "1ph" else ("3ph_5_10" if system_size <= 10 else "3ph_10_20")
    total_comp += comps["acdb-dcdb-combo"]["pricing"][db_key]

    floors = 1
    ew = comps["earthingWire"]
    ew_len = ew["baseLength"] + (floors - 1) * ew["perFloorExtra"]
    total_comp += ew["pricing"][phase]["ratePerMeter"] * ew_len

    dc = comps["dcWire"]
    dc_len = dc["baseLength"] + (floors - 1) * dc["perFloorExtra"]
    total_comp += dc["ratePerMeter"] * dc_len

    total_comp += comps["blackPipe"]["ratePerMeter"] * ew_len

    ac = comps["acWire"]
    total_comp += ac["pricing"][phase]["ratePerMeter"] * ac["length"]

    total_comp += comps["solarMeter"]["pricing"][phase]
    total_comp += comps["earthing1mtr"]["rate"] * comps["earthing1mtr"]["quantity"]
    total_comp += comps["lightningArrester"]["rate"] * comps["lightningArrester"]["quantity"]
    total_comp += comps["chemicalBags"]["rate"] * comps["chemicalBags"]["quantity"]
    total_comp += comps["pvcDucting"]["rate"] * comps["pvcDucting"]["quantity"]
    total_comp += comps["mc4Connector"]["rate"] * (panel_count + 4)
    total_comp += comps["drainClip"]["rate"] * panel_count * comps["drainClip"]["quantityPerPanel"]

    add = RATES["additionalCharges"]
    extra = (
        add["vendorLoginCharges"]
        + add["transportation"]
        + add["miscellaneous"]
        + add["discom"]
        + round(add["civilWorkMaterialPerKW"] * system_size)
    )
    profit = brand_profit(brand, system_size)
    before_gst = panel_cost + inverter_cost + total_comp + profit + extra
    final = before_gst * (1 + RATES["gstRate"])
    return int(round(final))


def inr(amount):
    s = f"{amount:,}"
    # Indian grouping for display
    s = f"{amount}"
    if len(s) <= 3:
        return "₹" + s
    last3 = s[-3:]
    rest = s[:-3]
    parts = []
    while rest:
        parts.append(rest[-2:])
        rest = rest[:-2]
    return "₹" + ",".join(reversed(parts)) + "," + last3


GROUPS = [
    ("Adani / Waaree", "adani", "Adani live rates (Waaree is grouped with Adani as requested)"),
    ("INA / Premier", "ina", "INA live rates (Premier is grouped with INA as requested)"),
]
TECHS = [
    ("TOPCon", "topcon"),
    ("MonoPERC", "monoperc"),
]
SIZES = list(range(3, 21))


def build_rows(brand_key, tech_key):
    rows = []
    for kw in SIZES:
        dcr = quote(brand_key, tech_key, "dcr", kw)
        ndcr = quote(brand_key, tech_key, "nonDcr", kw)
        if kw <= 3:
            mixed = dcr
        else:
            mixed = quote(brand_key, tech_key, "mixed", kw, dcr_kw=3, ndcr_kw=kw - 3)
        rows.append((kw, dcr, ndcr, mixed))
    return rows


def table_html(title, note, rows):
    body = []
    for kw, dcr, ndcr, mixed in rows:
        mixed_note = " *" if kw == 3 else ""
        body.append(
            f"<tr><td>{kw} kW</td><td>{inr(dcr)}</td><td>{inr(ndcr)}</td><td>{inr(mixed)}{mixed_note}</td></tr>"
        )
    return f"""
    <section>
      <h2>{title}</h2>
      <p class="note">{note}</p>
      <table>
        <thead>
          <tr>
            <th>Capacity</th>
            <th>Full DCR</th>
            <th>Full Non-DCR</th>
            <th>3 kW DCR + rest Non-DCR</th>
          </tr>
        </thead>
        <tbody>
          {''.join(body)}
        </tbody>
      </table>
    </section>
    """


sections = []
for group_name, brand_key, group_note in GROUPS:
    for tech_name, tech_key in TECHS:
        rows = build_rows(brand_key, tech_key)
        brand = RATES["solarPanels"][brand_key]
        watt = brand[tech_key]["defaultCapacity"]
        dcr_ppw = brand[tech_key]["dcr"]["pricePerWatt"]
        ndcr_ppw = brand[tech_key]["nonDcr"]["pricePerWatt"]
        title = f"{group_name} — {tech_name}"
        note = (
            f"{group_note}. Panel ₹/W: DCR {dcr_ppw:.2f}, Non-DCR {ndcr_ppw:.2f}. "
            f"Default module {watt}W."
        )
        sections.append(table_html(title, note, rows))

html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Ellipse Solar Telecaller Rate List</title>
<style>
  @page {{ size: A4 landscape; margin: 12mm; }}
  body {{ font-family: Helvetica, Arial, sans-serif; color: #1a1a1a; font-size: 11px; }}
  h1 {{ font-size: 20px; margin: 0 0 4px; color: #0b3d5c; }}
  h2 {{ font-size: 14px; margin: 18px 0 4px; color: #0b3d5c; page-break-after: avoid; }}
  .sub {{ color: #444; margin: 0 0 12px; }}
  .note {{ color: #555; margin: 0 0 8px; font-size: 10px; }}
  table {{ width: 100%; border-collapse: collapse; margin-bottom: 8px; page-break-inside: avoid; }}
  th, td {{ border: 1px solid #c5d0d6; padding: 5px 7px; text-align: right; }}
  th {{ background: #0b3d5c; color: #fff; text-align: center; }}
  td:first-child, th:first-child {{ text-align: left; font-weight: 600; }}
  tr:nth-child(even) td {{ background: #f4f8fa; }}
  ul {{ margin: 6px 0 0 18px; padding: 0; }}
  li {{ margin: 2px 0; }}
  .assumptions {{ background: #f4f8fa; border: 1px solid #c5d0d6; padding: 10px 12px; }}
</style>
</head>
<body>
  <h1>Ellipse Solar — Telecaller Rate List</h1>
  <p class="sub">On-grid selling prices, GST included. Built from live portal rates.json.</p>
  <div class="assumptions">
    <strong>How these prices were calculated</strong>
    <ul>
      <li>On-grid, no battery, Sales Category None, Discount None.</li>
      <li>Polycab inverter sized to the system, TATA structure, standard 1-floor rooftop.</li>
      <li>1 Phase for 3–5 kW, 3 Phase for 6–20 kW.</li>
      <li>Adani / Waaree uses <strong>Adani</strong> panel rates. INA / Premier uses <strong>INA</strong> panel rates.</li>
      <li>Final amount = material + brand profit + transport/misc/DISCOM/civil + 8.9% GST.</li>
      <li>* 3 kW mixed is the same as full DCR (there is no leftover Non-DCR).</li>
    </ul>
  </div>
  {''.join(sections)}
</body>
</html>
"""

if __name__ == "__main__":
    HTML_PATH.write_text(html)
    print("Wrote", HTML_PATH)

    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    if os.path.exists(chrome):
        subprocess.check_call([
            chrome,
            "--headless=new",
            "--disable-gpu",
            f"--print-to-pdf={PDF_PATH}",
            "--no-pdf-header-footer",
            HTML_PATH.as_uri(),
        ])
        print("Wrote", PDF_PATH)
    else:
        print("Chrome not found; HTML is ready at", HTML_PATH)
