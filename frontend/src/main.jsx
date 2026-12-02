import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import '@fontsource-variable/anybody/wdth.css'
import '@fontsource-variable/familjen-grotesk'
import './styles.css'

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
