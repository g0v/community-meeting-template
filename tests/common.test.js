import { it, expect } from 'vitest'
import { roomCode, field } from '../src/common'
it('uses random 80-bit codes', () => {
  const codes = Array.from({ length: 100 }, () => roomCode())
  expect(new Set(codes).size).toBe(100)
  expect(codes.every(code => /^[a-f0-9]{20}$/.test(code))).toBe(true)
})
it.each(['  ', 1, null, 'a\nb', 'a'.repeat(41)])('rejects %s', value => {
  expect(() => field(value)).toThrow()
})
