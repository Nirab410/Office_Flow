/**
 * entry.jsx — Browser bootstrap for the OfficeFlow demo.
 *
 * Mounts the application root into the `#root` element declared in
 * `index.html`. Deliberately minimal: routing, providers, error handling and
 * global styles all live in `main.jsx`, so this file only wires React's
 * concurrent root to the DOM.
 */
import { createRoot } from 'react-dom/client';
import App from './main.jsx';

// React 18 concurrent root: render the provider/routing tree into index.html.
createRoot(document.getElementById('root')).render(<App />);
