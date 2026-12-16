// gltf-validator ships no types; this covers only what the export test uses.
declare module 'gltf-validator' {
  interface Message {
    code: string
    pointer?: string
    severity: 0 | 1 | 2 | 3
  }
  const validator: {
    validateBytes(data: Uint8Array): Promise<{
      issues: { numErrors: number; numWarnings: number; messages: Message[] }
    }>
  }
  export default validator
}
