# video-tour-gen

A partir del plano de una vivienda y 3–10 fotos, genera una escena 3D que se recorre en primera persona y se exporta. Producto: **rooma**. Documentación del producto en `docs/` (vault de Obsidian); convenciones en [CONTRIBUTING.md](CONTRIBUTING.md) y reglas de trabajo en [CLAUDE.md](CLAUDE.md).

## Qué cubre esta parte (parte 1)

| Entra                                                                                                         | No entra (partes siguientes)                      |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Login, crear, listar y reabrir proyectos                                                                      | Análisis del plano, fotos a habitación, lienzo 2D |
| Subir 1 plano (PDF, PNG o JPG; en un PDF, elegir la página) y 3–10 fotos, con m² y descripción opcionales     | Escena canónica, visor 3D, exportación            |
| Validación en cliente y servidor, ingesta (originales intactos, derivados sin EXIF/GPS), progreso, miniaturas | Deploy (staging y producción)                     |

La UI está en inglés (D-07); la documentación, en español. Las entradas son PDF/PNG/JPG y 3–10 fotos (JPG, PNG, WebP o HEIC: el navegador convierte el HEIC a JPG, D-38), aunque el Figma mencione vídeo o CAD (D-08).

## Estructura

| Ruta               | Qué es                                                               |
| ------------------ | -------------------------------------------------------------------- |
| `apps/web`         | React + Vite + TypeScript + Tailwind v4                              |
| `services/backend` | Python (uv): `app.api` (FastAPI) y `app.worker` (Celery)             |
| `supabase/`        | Config de Supabase local (puertos 554xx) y migraciones               |
| `infra/`           | `docker-compose.yml` (redis, api, worker) y overlays `ci` y `e2e`    |
| `shared/`          | `input-limits.json`: límites de entrada que leen la web y el backend |
| `scripts/`         | `verify-ci`, `e2e-stack`, `run-integration` y comprobaciones de CI   |

## Requisitos

| Herramienta  | Versión                                                               |
| ------------ | --------------------------------------------------------------------- |
| Node         | 24 o superior (`engines`)                                             |
| pnpm         | 12 (`packageManager`)                                                 |
| Docker       | Con compose. Redis, API, worker y los comandos de Python corren en él |
| Supabase CLI | 3.2.0; la lanza `pnpm dlx supabase@3.2.0`, no hace falta instalarla   |

**El backend Python corre siempre en Docker** (D-15, P-9): en algunos equipos Windows `pydantic_core` no carga de forma nativa y Celery no soporta Windows. No hace falta venv ni uv locales.

## Puesta en marcha

Setup **manual** (D-26): ningún script escribe los `.env.local`. Están ignorados por git; no los subas ni pegues sus valores en un chat.

1. `pnpm install` (instala también los hooks de git con lefthook).
2. Arranca Supabase una vez para tener las claves locales: `pnpm supabase:start`. `pnpm dlx supabase@3.2.0 status` las vuelve a mostrar.
3. Copia `apps/web/.env.example` a `apps/web/.env.local` y `services/backend/.env.example` a `services/backend/.env.local`, y rellena solo lo que dice la tabla:

| `.env.local`       | Variable                            | De dónde sale                                                                       |
| ------------------ | ----------------------------------- | ----------------------------------------------------------------------------------- |
| `apps/web`         | `VITE_SUPABASE_URL`                 | `API URL` de `supabase status` (`http://127.0.0.1:55421`)                           |
| `apps/web`         | `VITE_SUPABASE_PUBLISHABLE_KEY`     | La clave `Publishable` de `supabase status`                                         |
| `apps/web`         | `VITE_API_URL`                      | La API del stack: `http://127.0.0.1:58000`                                          |
| `services/backend` | `SUPABASE_URL`, `SUPABASE_JWKS_URL` | Como el ejemplo: el `API URL` con `host.docker.internal` (lo leen los contenedores) |
| `services/backend` | `SUPABASE_JWT_ISSUER`               | `API URL` + `/auth/v1`, con `127.0.0.1` (es el `iss` del token)                     |
| `services/backend` | `SUPABASE_SECRET_KEY`               | La clave `Secret` de `supabase status`                                              |
| `services/backend` | `DATABASE_URL`                      | `DB URL` de `supabase status`, con `host.docker.internal` en lugar de `127.0.0.1`   |
| `services/backend` | `REDIS_URL`, `CORS_ORIGINS`         | Déjalos como en el ejemplo                                                          |

