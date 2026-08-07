# Marca Dossis

El ícono de la app, en versiones para usar fuera de ella: redes, presentaciones,
impresión, lo que sea.

| Archivo | Para qué |
|---|---|
| `dossis-icono.svg` | Vectorial. Escala sin pixelearse y se edita en Illustrator o Figma |
| `dossis-icono-1024.png` | Alta resolución con esquinas redondeadas |
| `dossis-icono-1024-cuadrado.png` | Sin redondear, para poner sobre otro fondo o con otra máscara |

Los PNG traen fondo transparente fuera de la figura.

## Colores

```
Tinta   #100E0D
Papel   #EFE9DE
Ocre    #D8501E
```

## Los que usa la app

Están en la raíz del proyecto y **no los muevas**: `index.html` los busca ahí.

- `icono.svg` — la pestaña del navegador
- `icono-180.png` — pantalla de inicio de iPhone
- `icono-192.png` y `icono-512.png` — Android y el manifest

Si cambias el diseño, actualiza los dos juegos: el de la raíz y el de esta carpeta.
