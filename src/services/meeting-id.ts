const previewPrefix = 'preview:'
const pendingPrefix = 'pending:'

export const previewMeetingId = (id: string) => previewPrefix + id
export const pendingMeetingId = (id: string) => pendingPrefix + id
export const isPreviewMeeting = (meeting: string) => meeting.startsWith(previewPrefix)
export const isPendingMeeting = (meeting: string) => meeting.startsWith(pendingPrefix)