4. `pnpm dev`: arranca Supabase (sin Studio ni servicios innecesarios), el stack de Docker (redis, api en `127.0.0.1:58000`, worker) y Vite en `:5173`.
5. Para parar: `Ctrl+C` en Vite, luego `pnpm stack:down` y `pnpm supabase:stop`.

El build de la web funciona sin secretos. Para comprobar que una variable existe sin imprimirla: `grep -c NOMBRE .env.local`.

## Arquitectura

```mermaid
flowchart LR
  web["Web (React)"] -->|"login"| auth["Supabase Auth"]
  web -->|"JWT + REST"| api["API (FastAPI)"]
  web -.->|"PUT por URL firmada"| st[("Supabase Storage")]
  api -->|"JWKS: verifica el JWT"| auth
  api --> pg[("Postgres")]
  api -->|"URLs firmadas: subida y miniaturas"| st
  api -->|"submit: encola"| redis[("Redis")]
  redis --> worker["Worker (Celery)"]
  worker -->|"subproceso sandbox"| child["valida y deriva"]
  worker -->|"lee originals, escribe derived"| st
  worker -->|"estado y latido"| pg
```

- La web solo habla con la API y con Auth; a Storage solo llega con URLs firmadas (P-5). La RLS está activa como defensa adicional.
- **Subida:** la web registra el archivo en la API, recibe una URL firmada y sube el binario directo a Storage (XHR con progreso). En `submit`, la API comprueba que cada objeto existe y que su tamaño real coincide con el declarado (D-12) y encola el job.
- **Ingesta:** el worker descarga cada original y lo valida abriéndolo de verdad (Pillow y pypdfium2, P-1 y P-4) en un **subproceso sandbox** con límites de memoria, CPU y tiempo. Sube a `derived` una imagen normalizada de 2048 px de lado largo sin EXIF ni GPS (P-8) y una miniatura. Los originales no se modifican.
- **Latido y reintento (D-25):** mientras corre, el worker marca `jobs.heartbeat_at` cada 10 s. Un `running` sin latido en 60 s se marca `stale` y la web ofrece reintentar; los archivos ya `valid` se saltan. Los fallos transitorios de Storage o BD se reintentan solos (hasta 3 veces, con backoff).
- **Barrido de huérfanos:** cada `STORAGE_SWEEP_INTERVAL_SECONDS` (6 h) el worker recorre `originals` y `derived` y borra los objetos sin fila en `project_files` (el borrado con Storage caído y las subidas a URLs firmadas de archivos ya borrados los dejan). Solo toca lo más viejo que `STORAGE_SWEEP_GRACE_SECONDS` (24 h; debe superar las 2 h del token de subida, y se exige al arrancar), borra como mucho `STORAGE_SWEEP_MAX_DELETES` (500) por pasada y registra cuántos. Un derivado cuenta como referenciado si su original tiene fila. Si Storage o la BD fallan, la pasada termina y la siguiente reintenta. El planificador es el beat de Celery **dentro del worker** (`worker -B`, ver `infra/docker-compose.yml`): en producción debe haber un proceso con beat, o uno aparte con `celery beat` (que también debería leer `configure_celery`); varios a la vez son inocuos porque el barrido es idempotente. Un reinicio del worker reinicia el reloj: si se reinicia más a menudo que el intervalo, no llegará a correr. Si la BD apuntase a otra instancia que Storage (p. ej. una restauración vacía), el barrido borraría hasta el tope por pasada: no cambies una sin la otra.
- **Progreso:** polling de `GET /projects/{id}/jobs/latest` cada 2 s, con backoff y pausa con la pestaña oculta (P-7).
- **Miniaturas:** `GET /projects/{id}/files` devuelve una `thumb_url` firmada (TTL de 15 min) para los archivos `valid`.

### Estados

