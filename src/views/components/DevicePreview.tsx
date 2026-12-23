export function DevicePreview() {
  return (
    <div class="device-preview">
      <video playsinline muted autoplay hidden />
      <label>
        顯示名稱<span id="role" />
        <input id="self-name" maxlength={40} autocomplete="nickname" />
      </label>
      <div>
        <button id="camera">開啟鏡頭</button>
        <button id="mic">測試麥克風</button>
        <button id="leave">離開預覽</button>
      </div>
      <meter id="level" min={0} max={1} aria-label="麥克風音量" hidden />
      <span role="status" id="device-message" />
    </div>
  )
}
