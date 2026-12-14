---
title: "Repo + CI"
aliases: ["Repo y CI"]
tags: ["project", "ai-3d-vision", "task", "implementacion", "in-progress"]
type: task
project: "[[AI 3D Vision]]"
status: "In progress"
phase: "Implementación"
priority: "High"
effort: "Small"
updated: 2026-11-10
depends_on: ["[[ADRs de stack]]", "[[Convenciones git y PRs]]"]
blocks: ["[[Ingesta y validación de archivos]]", "[[Estrategia y setup de tests]]", "[[Deploy staging y producción|Deploy staging + producción]]", "[[Lienzo 2D para dibujar el plano]]", "[[Guardar y reabrir proyectos]]"]
---

# Repo + CI

> [!abstract] Resumen
> Crear repositorio, estructura base (React/TS + R3F), lint, formato, tests y pipeline de CI en cada PR.

## Criterios de aceptación

- [x]  Repo creado con README y estructura base _Hecho en #1 (monorepo) y #65 (README de la parte 1, en review)._
- [x]  CI ejecuta lint + tests + build en cada PR _Hecho en #2, #48, #60, #64: gates de calidad, hooks (lefthook), e2e con la pila real y baselines visuales._
- [ ]  main protegida (PR + review + CI verde obligatorios) _Pendiente: lo configura rmvuelos en GitHub; no verificable desde el repo._

## Flujo de desarrollo

- [ ]  Rama feature/<nombre> desde main
- [x]  Tests escritos y en verde
- [ ]  PR con descripción y capturas
- [ ]  Review aprobada por el otro miembro
- [x]  CI verde y merge
