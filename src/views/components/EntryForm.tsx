export function EntryForm({ siteKey }: { siteKey: string }) {
  return (
    <form id="entry" method="post">
      <label>
        會議名稱
        <input name="title" required maxlength={80} placeholder="例如：社群例會" />
      </label>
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
        建立會議
      </button>
    </form>
  )
}
