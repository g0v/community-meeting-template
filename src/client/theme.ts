const root = document.documentElement
const media = matchMedia('(prefers-color-scheme: dark)')
const toggle = document.querySelector<HTMLButtonElement>('#theme')!
function apply(theme: string | null) {
  const dark = theme ? theme === 'dark' : media.matches
  root.dataset.theme = dark ? 'dark' : 'light'
  toggle.textContent = dark ? '☼' : '☾'
  toggle.title = dark ? '切換至淺色' : '切換至深色'
}
function follow() {
  try {
    apply(localStorage.getItem('theme'))
  } catch {
    apply(null)
  }
}
follow()
media.addEventListener('change', follow)
toggle.onclick = () => {
  apply(root.dataset.theme === 'dark' ? 'light' : 'dark')
  try {
    localStorage.setItem('theme', root.dataset.theme!)
  } catch {
    /* Only this tab */
  }
}
