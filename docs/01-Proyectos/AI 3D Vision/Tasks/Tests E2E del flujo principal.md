---
title: "Tests E2E del flujo principal"
aliases: ["Tests E2E del flujo principal"]
tags: ["project", "ai-3d-vision", "task", "testing", "in-progress"]
type: task
project: "[[AI 3D Vision]]"
status: "In progress"
phase: "Testing"
priority: "Medium"
effort: "Medium"
updated: 2026-11-10
depends_on: ["[[Export HTML standalone - GLB|Export HTML standalone / GLB]]", "[[Estrategia y setup de tests]]"]
blocks: ["[[Demo del MVP y feedback]]"]
---

# Tests E2E del flujo principal

> [!abstract] Resumen
> E2E del camino feliz: subir entradas → pre-flight → aprobar → ver modelo → exportar.

## Criterios de aceptación

- [ ]  Flujo completo automatizado y estable en CI _Parcial: la parte 1 (registro → proyecto → subida → ready) está en CI (#48, #60, #64); falta el resto del producto (pre-flight, aprobar, ver, exportar)._
- [ ]  Casos de error principales cubiertos (archivo inválido, job fallido) _Parcial: archivo inválido con reemplazo cubierto en e2e (#63); el job fallido solo en pruebas unitarias y de integración._
