import { useState } from 'react'
import { freeOffset } from '../../lib/preflight/openings'
import { usePreflight } from '../../lib/preflight/context'
import { actions, editorReducer, type EditorAction } from '../../lib/preflight/editor'
import {
  validateOpening,
  validateRoomName,
  validateRoomOutline,
  validateStart,
  validateWall,
} from '../../lib/preflight/limits'
import {
  ROOM_TYPES,
  Scene,
  type Opening,
  type Point,
  type Room,
  type Wall,
} from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { EditField, NumberField, SelectField } from './InspectorFields'

const label = (type: string) => (type.charAt(0).toUpperCase() + type.slice(1)).replaceAll('_', ' ')
const OPENING_TYPES = [
  ['door', 'Door'],
  ['window', 'Window'],
  ['opening', 'Opening'],
] as const
const ROOM_OPTIONS = ROOM_TYPES.map((t) => [t, label(t)] as const)

/**
 * A number field bound to the scene: the message is the limit's, or the schema's when the result
 * would not parse; the commit is the action. Nothing invalid reaches the reducer.
 */
function useBound() {
  const { state, dispatch } = usePreflight()
  const guard = (action: EditorAction) =>
    Scene.safeParse(editorReducer(state, action).scene).success ? null : 'Not a valid value'
  return {
    scene: state.scene,
    dispatch,
    num: (
      name: string,
      value: number,
      limit: (n: number) => string | null,
      action: (n: number) => EditorAction,
      unit?: string,
      help?: string,
    ) => (
      <NumberField
        label={name}
        {...(unit ? { unit } : {})}
        {...(help ? { help } : {})}
        value={value}
        validate={(n) => limit(n) ?? guard(action(n))}
        onCommit={(n) => dispatch(action(n))}
      />
    ),
  }
}

function AddOpening({ wallId, onAdded }: { wallId: string; onAdded: (text: string) => void }) {
  const { scene, dispatch } = useBound()
  const [problem, setProblem] = useState<string | null>(null)
  const add = (kind: 'door' | 'window') => {
    const offsetM = freeOffset(scene, wallId, kind)
    if (offsetM === null) return setProblem(`No room for a ${kind} on this wall`)
    setProblem(null)
    dispatch(actions.addOpening(wallId, kind, offsetM))
    onAdded(`${kind === 'door' ? 'Door' : 'Window'} added`)
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => add('door')}>
          Add door
        </Button>
        <Button variant="secondary" onClick={() => add('window')}>
          Add window
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-caption font-medium text-danger">
          {problem}
        </p>
      )}
    </div>
  )
}

