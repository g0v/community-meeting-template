const submitLabels = {
  create: '建立會議',
  join: '設定影音並加入',
  preview: '進入本機預覽',
}

interface EntryFormProps {
  siteKey: string
  mode: keyof typeof submitLabels
}

export function EntryForm({ siteKey, mode }: EntryFormProps) {
  return (
    <form id="entry" method="post">
      {mode === 'create' && (
        <label>
          會議名稱
          <input name="title" required maxlength={80} placeholder="例如：社群例會" />
        </label>
      )}
      <label>
        顯示名稱
        <input
          name="name"
          required
          maxlength={40}
          autocomplete="nickname"
          placeholder="其他人會看到這個名稱"
        />
      </label>
      <div id="challenge" data-key={siteKey} />
      <p id="feedback" role="alert" />
      <button class="primary" type="submit">
        {submitLabels[mode]}
      </button>
    </form>
  )
}
