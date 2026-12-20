import { Composition } from 'remotion';
import { ProductVideo } from './Video';

// 1425 frames of scenes minus six 18-frame cuts.
export const RemotionRoot: React.FC = () => (
  <Composition id="ProductVideo" component={ProductVideo} durationInFrames={1317} fps={30} width={1920} height={1080} />
);