function WallFields({ wall, onAdded }: { wall: Wall; onAdded: (text: string) => void }) {
  const { scene, num } = useBound()
  const { id, a, b } = wall
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const [ux, uy] = length === 0 ? [1, 0] : [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  const endAt = (n: number): Point => [
    Math.round((a[0] + ux * n) * 1000) / 1000,
    Math.round((a[1] + uy * n) * 1000) / 1000,
  ]
  const move = (end: 'a' | 'b', to: Point): EditorAction => ({ type: 'moveWallEnd', id, end, to })
  const level = scene.levels[0]!
  return (
    <div className="flex flex-col gap-4 py-4">
      {num(
        'Length',
        length,
        (n) => (n <= 0 ? 'At least 0.05 m long' : validateWall(scene, id, { b: endAt(n) })),
        (n) => move('b', endAt(n)),
      )}
      {num(
        'Thickness',
        wall.thicknessM,
        (n) => validateWall(scene, id, { thicknessM: n }),
        (n) => ({ type: 'updateWall', id, patch: { thicknessM: n } }),
      )}
      {wall.heightM !== undefined &&
        wall.heightM !== level.heightM &&
        num(
          'Height',
          wall.heightM,
          (n) => validateWall(scene, id, { heightM: n }),
          (n) => ({ type: 'updateWall', id, patch: { heightM: n } }),
        )}
      <div className="grid grid-cols-2 gap-4">
        {(
          [
            ['Start x', 'a', 0],
            ['Start y', 'a', 1],
            ['End x', 'b', 0],
            ['End y', 'b', 1],
          ] as const
        ).map(([name, end, axis]) => {
          const from = end === 'a' ? a : b
          const to = (n: number): Point => (axis === 0 ? [n, from[1]] : [from[0], n])
          return (
            <div key={name}>
              {num(
                name,
                from[axis],
                (n) => validateWall(scene, id, { [end]: to(n) }),
                (n) => move(end, to(n)),
              )}
            </div>
          )
        })}
      </div>
      <AddOpening wallId={id} onAdded={onAdded} />
    </div>
  )
}

function OpeningFields({ opening }: { opening: Opening }) {
  const { scene, dispatch, num } = useBound()
  const { id } = opening
  const patch = (p: Extract<EditorAction, { type: 'updateOpening' }>['patch']): EditorAction => ({
    type: 'updateOpening',
    id,
    patch: p,
  })
  const field = (name: string, key: 'widthM' | 'heightM' | 'sillM' | 'offsetM') =>
    num(
      name,
      opening[key],
      (n) => validateOpening(scene, id, { [key]: n }),
      (n) => patch({ [key]: n }),
    )
  return (
    <div className="flex flex-col gap-4 py-4">
      <SelectField
        label="Type"
        value={opening.type}
        options={OPENING_TYPES}
        onChange={(type) => dispatch(patch({ type: type as Opening['type'] }))}
      />
      {field('Width', 'widthM')}
      {field('Height', 'heightM')}
      {field('Sill', 'sillM')}
      {field('Distance from wall start', 'offsetM')}
    </div>
  )
}

const withCorner = (polygon: Point[], i: number, axis: 0 | 1, n: number): Point[] =>
  polygon.map((p, j) => (j === i ? (axis === 0 ? [n, p[1]] : [p[0], n]) : p))

function RoomFields({ room }: { room: Room }) {
  const { scene, dispatch } = useBound()
  const patch = (p: Extract<EditorAction, { type: 'updateRoom' }>['patch']) =>
    dispatch({ type: 'updateRoom', id: room.id, patch: p })
  const floors = scene.materials.map((m) => [m.id, m.name] as const)
  return (
    <div className="flex flex-col gap-4 py-4">
      <EditField
        label="Name"
        value={room.name}
        maxLength={60}
        validate={validateRoomName}
        onCommit={(name) => patch({ name })}
      />
      <SelectField
        label="Type"
        value={room.type}
        options={ROOM_OPTIONS}
        onChange={(type) => patch({ type: type as Room['type'] })}
      />
      <SelectField
        label="Floor material"
        value={room.floorMaterialId ?? ''}
        options={room.floorMaterialId === undefined ? [['', 'None'], ...floors] : floors}
        onChange={(floorMaterialId) => patch({ floorMaterialId })}
      />
      {room.polygon.map((corner, i) =>
        ([0, 1] as const).map((axis) => (
          <NumberField
            key={`${i}-${axis}`}
            label={`Corner ${i + 1} ${axis === 0 ? 'x' : 'y'}`}
            value={corner[axis]}
            validate={(n) => validateRoomOutline(withCorner(room.polygon, i, axis, n))}
            onCommit={(n) => patch({ polygon: withCorner(room.polygon, i, axis, n) })}
          />
        )),
      )}
    </div>
  )
}

const MAX_YAW = 359.9

function StartFields() {
  const { scene, num } = useBound()
  const { start } = scene.tour
  const at = (position: Point): EditorAction => ({
    type: 'setTourStart',
    position,
    yawDeg: start.yawDeg,
  })
  return (
    <div className="flex flex-col gap-4 py-4">
      {num(
        'X',
        start.position[0],
        (n) => validateStart(scene, [n, start.position[1]]),
        (n) => at([n, start.position[1]]),
      )}
      {num(
        'Y',
        start.position[1],
        (n) => validateStart(scene, [start.position[0], n]),
        (n) => at([start.position[0], n]),
      )}
      {num(
        'Direction',
        start.yawDeg,
        (n) => (n < 0 || n > MAX_YAW ? `Between 0 and ${MAX_YAW}°` : null),
        (n) => ({ type: 'setTourStart', position: start.position, yawDeg: n }),
        '°',
        '0° looks right, counter-clockwise',
      )}
    </div>
  )
}

/** The editable fields of the selected element; null for the ones with nothing to edit. */
export function SelectionFields({
  kind,
  id,
  onAdded,
}: {
  kind: string
  id: string
  onAdded: (text: string) => void
}) {
  const { scene } = useBound()
  const level = scene.levels[0]!
  if (kind === 'wall') {
    const wall = level.walls.find((w) => w.id === id)
    return wall ? <WallFields key={id} wall={wall} onAdded={onAdded} /> : null
  }
  if (kind === 'opening') {
    const opening = level.walls.flatMap((w) => w.openings).find((o) => o.id === id)
    return opening ? <OpeningFields key={id} opening={opening} /> : null
  }
  if (kind === 'start') return <StartFields />
  if (kind === 'room') {
    const room = level.rooms.find((r) => r.id === id)
    return room ? <RoomFields key={id} room={room} /> : null
  }
  return null
}
