import darkCss from 'highlight.js/styles/github-dark.css?url'
import lightCss from 'highlight.js/styles/github.css?url'

/** Points the <link id="hljs-theme"> at the highlight.js stylesheet that matches the app theme. */
export function applyHljsTheme(theme: 'dark' | 'light'): void {
  let link = document.getElementById('hljs-theme') as HTMLLinkElement | null
  if (!link) {
    link = document.createElement('link')
    link.id = 'hljs-theme'
    link.rel = 'stylesheet'
    document.head.appendChild(link)
  }
  link.href = theme === 'dark' ? darkCss : lightCss
}
