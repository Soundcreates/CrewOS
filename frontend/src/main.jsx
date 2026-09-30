import { createRoot } from 'react-dom/client';
import './styles.css';
import './refresh.css';
import { App } from './app/App.jsx';

const appRoot = document.getElementById('app');
createRoot(appRoot).render(<App/>);
appRoot?.setAttribute('aria-busy', 'false');
