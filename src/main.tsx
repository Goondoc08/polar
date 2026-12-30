import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/limelight';
import './styles/base.css';
import './styles/screens.css';
import { App } from './App';
import { warmUpVoices } from './audio/speak';
import { trackVisibleHeight } from './viewportHeight';

trackVisibleHeight();
warmUpVoices();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
