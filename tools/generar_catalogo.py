#!/usr/bin/env python3
"""Reads the Dossis cost spreadsheet and writes data/catalogo.js for the web app.

Usage:  python3 tools/generar_catalogo.py [path_to_spreadsheet]
Without an argument it takes the most recent file in costos/.
"""
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path

import pandas as pd
import openpyxl
import openpyxl.reader.excel as _xre
from openpyxl.utils import column_index_from_string

# The workbook has a broken drawing that crashes openpyxl on open.
_xre.find_images = lambda *a, **k: ([], [])

RAIZ = Path(__file__).resolve().parent.parent
HOJA_BEBIDAS = "Costeo de Bebidas"
HOJA_PAN = "Costeo Pan Dulce"

# Layout of the "Costeo de Bebidas" sheet (0-based pandas indexes)
COL_NOMBRE, COL_ML, COL_TIPO = 0, 1, 2
# Under the LECHE header there are 5 columns: the ml, then the cost of those
# same ml with each type of milk.
COL_ML_LECHE = 11
COL_LECHE = {"entera": 12, "deslactosada": 13, "almendras": 14, "avena": 15}
# Cost per ml of each milk, in the ingredient block at the top.
COL_LECHE_UNITARIO = {"entera": 4, "deslactosada": 5, "almendras": 6, "avena": 7}
COL_COMISION, COL_COSTO_BRUTO, COL_PRECIO = 110, 111, 114
FILA_COSTO_UNITARIO = 4
FILA_PRIMERA_BEBIDA = 10

IVA = 0.16
COMISION = 0.025


def norm(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().upper()
    return re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ]", " ", s)).strip()


def parse_nombre(nombre):
    """'ICED LATTE 16 (472 ML) CON JARABE' -> ('LATTE', 16, True, 'CON JARABE')"""
    t = norm(nombre)
    frio = t.startswith("ICED ")
    if frio:
        t = t[5:]
    t = re.sub(r"\b\d{3}\s*ML\b", "", t).strip()
    m = re.search(r"\b(\d{1,2})\s*(?:OZ)?\b", t)
    oz = int(m.group(1)) if m else None
    if m:
        base, resto = t[: m.start()].strip(), t[m.end():].strip()
        resto = re.sub(r"^OZ\b", "", resto).strip()
    else:
        base, resto = t, ""
    return base, oz, frio, resto


def leer_bebidas(ruta):
    df = pd.read_excel(ruta, sheet_name=HOJA_BEBIDAS, header=None)
    ws = openpyxl.load_workbook(ruta, data_only=False)[HOJA_BEBIDAS]

    unitario_leche = {
        etiqueta: float(df.iloc[FILA_COSTO_UNITARIO, col])
        for etiqueta, col in COL_LECHE_UNITARIO.items()
    }

    recetas = []
    for i in range(FILA_PRIMERA_BEBIDA, len(df)):
        nombre = df.iloc[i, COL_NOMBRE]
        bruto = df.iloc[i, COL_COSTO_BRUTO]
        if pd.isna(nombre) or pd.isna(bruto):
            continue

        # The COSTO BRUTO formula reveals which milk was used as the base.
        formula = ws.cell(row=i + 1, column=COL_COSTO_BRUTO + 1).value
        leche_base = None
        if isinstance(formula, str):
            usadas = {column_index_from_string(c) - 1 for c in re.findall(r"([A-Z]{1,2})\d+", formula)}
            for etiqueta, col in COL_LECHE.items():
                if col in usadas:
                    leche_base = etiqueta

        # The spreadsheet has gaps (smoothies only cost one milk), but the ml are
        # always there, so all four are filled in from the cost per ml.
        ml_leche = df.iloc[i, COL_ML_LECHE]
        ml_leche = float(ml_leche) if pd.notna(ml_leche) else 0.0
        leches = {}
        if ml_leche > 0:
            for etiqueta, col in COL_LECHE.items():
                v = df.iloc[i, col]
                if pd.notna(v) and v != 0:
                    leches[etiqueta] = round(float(v), 4)
                else:
                    leches[etiqueta] = round(ml_leche * unitario_leche[etiqueta], 4)

        comision = df.iloc[i, COL_COMISION]
        comision = float(comision) if pd.notna(comision) else 0.0
        base, oz, frio, variante = parse_nombre(nombre)

        tipo = norm(df.iloc[i, COL_TIPO]) if pd.notna(df.iloc[i, COL_TIPO]) else ""
        frio = frio or tipo == "FRIO"
        ml = int(df.iloc[i, COL_ML]) if pd.notna(df.iloc[i, COL_ML]) else None
        if oz is None:
            oz = {354: 12, 472: 16, 592: 20}.get(ml)

        # Ingredient cost WITHOUT commission: the app recomputes it from the real
        # ticket price. And WITHOUT milk: the spreadsheet puts a fixed milk in
        # COSTO BRUTO (almost always oat), but the app adds the one on the ticket,
        # so it is removed here to avoid counting it twice.
        insumos = round(float(bruto) - comision, 4)
        costo_leche_excel = leches.get(leche_base, 0.0) if leche_base else 0.0

        recetas.append({
            "nombre": str(nombre).strip(),
            "base": base,
            "oz": oz,
            "frio": bool(frio),
            "variante": variante,
            "ml": ml,
            "insumos": round(insumos - costo_leche_excel, 4),
            "mlLeche": ml_leche,
            "leches": leches,
            "precioExcel": float(df.iloc[i, COL_PRECIO]) if pd.notna(df.iloc[i, COL_PRECIO]) else None,
        })

    # The workbook carries old versions of the same drink (e.g. two CHAI LATTE 16).
    # Keep the lowest one, which is the last one costed.
    unicas = {}
    for r in recetas:
        unicas[(r["base"], r["oz"], r["frio"], r["variante"])] = r
    return list(unicas.values())


