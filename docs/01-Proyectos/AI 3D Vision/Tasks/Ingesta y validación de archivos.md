---
title: "Ingesta y validación de archivos"
aliases: ["Ingesta y validación de archivos"]
tags: ["project", "ai-3d-vision", "task", "implementacion", "done"]
type: task
project: "[[AI 3D Vision]]"
status: "Done"
phase: "Implementación"
priority: "Medium"
effort: "Medium"
updated: 2026-11-11
depends_on: ["[[Repo y CI|Repo + CI]]", "[[API y pipeline de jobs asíncrono]]", "[[Entradas soportadas y límites]]"]
blocks: ["[[Análisis de plano a layout 2D|Análisis de plano → layout 2D]]"]
---

# Ingesta y validación de archivos

> [!abstract] Resumen
> Subida de plano (PDF/PNG/JPG), 3–10 fotos, m² y descripción opcionales; validación en cliente y servidor según la tarea Entradas, almacenamiento y preprocesado (PyMuPDF, OpenCV). Video fuera del MVP.

## Criterios de aceptación

- [x]  Subida con progreso y validación de formato/tamaño/cantidad _Hecho en #19, #22, #23, #50, #51, #52, #53._
- [x]  Archivos guardados y organizados por proyecto _Hecho en #3, #17, #19, #20, #32._
- [x]  PDF multipágina: el usuario elige la página de la planta; originales y derivados se guardan por separado _Hecho en #28, #29, #32, #55._

## Hecho en

Worker y trabajo de ingesta (#24, #25, #31, #32, #33, #34, #35, #36, #59), derivados sin EXIF/GPS (#27, #28, #29), progreso y resultado con miniaturas (#53, #58, #62) y reintento y reemplazo (#35, #63).
## Flujo de desarrollo

- [x]  Rama feature/<nombre> desde main
- [x]  Tests escritos y en verde _Hecho en #26, #36, #60._
- [ ]  PR con descripción y capturas
- [x]  Review aprobada por el otro miembro _Adria revisó las PRs, pero la aprobación no quedó registrada en GitHub (ninguna PR mergeada tiene reviewDecision)._
- [x]  CI verde y merge
