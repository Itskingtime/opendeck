import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import App from './App'
import { Banner } from './components/Banner'
import { InputTarget } from './components/InputTarget'

document.documentElement.classList.add('dark')

// The same bundle serves the app and its small side pages; the part after # says which one this window is.
const hash = window.location.hash
const page = hash === '#input-target' ? <InputTarget /> : hash === '#banner' ? <Banner /> : <App />

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
