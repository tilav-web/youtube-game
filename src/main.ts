import './styles.css';
import { MatrixDuelEngine } from './game/engine';
import { createPlatformSDK } from './sdk/platform';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #game-canvas element');
  }

  const sdk = createPlatformSDK();
  const engine = new MatrixDuelEngine(canvas, sdk);
  await engine.boot();
}

void bootstrap();
