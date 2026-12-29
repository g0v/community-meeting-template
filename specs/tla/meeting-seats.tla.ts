type Caller = 'a' | 'b'

let seats = 0
let phase = { a: 0, b: 0 }
let open = true

// Rooms.claimSeat models two callers competing for the final available seat.
export function claim(caller: Caller) {
  if (!open || phase[caller] !== 0 || seats >= 1) return
  phase[caller] = 1
  seats += 1
}

// The upstream add completed and the token can be returned while the room is open.
export function issue(caller: Caller) {
  if (!open || phase[caller] !== 1) return
  phase[caller] = 2
}

// A failed admission did not return a token, so it can release the reservation.
export function abort(caller: Caller) {
  if (phase[caller] !== 1) return
  phase[caller] = 3
  seats -= 1
}

// Leave releases a seat only after successful upstream deletion.
export function revoke(caller: Caller) {
  if (phase[caller] !== 2) return
  phase[caller] = 3
  seats -= 1
}

export function close() {
  open = false
}

export const capacityRespected = () => seats >= 0 && seats <= 1
export const noUnreservedTokens = () => seats !== 0 || (phase.a !== 2 && phase.b !== 2)
