import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene.js';
import { EndingScene } from './scenes/EndingScene.js';
import { GameScene } from './scenes/GameScene.js';
import { HudScene } from './scenes/HudScene.js';
import { MainMenuScene } from './scenes/MainMenuScene.js';
import { PreloadScene } from './scenes/PreloadScene.js';

export function createAshenOathGame(parentId = 'game-container'): Phaser.Game {
  const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    parent: parentId,
    width: 960,
    height: 540,
    backgroundColor: '#0a080c',
    pixelArt: true,
    antialias: false,
    roundPixels: true,
    render: {
      pixelArt: true,
      antialias: false,
      roundPixels: true,
    },
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: 960,
      height: 540,
    },
    scene: [
      BootScene,
      PreloadScene,
      MainMenuScene,
      GameScene,
      HudScene,
      EndingScene,
    ],
  };

  return new Phaser.Game(config);
}
