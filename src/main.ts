import { createAshenOathGame } from './game/PhaserGame.js';

function boot(): void {
  const existing = document.getElementById('game-container');
  if (!existing) {
    const div = document.createElement('div');
    div.id = 'game-container';
    document.body.appendChild(div);
  }
  createAshenOathGame('game-container');
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