```mermaid
stateDiagram-v2
  direction LR
  state "Proyecto" as P {
    [*] --> draft
    draft --> ingesting: submit
    needs_fix --> ingesting: submit (D-22)
    ingesting --> ready: todo valid
    ingesting --> needs_fix: algún archivo invalid
  }
  state "Job de ingesta" as J {
    [*] --> queued
    queued --> running: el worker lo reclama
    running --> done
    running --> failed
    running --> queued: fallo transitorio
    failed --> queued: retry del usuario
  }
```

Archivo: `pending` (registrado) → `uploaded` (el objeto existe) → `valid` o `invalid`. En `draft` y `needs_fix` se pueden registrar, reemplazar y borrar archivos (D-22); en `needs_fix` los `valid` se conservan.

## Comandos

| Comando                        | Qué hace                                                           |
| ------------------------------ | ------------------------------------------------------------------ |
| `pnpm dev`                     | Supabase + stack de Docker + Vite                                  |
| `pnpm stack:up` / `stack:down` | Redis, api y worker (`infra/docker-compose.yml`)                   |
| `pnpm lint`                    | ESLint (web) y ruff (backend, en Docker)                           |
| `pnpm typecheck`               | tsc (web) y mypy (backend, en Docker)                              |
| `pnpm format:check`            | prettier y `ruff format --check` (`pnpm format` arregla)           |
| `pnpm test`                    | Vitest (web) y pytest con cobertura (backend, en Docker)           |
| `pnpm e2e`                     | Playwright contra `vite preview` con la API simulada, sin Supabase |
| `pnpm e2e:stack`               | Flujo real con Supabase, api y worker (ver abajo)                  |
| `pnpm e2e:visual`              | Regresión visual en Linux (ver abajo)                              |
| `pnpm verify:ci`               | Reproduce la CI en local; ejecútalo antes de abrir un PR           |

En Windows, Playwright usa el Edge del sistema; en otros sistemas ejecuta antes `pnpm --filter web exec playwright install chromium`.

## Verificación

### `pnpm verify:ci`

Reproduce en local, en orden y parando en el primer fallo, los jobs de `.github/workflows/ci.yml` con el mismo entorno (`CI=1`, `IGNORE_LOCAL_ENV=1`, sin `.env.local` ni `VITE_*`):

| Job           | Qué corre                                                                                |
| ------------- | ---------------------------------------------------------------------------------------- |
| `web-quality` | eslint, tsc, prettier, knip                                                              |
| `web-test`    | vitest con cobertura                                                                     |
| `web-build`   | build y que no queden rutas de desarrollo en el bundle                                   |
| `py-quality`  | ruff, ruff format y mypy, en la imagen Docker del backend                                |
| `py-test`     | pytest con cobertura mínima del 80 %                                                     |
| `e2e`         | Playwright con la API simulada                                                           |
| `visual`      | Las 12 baselines `@visual` en el contenedor Linux de Playwright                          |
| `db`          | Supabase local: `db reset`, pgTAP (`supabase test db`) y tests `integration` del backend |
| `e2e-stack`   | Supabase, api, worker y redis reales con el build de producción                          |
| `security`    | gitleaks sobre todo el historial (Docker), `pnpm audit`, `pip-audit`                     |
| `commits`     | commitlint y sin atribución a la IA, contra `origin/main`                                |

Termina con un resumen de cada job y su duración. Con las imágenes ya descargadas tarda varios minutos (más la primera vez).

### E2E real: `pnpm e2e:stack`

Arranca Supabase (si no corre ya), api, worker y redis, y ejecuta los specs `@stack`: registro, proyecto, PDF de 3 páginas (elige la 2) y 3 fotos hasta `ready` con miniaturas, y el reemplazo de un archivo inválido. Las claves salen de `supabase status` y viajan solo como variables de entorno del proceso: no se escribe ni se imprime nada. Al terminar lo para y lo borra. El overlay `infra/docker-compose.e2e.yml` impide que api y worker lean `.env.local`.

### Regresión visual: `pnpm e2e:visual` y `pnpm e2e:visual:update`

