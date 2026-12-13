import { startApp } from './ui/app.js';

startApp().catch((err) => {
  console.error(err);
  const banner = document.getElementById('banner');
  banner.textContent = `Jukebox Web failed to start: ${err.message}`;
  banner.hidden = false;
});
