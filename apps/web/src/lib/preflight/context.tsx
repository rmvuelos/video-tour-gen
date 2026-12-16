import { createContext, useContext, useReducer, type ActionDispatch, type ReactNode } from 'react'
import type { Scene } from '../scene/schema'
import { editorReducer, initEditor, type EditorAction, type EditorState } from './editor'

type Preflight = { state: EditorState; dispatch: ActionDispatch<[EditorAction]> }

const PreflightContext = createContext<Preflight | null>(null)

/** Shares one editor state between the canvas and the inspector. */
export function PreflightProvider({
  initialScene,
  children,
}: {
  initialScene: Scene
  children: ReactNode
}) {
  const [state, dispatch] = useReducer(editorReducer, initialScene, initEditor)
  return <PreflightContext value={{ state, dispatch }}>{children}</PreflightContext>
}

export function usePreflight(): Preflight {
  const value = useContext(PreflightContext)
  if (value === null) throw new Error('usePreflight needs a PreflightProvider above it.')
  return value
}