- Un servidor de Playwright en un contenedor Linux fijado por digest renderiza los specs `@visual` y el runner local lo maneja por websocket: mismos píxeles en cualquier máquina y en la CI (job `visual`). Necesita Docker.
- Capturas de login, lista, uploader vacío y con archivos, procesando y resultado, en tema claro y oscuro. Las baselines van sin sufijo de plataforma.
- `:update` regenera las baselines. **Solo tras un gate de diseño** aprobado por Matteo: una baseline nueva es una decisión de diseño, no el arreglo de un test. Revisa el diff de las PNG en el PR.

### Backend

- Unitarios: `pnpm test` (pytest en Docker).
- Integración (marca `integration`, contra el Supabase local y con tokens reales): corren en el job `db`, con `node scripts/run-integration.mjs`.
  - El job `db` alcanza Supabase por su red de Docker (`api.supabase.internal`, `db.supabase.internal`) y no por `host.docker.internal`: ese reenvío se atasca a veces con ráfagas de conexiones nuevas y acaba como `Errno 101`.

### Detalles

- La CI ejecuta Python en la misma imagen (`docker compose build` y `run`), no con `setup-python`. `infra/docker-compose.ci.yml` impide que el contenedor lea `services/backend/.env.local`.
- Cobertura mínima del 80 % en `apps/web/src/lib/**` (líneas, funciones, ramas) y en `services/backend/app`. El umbral de la web se evalúa sobre los archivos que cumplan `coverage.include` en `apps/web/vite.config.ts`.
- knip se configura en `knip.jsonc`; las excepciones llevan su motivo.
- Las acciones de terceros están fijadas por SHA de commit (el tag va en un comentario) y gitleaks por versión de imagen; se actualizan a mano.

### Protección de `main`

La configura el owner del repositorio (Settings, Branches, regla para `main`), según CONTRIBUTING §5:

- Require a pull request before merging, con una aprobación y "Dismiss stale approvals" al llegar commits nuevos.
- Require status checks to pass y "Require branches to be up to date": `web-quality`, `web-test`, `web-build`, `py-quality`, `py-test`, `e2e`, `visual`, `db`, `e2e-stack`, `security` y `commits`.
- Require linear history y solo "Rebase and merge" permitido.
- Sin force-push ni borrado de `main`.

Cualquier cambio en `.github/`, `scripts/` o la configuración de gitleaks necesita la revisión del otro miembro del equipo. No usamos CODEOWNERS: somos dos y la aprobación ya es obligatoria.

## Decisiones vigentes

Viven en `decisions.md` del planning (`../video-tour-gen-planning/`, fuera del repo). Las que afectan a quien trabaja aquí:

| Id         | Qué implica                                                                                                |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| D-01, D-03 | Login con Supabase Auth; API (FastAPI) y worker de ingesta (Celery/Redis) desde esta parte                 |
| D-05       | Mandan las Convenciones del equipo: `feature/`, ámbitos, rebase-merge por el autor tras la aprobación      |
| D-07, D-08 | UI en inglés; entradas según el PRD (sin vídeo ni CAD)                                                     |
| D-09       | Lo que aún no existe en la sidebar se pinta deshabilitado con tooltip "Coming soon"                        |
| D-12       | Límites por bucket en `config.toml` y comprobación del tamaño real tras subir                              |
| D-13       | JWT verificado con JWKS (ES256), lista cerrada de algoritmos, `SUPABASE_JWKS_URL` aparte de `SUPABASE_URL` |
| D-14       | Supabase local con `project_id` y puertos 554xx propios, sin los servicios que sobran                      |
| D-15       | Backend Python solo en Docker                                                                              |
| D-18, D-38 | HEIC se convierte a JPG en el navegador con su decodificador nativo; si no puede, se rechaza con aviso     |
| D-19       | Texto más oscuro que el Figma (`fg-muted`, `fg-accent`) para cumplir AA                                    |
| D-22       | `needs_fix` es editable como `draft`; los `valid` se conservan                                             |
| D-23       | PRs sin tope fijo de líneas: una unidad coherente y revisable                                              |
| D-24       | Tema claro y oscuro; el oscuro se deriva de los tokens por `prefers-color-scheme`, sin conmutador          |
| D-25       | Latido del worker: un `running` sin latido en ~1 min es `stale` y se puede reintentar                      |
| D-26       | Sin script que escriba `.env.local`                                                                        |
| D-27       | Firefox solo en el recorrido manual de la DoD; los e2e, en Chromium/Edge                                   |
| P-1, P-4   | pypdfium2 (no PyMuPDF, AGPL); tipo real con Pillow + pypdfium2, sin python-magic                           |
| P-2, P-3   | Un solo proyecto Python con dos entrypoints; límites en `shared/input-limits.json`                         |
| P-5, P-6   | La web solo habla con la API y Storage con URLs firmadas; un plano por proyecto                            |
| P-7, P-8   | Progreso por polling; derivados de 2048 px sin EXIF/GPS                                                    |

