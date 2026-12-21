import { EntryForm } from './EntryForm'

export function CreateMeetingDialog({ siteKey }: { siteKey: string }) {
  return (
    <dialog aria-labelledby="dialog-title">
      <button id="cancel" aria-label="取消建立">
        ×
      </button>
      <h2 id="dialog-title">建立新會議</h2>
      <EntryForm siteKey={siteKey} mode="create" />
    </dialog>
  )
}
