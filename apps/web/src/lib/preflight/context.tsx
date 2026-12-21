import {
  createContext,
  useContext,
  useMemo,
  useReducer,
  type ActionDispatch,
  type ReactNode,
} from 'react'
import type { Scene } from '../scene/schema'
import { editorReducer, initEditor, type EditorAction, type EditorState } from './editor'
import type { PhotoHints } from './photo-hints'

type Dispatch = ActionDispatch<[EditorAction]>

const StateContext = createContext<EditorState | null>(null)
const DispatchContext = createContext<Dispatch | null>(null)

/** Shares one editor state between the canvas and the inspector. */
export function PreflightProvider({
  initialScene,
  hints,
  children,
}: {
  initialScene: Scene
  /** What the classifier saw in each photo; read once, like the scene. */
  hints?: PhotoHints
  children: ReactNode
}) {
  const [state, dispatch] = useReducer(editorReducer, { initialScene, hints }, (init) =>
    initEditor(init.initialScene, init.hints),
  )
  return (
    <DispatchContext value={dispatch}>
      <StateContext value={state}>{children}</StateContext>
    </DispatchContext>
  )
}

const missing = () => new Error('usePreflight needs a PreflightProvider above it.')

/** The dispatch alone: stable, so components that only send actions never re-render on edits. */
export function usePreflightDispatch(): Dispatch {
  const dispatch = useContext(DispatchContext)
  if (dispatch === null) throw missing()
  return dispatch
}

export function usePreflight(): { state: EditorState; dispatch: Dispatch } {
  const state = useContext(StateContext)
  const dispatch = usePreflightDispatch()
  if (state === null) throw missing()
  return useMemo(() => ({ state, dispatch }), [state, dispatch])
}
