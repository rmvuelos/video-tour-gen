import { USER } from '../../lib/preflight/confirm'
import { usePreflight } from '../../lib/preflight/context'
import { sourceText } from '../../lib/preflight/inspector-data'
import { hintText, pendingHint, type PhotoHints } from '../../lib/preflight/photo-hints'
import type { ThumbUrl } from '../../lib/preflight/thumb-url'
import type { Photo, Room } from '../../lib/scene/schema'
import { roomDisplayName } from '../../lib/scene/room-name'
import { Thumb } from '../ui/Thumb'
import { SelectField } from './InspectorFields'

type Props = {
  /** Thumbnail URL by file id: a derivative without EXIF, never the original. */
  thumbs: Record<string, ThumbUrl> | undefined
  onAnnounce: ((text: string) => void) | undefined
}

const NO_ROOM = ''

/** One option per room; a repeated or empty name is told apart so the select can be read aloud. */
function roomOptions(rooms: Room[]): [string, string][] {
  const seen = new Map<string, number>()
  return rooms.map((room, i) => {
    const name = roomDisplayName(rooms, i)
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return [room.id, n === 1 ? name : `${name} (${n})`]
  })
}

function unassignedHelp(photo: Photo, hints: PhotoHints) {
  const hint = pendingHint(photo, hints)
  return hint ? `Not assigned. ${hintText(hint)}.` : 'Not assigned'
}

/** Each photo with its thumbnail and the room it is in: the manual assignment of phase B. */
export function PhotosList({ thumbs, onAnnounce }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const rooms = roomOptions(scene.levels[0]!.rooms)
  const options = [[NO_ROOM, 'No room'], ...rooms] as const
  const assignedCount = scene.photos.filter((p) => p.roomId !== null).length
  if (scene.photos.length === 0) return <p className="text-body text-fg-muted">No photos yet.</p>

  function assign(index: number, value: string) {
    const photo = scene.photos[index]!
    const roomId = value === NO_ROOM ? null : value
    dispatch({ type: 'assignPhoto', fileId: photo.fileId, roomId })
    const assigned = assignedCount - (photo.roomId === null ? 0 : 1) + (roomId === null ? 0 : 1)
    const where =
      roomId === null ? 'has no room' : `is in ${rooms.find(([id]) => id === roomId)![1]}`
    // the new source is part of what changed: the help line under the select is not read out
    const source = roomId === null ? '' : ` ${sourceText(USER)}.`
    onAnnounce?.(
      `Photo ${index + 1} ${where}.${source} ${assigned} / ${scene.photos.length} photos assigned.`,
    )
  }

  return (
    <ul aria-label="Photos" className="flex flex-col gap-4">
      {scene.photos.map((photo, i) => (
        <li key={photo.fileId} className="flex items-start gap-3">
          <Thumb src={thumbs?.[photo.fileId]} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <SelectField
              label={`Room of photo ${i + 1}`}
              // without a room there is nothing to be sure of, whoever left it so; a hint with no
              // single room to take it says what the photo looks like
              help={
                rooms.some(([id]) => id === photo.roomId)
                  ? sourceText(photo.assignmentProv)
                  : unassignedHelp(photo, state.hints)
              }
              value={rooms.some(([id]) => id === photo.roomId) ? photo.roomId! : NO_ROOM}
              options={options}
              onChange={(value) => assign(i, value)}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}
