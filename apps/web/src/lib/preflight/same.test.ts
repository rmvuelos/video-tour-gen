import { describe, expect, test } from 'vitest'
import { deepEqual, merge } from './same'

describe('deepEqual', () => {
  test('compares values, arrays and objects regardless of key order', () => {
    expect(deepEqual(1, 1)).toBe(true)
    expect(deepEqual([1, [2, 3]], [1, [2, 3]])).toBe(true)
    expect(deepEqual({ a: 1, b: { c: [1] } }, { b: { c: [1] }, a: 1 })).toBe(true)
  })

  test('tells different things apart', () => {
    expect(deepEqual(1, 2)).toBe(false)
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false)
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false)
    expect(deepEqual([], {})).toBe(false)
    expect(deepEqual(null, {})).toBe(false)
    expect(deepEqual({ a: [1] }, { a: { 0: 1 } })).toBe(false)
  })
})

describe('merge', () => {
  test('applies the patch to a copy', () => {
    const original = { a: 1, b: [1, 2] }
    const merged = merge(original, { a: 2 })
    expect(merged).toEqual({ a: 2, b: [1, 2] })
    expect(original.a).toBe(1)
  })

  test('returns the very same object when every field already holds the value', () => {
    const original = { a: 1, b: [1, 2], c: { d: 1 } }
    expect(merge(original, { a: 1, b: [1, 2] })).toBe(original)
    expect(merge(original, {})).toBe(original)
  })
})
