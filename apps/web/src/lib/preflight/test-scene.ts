import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { Scene } from '../scene/schema'

/** The small flat: 8 x 4 m, six walls, three rooms, three assigned photos. Never mutate it. */
export const smallFlat = Scene.parse(fixture)

/** A scene with a level but nothing traced. */
export const emptyScene: Scene = {
  ...smallFlat,
  levels: [{ ...smallFlat.levels[0]!, walls: [], rooms: [] }],
  photos: [],
}
