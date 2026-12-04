import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// Poppins is the admin panel's one font (body and headings). Tamil text falls back to Nesam Tamil (index.css).
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
import '@fontsource/poppins/800.css'
// Inter is used by the Customers Directory route only (styles/customersDirectory.css).
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import './index.css'
// One look for the shared pieces on every page. Keep both after index.css.
import './styles/adminTheme.css'
// Every page and popup reads from the centre.
import './styles/centerText.css'
// Headings, figure cards and tab rows on the remaining pages. Keep it last.
import './styles/pageTidy.css'
// Nesam red + white on the pages after Bookings (no navy or black fills).
import './styles/nesamLook.css'
// 2 Dec tidy of the not-yet-designed pages, tied to each page by [data-route].
import './styles/neatPages.css'
// Plain figure cards on every page: no tint gradients or heavy bars.
import './styles/calmLook.css'
// One look for the eight Operations pages and their popups, tied to them by [data-route].
import './styles/operationsLook.css'
// One look for the eight People & Fleet pages and their popups, tied to them by [data-route].
import './styles/peopleFleetLook.css'
// Fares → Booking rules page: reads from the left, services as small tiles.
import './styles/bookingRulesPage.css'
// Open Marketplace "Post booking" form and the posting choices it shares with the Publish popup.
import './styles/postingForm.css'
// One type scale for every page and popup (sizes, weights, the one font). Keep after all page styles.
import './styles/typography.css'
// Tamil typography & language switcher styling (html[lang="ta"]).
import './styles/adminTamil.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
