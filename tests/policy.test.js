import { expect, it } from 'vitest'
import { resolveResourcePolicy } from '../src/services/policy'

const keys = [
  'MEETING_MAX_DURATION_SECONDS',
  'MEETING_MAX_PARTICIPANT_IDENTITIES',
  'GLOBAL_MAX_ACTIVE_ROOMS',
  'GLOBAL_MAX_ROOMS_PER_DAY',
]
it('defaults to one day and rejects zero duration', () => {
  const expected = {
    idleTimeoutSeconds: 600,
    meeting: { maxDurationSeconds: 86400, maxParticipantIdentities: 0 },
    global: { maxActiveRooms: 0, maxRoomsPerDay: 0 },
  }
  expect(resolveResourcePolicy({})).toEqual(expected)
  expect(() => resolveResourcePolicy({ MEETING_MAX_DURATION_SECONDS: '0' })).toThrow(keys[0])
})
it('resolves every combination independently', () => {
  for (let mask = 0; mask < 16; mask++) {
    const values = keys.map((_, i) => (mask & (1 << i) ? i + 2 : i === 0 ? 86400 : 0))
    const env = Object.fromEntries(keys.map((key, i) => [key, String(values[i])]))
    for (const LOCAL_PREVIEW of ['true', 'false']) {
      const policy = resolveResourcePolicy({ ...env, LOCAL_PREVIEW })
      expect([...Object.values(policy.meeting), ...Object.values(policy.global)]).toEqual(values)
    }
  }
})
it.each([
  '-1',
  '0.5',
  'Infinity',
  'NaN',
  '',
  ' ',
  ' 1',
  '1e3',
  '0xff',
  '+5',
  null,
  false,
  Infinity,
  NaN,
  2147483648,
  Number.MAX_SAFE_INTEGER + 1,
])('rejects invalid value %s', value => {
  for (const key of keys) expect(() => resolveResourcePolicy({ [key]: value })).toThrow(key)
})