def leer_insumos(ruta):
    df = pd.read_excel(ruta, sheet_name=HOJA_BEBIDAS, header=None)
    out = {}
    for c in range(1, 80):
        nombre, costo = df.iloc[0, c], df.iloc[FILA_COSTO_UNITARIO, c]
        if isinstance(nombre, str) and pd.notna(costo):
            out[str(nombre).strip()] = round(float(costo), 6)
    return out


def leer_pan(ruta):
    """Reads the pastry sheet block by block.

    The sheet has several tables with TWO different layouts: in some COSTO BRUTO
    is column 2, in others a 'Cantidad' sits in between and COSTO BRUTO lands in
    column 3. That's why the column is located by its header instead of guessed:
    otherwise a quantity slips in as if it were the cost.
    """
    df = pd.read_excel(ruta, sheet_name=HOJA_PAN, header=None)
    ignorar = {"ARTICULO", "ITEM", "MAMA", "PUDDING", "ALMAZA", "TOTAL", "CANTIDAD"}
    out, conflictos = {}, []
    col_costo = col_precio = None

    for i in range(len(df)):
        fila = list(df.iloc[i])
        encabezado = {norm(v): j for j, v in enumerate(fila) if isinstance(v, str)}
        if "COSTO BRUTO" in encabezado:
            col_costo = encabezado["COSTO BRUTO"]
            col_precio = encabezado.get("PRECIO VENTA")
            continue
        if col_costo is None:
            continue

        nombre = fila[1] if len(fila) > 1 else None
        if not isinstance(nombre, str) or norm(nombre) in ignorar or len(nombre.strip()) < 4:
            continue
        v = fila[col_costo] if col_costo < len(fila) else None
        if not isinstance(v, (int, float)) or pd.isna(v) or v <= 0:
            continue

        costo = round(float(v), 2)
        precio = None
        if col_precio is not None and col_precio < len(fila):
            p = fila[col_precio]
            if isinstance(p, (int, float)) and pd.notna(p) and p > 0:
                precio = round(float(p), 2)

        clave = nombre.strip()
        if clave in out and out[clave]["costo"] != costo:
            conflictos.append((clave, out[clave]["costo"], costo, i + 1))
            continue
        out.setdefault(clave, {"costo": costo, "precio": precio})

    for nombre, viejo, nuevo, fila in conflictos:
        print(f"  ! '{nombre}' appears as {viejo} and as {nuevo} (row {fila}); keeping {viejo}")
    return out


def main():
    ruta = Path(sys.argv[1]) if len(sys.argv) > 1 else max(
        (RAIZ / "costos").glob("*.xlsx"), key=lambda p: p.stat().st_mtime)

    catalogo = {
        "generado": date.today().isoformat(),
        "fuente": ruta.name,
        "iva": IVA,
        "comision": COMISION,
        "recetas": leer_bebidas(ruta),
        "insumos": leer_insumos(ruta),
        "pan": leer_pan(ruta),
    }

    destino = RAIZ / "data" / "catalogo.js"
    destino.write_text(
        "// Generated by tools/generar_catalogo.py. Do not edit by hand.\n"
        "window.CATALOGO = " + json.dumps(catalogo, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8")

    print(f"{destino.relative_to(RAIZ)}: {len(catalogo['recetas'])} recipes, "
          f"{len(catalogo['pan'])} pastries, {len(catalogo['insumos'])} ingredients")


if __name__ == "__main__":
    main()
