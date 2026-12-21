export function RoomHeader({ title, host }: { title: string; host: boolean }) {
  return (
    <nav>
      <strong>{title}</strong>
      <span id="status" role="status" />
      <button id="copy">複製邀請連結</button>
      {host && (
        <button id="end" class="danger">
          結束所有人的會議
        </button>
      )}
    </nav>
  )
}
