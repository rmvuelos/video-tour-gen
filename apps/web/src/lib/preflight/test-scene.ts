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

/** The small flat with every model-read datum confirmed (prov `user`): nothing to review. */
export const cleanFlat = Scene.parse(
  JSON.parse(JSON.stringify(smallFlat), (_key, value: unknown) =>
    value !== null && typeof value === 'object' && 'source' in value && 'confidence' in value
      ? { source: 'user' }
      : value,
  ),
)