## Riesgos aceptados y limitaciones conocidas

### Antes del primer deploy

Pendiente de la parte de deploy (viene de las reviews):

- **Cabeceras del frontend:** la fuente única es `apps/web/src/lib/security-headers.ts` (CSP sin `'unsafe-eval'` ni `'unsafe-inline'`, `nosniff`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`); hoy las sirve `vite preview`, así que el e2e y la regresión visual ejercitan la CSP real. Pendiente en la fase H: al elegir hosting, su configuración de cabeceras (`_headers`, `vercel.json`, nginx…) debe **generarse a partir de ese módulo**, no copiarse a mano. En `vite dev` no se aplican (Vite inyecta `<style>` y un websocket de HMR).
- ~~**Base de datos:**~~ hecho: con `APP_ENV=production` (lo trae la imagen `prod`) la API y el worker no arrancan si `DATABASE_URL` no lleva `sslmode=require`, `verify-ca` o `verify-full`. Para una CA propia, usa `verify-full` y `sslrootcert`.
- ~~**Imágenes y dependencias:**~~ hecho: imagen `prod` multi-stage (`docker build --target prod --build-context shared=shared services/backend`, sin dev deps, usuario no root; el CI la construye), imágenes fijadas por `tag@sha256` y Dependabot semanal (`.github/dependabot.yml`). Al subir una imagen a mano, actualiza el digest (`docker buildx imagetools inspect <imagen>`). Dependabot no ve gitleaks (`ci.yml`, `verify-ci.mjs`) ni Playwright (`e2e-visual.mjs`).
- **Supabase Auth en producción:** `enable_confirmations = true`, captcha y contraseña ≥ 8; mantener sincronizado el mínimo del front.
- ~~**Aislamiento del subproceso de ingesta:**~~ hecho dentro del contenedor del worker (sin contenedor por job). El decodificador corre como el uid/gid `ingest` (10001), distinto de `app`: no lee `/proc/<pid del worker>/environ` ni sus archivos, no hereda variables (el wrapper fija `PATH`, `INPUT_LIMITS_PATH`, `PYTHONPATH` y `PYTHONDONTWRITEBYTECODE`), no puede escribir en el código ni en su cwd, y no es _dumpable_ ni genera core. Un filtro seccomp (`SECCOMP_RET_KILL_PROCESS` ante otra ABI, `EPERM` en el resto) le niega `socket()` e `io_uring` (sin TCP, UDP, DNS ni AF_UNIX), `unshare`, `setns`, `clone` con flags `CLONE_NEW*`, `clone3` (con `ENOSYS`, para que glibc caiga a `clone`), `ptrace`, `process_vm_*`, `pidfd_getfd`, `mount`, `bpf`, `perf_event_open`, `userfaultfd` y los keyrings. Los rlimits, el timeout y el `SIGKILL` siguen, y el hijo lleva además un `alarm` de respaldo (2 × el límite de CPU).
  - **El wrapper:** `ingest-launch` es un binario en C (`services/backend/launcher/ingest-launch.c`, compilado en un stage de build; gcc no llega a la imagen final), `root:app 0750` con _file capabilities_ `CAP_SETUID` y `CAP_SETGID` y nada más. No analiza opciones y solo tiene dos modos: `run KIND PAGE MEM CPU` (valida los argumentos, se pasa a uid/gid 10001 sin grupos, fija `no_new_privs`, vacía las capacidades, comprueba que `setresuid(0)` ya falla, y hace `chdir("/")` y `execve` de `python -P -s -m app.ingest.child` con rutas absolutas y un entorno fijo que incluye `PYTHONSAFEPATH=1`: el cwd lo elige quien llama y nunca entra en `sys.path`; `-I` no sirve porque ignoraría `PYTHONPATH=/app`) y `kill PID` (mismo cambio de identidad y `kill(pid, SIGKILL)`, con pid entero > 1; como `ingest` solo puede señalar procesos de `ingest`). Cualquier otra cosa sale con error sin ejecutar nada. `INGEST_LAUNCHER` (fijada en la imagen) apunta a él; sin ella el worker se niega a ingerir salvo con `APP_ENV=development` o `test` explícito.
  - **Configuración de deploy:** ninguna con el `docker run` o compose por defecto. Con `cap_drop: [ALL]` hay que devolver `cap_add: [SETUID, SETGID]`. Lo rompe `security_opt: [no-new-privileges:true]` (Linux ignora las file capabilities; el aislamiento viene de `ingest` + seccomp, no de ese flag). **El perfil seccomp por defecto de Docker es obligatorio** (no uses `seccomp=unconfined`): el filtro del hijo se suma a él, no lo sustituye. Recomendado: `read_only: true` con `tmpfs` de tamaño acotado para lo escribible, p. ej. `tmpfs: ["/tmp:size=512m,noexec,nosuid", "/dev/shm:size=64m,noexec,nosuid"]` (sin `size=` un hijo comprometido puede llenar la memoria del host por ahí), y `--user` no root. No uses `pid: host` (el hijo vería los procesos del host) ni montes `/proc` del host.
  - **Lo que queda:** sin namespaces de montaje ni de PID, el hijo sigue viendo los archivos de lectura pública del contenedor y puede escribir en `/tmp` y `/dev/shm` (acotado por `RLIMIT_FSIZE` y por el `size=` del tmpfs). **Los secretos montados (`/run/secrets`, volúmenes, `.env` copiados) legibles por todos (modo `o+r`) los puede leer el hijo**: móntalos `0400` para `app` o no los montes en el worker. Un contenedor por job solo compensa si un exploit del decodificador pasa a ser una amenaza realista. En la imagen `dev` `/app` y `/opt/venv` son de `app` (y en Windows el bind mount es `777`): no es un entorno seguro, el aislamiento se garantiza en `prod`. Los tests están en `services/backend/tests/ingest/` (`test_launcher.py`, `test_isolation.py`); corren en la imagen `dev` (`docker compose run --rm backend pytest tests/ingest`) y se saltan fuera de Linux/Docker. En la imagen `prod` (sin pytest) lo cubre un smoke del CI (`docker-prod`).

### Fases 4 y 6

- **m² y descripción:** el backend no puede vaciarlos una vez guardados (`coalesce`).
- **Miniatura del PDF:** sin alternativa en texto.
- **Dropzone:** su borde es decorativo.
- **Borrado:** las URLs firmadas de miniaturas siguen sirviendo el objeto hasta su TTL (15 min) aunque el archivo se haya borrado.
- **Regresión visual:** el `npm ci` del contenedor de `e2e:visual` depende del registro de npm (lockfile y `--ignore-scripts`), y la imagen se descarga la primera vez.
- **`verify:ci` en local:** el paso `db` imprime las claves del Supabase local (`supabase start`). Son de desarrollo, pero no pegues esa salida en ningún sitio.
- **Firefox:** solo se prueba a mano (D-27).
- **Redis de desarrollo:** sin contraseña ni persistencia; solo es alcanzable desde la red de compose (no publica puerto). No lo expongas.
- **Job `db`:** a veces falla por la red del Supabase local compartido; se reintenta.

## Lo no diseñado en Figma

El Figma tiene los frames 01 Uploader, 02 AI Preflight y 03 3D Generation & Export; para esta parte solo aplica el 01. Esto se **derivó de los tokens** y no tiene frame que lo respalde:

- Login y registro.
- Lista de proyectos.
- Selector de página del PDF.
- Estados de error, de carga y de archivo (rechazado, subiendo, reintento).
- Vista "ready" (resultado de la ingesta, con miniaturas).
- Tema oscuro (D-24): derivado de los tokens, con el mismo test de contraste (AA).
- Lo deshabilitado de la sidebar y el botón "Check my files" (D-09).
