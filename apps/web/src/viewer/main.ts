// The standalone viewer of the ZIP export. It is compiled to one classic script (see
// vite-viewer-plugin.ts) and reads window.__TOUR__ from scene-data.js, so index.html works opened
// from disk (file://): no fetch, no module import, no network.
import {
  AmbientLight,
  Color,
  DirectionalLight,
  PerspectiveCamera,
  Scene as ThreeScene,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Scene } from '../lib/scene/schema'
import {
  CAMERA_FOV_DEG,
  MAX_DISTANCE_M,
  MIN_DISTANCE_M,
  overviewCamera,
} from '../lib/scene3d/camera'
import {
  buildColliders,
  frameDt,
  lookWalk,
  roomAt,
  startWalk,
  stepWalk,
  walkCamera,
  type WalkState,
} from '../lib/scene3d/walk'
import {
  attachWalkInput,
  createWalkInput,
  holdAdvance,
  takeInput,
} from '../components/scene/walk-input'

interface TourData {
  /** The GLB, base64. */
  glb: string
  scene: Scene
}
declare global {
  interface Window {
    __TOUR__?: TourData
  }
}

type Mode = 'orbit' | 'walk'
const BACKGROUND = '#f4f1ea'
const WALK_HELP = 'W A S D or the arrow keys to move, Q and E to turn, drag to look around.'

function decodeBase64(text: string): ArrayBuffer {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Partial<CSSStyleDeclaration>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  Object.assign(node.style, style) // CSSOM, so the CSP needs no 'unsafe-inline'
  if (text !== undefined) node.textContent = text
  return node
}

function fail(message: string) {
  document.body.append(element('p', { padding: '1rem', fontFamily: 'sans-serif' }, message))
}

async function start({ glb, scene }: TourData) {
  const root = document.body
  Object.assign(root.style, { margin: '0', height: '100vh', overflow: 'hidden' })
  const surface = element('div', {
    position: 'absolute',
    inset: '0',
    touchAction: 'none',
    outline: 'none',
    background: BACKGROUND,
  })
  surface.tabIndex = 0
  surface.setAttribute('role', 'application')
  surface.setAttribute('aria-label', 'Interactive 3D view of the virtual tour')
  root.append(surface)

  const renderer = new WebGLRenderer({ antialias: true })
  Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' })
  surface.append(renderer.domElement)

  const three = new ThreeScene()
  three.background = new Color(BACKGROUND)
  three.add(new AmbientLight(0xffffff, 1.2))
  const sun = new DirectionalLight(0xffffff, 1.5)
  sun.position.set(6, 10, 4)
  three.add(sun)
  three.add((await new GLTFLoader().parseAsync(decodeBase64(glb), '')).scene)

  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.05, 200)
  const overview = overviewCamera(scene)
  const { eyeHeightM } = scene.tour.start
  const colliders = buildColliders(scene)
  const input = createWalkInput()

  let dirty = true
  const wake = () => void (dirty = true)
  input.wake = wake

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.minDistance = MIN_DISTANCE_M
  controls.maxDistance = MAX_DISTANCE_M
  controls.maxPolarAngle = Math.PI / 2 // the target is on the floor: never under it
  controls.addEventListener('change', wake)

  // Overlay: mode buttons, the room name while walking, and the hold-to-walk touch control.
  const bar = element('div', {
    position: 'absolute',
    top: '0.75rem',
    left: '0.75rem',
    display: 'flex',
    gap: '0.5rem',
  })
  const buttons = {
    orbit: element('button', {}, 'Orbit'),
    walk: element('button', {}, 'Walk'),
  }
  const roomLabel = element('div', {
    position: 'absolute',
    top: '0.75rem',
    right: '0.75rem',
    fontFamily: 'sans-serif',
    fontSize: '1rem',
  })
  roomLabel.setAttribute('aria-live', 'polite')
  const help = element(
    'p',
    {
      position: 'absolute',
      left: '0.75rem',
      bottom: '0.75rem',
      margin: '0',
      fontFamily: 'sans-serif',
      fontSize: '0.875rem',
    },
    WALK_HELP,
  )
  const hold = element(
    'button',
    {
      position: 'absolute',
      right: '0.75rem',
      bottom: '0.75rem',
      touchAction: 'none',
      userSelect: 'none',
    },
    'Hold to walk forward',
  )
  bar.append(buttons.orbit, buttons.walk)
  root.append(bar, roomLabel, help, hold)
  const release = () => holdAdvance(input, false)
  hold.addEventListener('pointerdown', (e) => {
    hold.setPointerCapture?.(e.pointerId)
    holdAdvance(input, true)
  })
  hold.addEventListener('pointerup', release)
  hold.addEventListener('pointercancel', release)
  hold.addEventListener('blur', release)

  let walk: WalkState | null = null
  let detach = () => {}
  let lastRoom: string | null = null
  let wasMoving = false

  const place = () => {
    if (!walk) return
    const { position, target } = walkCamera(walk, eyeHeightM)
    camera.position.set(...position)
    camera.lookAt(...target)
  }
  const setMode = (mode: Mode) => {
    const walking = mode === 'walk'
    detach()
    controls.enabled = !walking
    hold.hidden = help.hidden = !walking
    roomLabel.textContent = ''
    lastRoom = null
    for (const [name, button] of Object.entries(buttons))
      button.setAttribute('aria-pressed', String(name === mode))
    if (walking) {
      walk = startWalk(scene, colliders)
      place()
      detach = attachWalkInput(surface, input)
      surface.focus({ preventScroll: true })
    } else {
      walk = null
      camera.position.set(...overview.position)
      controls.target.set(...overview.target)
      controls.update()
    }
    wake()
  }
  buttons.orbit.addEventListener('click', () => setMode('orbit'))
  buttons.walk.addEventListener('click', () => setMode('walk'))

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = surface
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(w, h, false)
    camera.aspect = w / Math.max(1, h)
    camera.updateProjectionMatrix()
    wake()
  }
  new ResizeObserver(resize).observe(surface)

  let last = performance.now()
  const frame = (now: number) => {
    requestAnimationFrame(frame)
    const dt = (now - last) / 1000
    last = now
    if (walk) {
      const { axes, look } = takeInput(input)
      const moving = axes.forward !== 0 || axes.strafe !== 0 || axes.turn !== 0
      if (moving || look !== 0) {
        const turned = lookWalk(walk, look)
        walk = moving ? stepWalk(turned, axes, frameDt(dt, wasMoving), colliders) : turned
        place()
        const room = roomAt(scene, walk)
        if (room !== null && room !== lastRoom) roomLabel.textContent = lastRoom = room
        dirty = true
      }
      wasMoving = moving
    }
    if (!dirty) return
    dirty = false
    renderer.render(three, camera)
  }
  setMode('orbit')
  resize()
  requestAnimationFrame(frame)
}

const data = window.__TOUR__
if (!data) fail('The tour data (scene-data.js) is missing.')
else start(data).catch(() => fail('This tour could not be shown in your browser.'))
