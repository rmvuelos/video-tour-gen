---
title: "Modelo de datos de la escena canónica"
aliases: ["Modelo de datos de la escena canónica"]
tags: ["project", "ai-3d-vision", "task", "diseno", "not-started"]
type: task
project: "[[AI 3D Vision]]"
status: "Not started"
phase: "Diseño"
priority: "Medium"
effort: "Medium"
updated: 2026-12-15
depends_on: ["[[Arquitectura del sistema]]"]
blocks: ["[[Diseño del editor pre-flight]]", "[[API y pipeline de jobs asíncrono]]", "[[Análisis de plano a layout 2D|Análisis de plano → layout 2D]]", "[[Lienzo 2D para dibujar el plano]]", "[[Guardar y reabrir proyectos]]"]
---

# Modelo de datos de la escena canónica

> [!abstract] Resumen
> Esquema único de escena (plano calibrado, una planta con muros, aberturas y habitaciones, materiales de color, fotos con pose opcional, inicio del recorrido y procedencia con confianza en cada dato) y su mapeo a glTF/GLB.

## Criterios de aceptación

- [ ]  Esquema versionado con ejemplo
- [ ]  Lo usan tanto el modelo minimalista como el tour
- [ ]  Datos estimados vs. observados distinguibles

## Esquema v0.1 y convenciones

- Fuente única: `shared/scene/scene.schema.json` (JSON Schema 2020-12, `schemaVersion` `0.1.0`).
- Fixtures: `shared/scene/fixtures/valid/` (`small-flat.json`, `canvas-minimal.json`) e `invalid/` (`{base, patch, expectedPath}` por regla estructural).
- Test: `services/backend/tests/test_scene_schema.py`. Las reglas semánticas y de aprobación (D-30) no van en el esquema: las comprueba el backend.

### Convenciones

| Tema | Regla |
|---|---|
| Unidades | Metros. Sufijos en los escalares (`thicknessM`, `areaM2`, `yawDeg`, `widthPx`); los puntos `[x, y]` van en metros |
| Marco 2D | Dextrógiro: `x` a la derecha e `y` hacia arriba de la imagen del plano. El origen lo fija la calibración |
| px → m | `x = (px − originPx[0])·metersPerPx`, `y = (originPx[1] − py)·metersPerPx`, sobre el derivado del plano (4096 px como máximo) |
| Ángulos | `yawDeg` antihorario desde +x, en `[0, 360)` |
| Precisión | Milímetro, 0,1° y 2 decimales en las confianzas. Muro de 0,05 m como mínimo; habitación de 0,5 m² como mínimo |
| Límites | `\|v\| ≤ 1000`; 500 muros, 20 aberturas por muro, 100 habitaciones, 200 vértices, 10 fotos y 50 materiales como máximo |
| Ids | `^[a-z][a-z0-9_-]{0,63}$`, únicos y estables (`<prefijo>_<uuid4>`); las fotos se identifican por su `fileId` |
| Procedencia | `source` = `detected` · `user` · `estimated` · `default`. `confidence` es obligatoria con `detected` y `estimated`, y está prohibida con `user` y `default` |
| Calibración | `method` = `area` · `dimension` · `reference` · `assumed`. `reference` es obligatoria con `dimension` y `reference`; `areaM2` con `area`; `areaKind` (`useful` o `built`, D-29) es opcional y, si falta, el backend lo trata como `useful` |
| Versión | `schemaVersion` en semver; `0.y.z` en desarrollo, `1.0.0` en el primer deploy. Solo el backend migra |
| Rigidez | `additionalProperties: false` en todo el esquema |

### Mapeo a glTF

- Marco: Y-up y dextrógiro. `X = x`, `Y = altura`, `Z = −y`. El yaw es una rotación sobre +Y de `(yawDeg − 90)°`.
- Muros: `wall:<id>`, prismas extruidos; las aberturas parten el muro en tramos (laterales, antepecho y dintel), sin CSG.
- Aberturas: hueco en el muro y nodo vacío `opening:<id>` en su centro.
- Habitaciones: `room:<id>`, suelo triangulado con earcut.
- Materiales: PBR con `baseColorFactor` lineal, metallic 0 y roughness 0,9.
- Fotos con pose: nodo vacío `photo:<n>`; sin `fileId` ni imagen.
- Inicio del recorrido: cámara `camera:start`, `yfov` de 60°.
- `extras.vtg` lleva `id`, medidas y procedencia de cada entidad.
- Fuera de v1: texturas, `KHR_*`, Draco, luces, colisiones en malla (se calculan en 2D), varias plantas y muebles.

