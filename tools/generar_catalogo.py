#!/usr/bin/env python3
"""Lee el Excel de costeo de Dossis y emite data/catalogo.js para la app web.

Uso:  python3 tools/generar_catalogo.py [ruta_del_excel]
Sin argumento toma el archivo mas reciente de costos/.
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

# El libro trae un drawing roto que revienta a openpyxl al abrirlo.
_xre.find_images = lambda *a, **k: ([], [])

RAIZ = Path(__file__).resolve().parent.parent
HOJA_BEBIDAS = "Costeo de Bebidas"
HOJA_PAN = "Costeo Pan Dulce"

# Layout de "Costeo de Bebidas" (indices 0-based de pandas)
COL_NOMBRE, COL_ML, COL_TIPO = 0, 1, 2
# Bajo el encabezado LECHE van 5 columnas: los ml y luego el costo de esos
# mismos ml con cada tipo de leche.
COL_ML_LECHE = 11
COL_LECHE = {"entera": 12, "deslactosada": 13, "almendras": 14, "avena": 15}
# Costo por ml de cada leche, en el bloque de ingredientes de arriba.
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

        # La formula de COSTO BRUTO revela cual leche se tomo como base.
        formula = ws.cell(row=i + 1, column=COL_COSTO_BRUTO + 1).value
        leche_base = None
        if isinstance(formula, str):
            usadas = {column_index_from_string(c) - 1 for c in re.findall(r"([A-Z]{1,2})\d+", formula)}
            for etiqueta, col in COL_LECHE.items():
                if col in usadas:
                    leche_base = etiqueta

        # El Excel deja huecos (los smoothies solo costean una leche), pero los ml
        # siempre estan, asi que completamos las cuatro con el costo por ml.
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

        # Costo de insumos SIN comision: la app la recalcula sobre el precio real
        # del ticket. Y SIN leche: el Excel mete una leche fija en COSTO BRUTO
        # (casi siempre avena), pero la app suma la del ticket, asi que aqui se
        # la quitamos para que no se cobre dos veces.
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

    # El libro arrastra versiones viejas de la misma bebida (p.ej. dos CHAI LATTE 16).
    # Nos quedamos con la de mas abajo, que es la ultima que costearon.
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
    """Lee la hoja de pan bloque por bloque.

    La hoja trae varias tablas con DOS layouts distintos: en unas COSTO BRUTO
    esta en la columna 2, en otras hay un 'Cantidad' de por medio y COSTO BRUTO
    cae en la 3. Por eso localizamos la columna por su encabezado en vez de
    adivinarla: si no, una cantidad se cuela como si fuera el costo.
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
        print(f"  ! '{nombre}' aparece con {viejo} y con {nuevo} (fila {fila}); me quedo con {viejo}")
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
        "// Generado por tools/generar_catalogo.py — no editar a mano.\n"
        "window.CATALOGO = " + json.dumps(catalogo, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8")

    print(f"{destino.relative_to(RAIZ)}: {len(catalogo['recetas'])} recetas, "
          f"{len(catalogo['pan'])} panes, {len(catalogo['insumos'])} insumos")


if __name__ == "__main__":
    main()
