export const cookie = { secure: true, httpOnly: true, path: '/', sameSite: 'Lax' as const }
export const hostKey = (code: string) => '__Host-community-meet-' + code
export const visitorKey = '__Host-community-meet-visitor'
