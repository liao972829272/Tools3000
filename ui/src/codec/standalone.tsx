import './utools';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zh from '../i18n/locales/zh.json';
import './standalone.css';
import CodecApp from './CodecApp';

// The plugin runs from a local file and needs no native bridge or locale fetch.
void i18n.use(initReactI18next).init({
  lng: 'zh',
  fallbackLng: false,
  resources: { zh: { translation: zh } },
  interpolation: { escapeValue: false },
}).then(() => {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const sync = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'; };
  sync();
  dark.addEventListener('change', sync);
  createRoot(document.getElementById('root')!).render(<CodecApp />);
});
