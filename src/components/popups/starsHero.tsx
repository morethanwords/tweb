import {JSX} from 'solid-js';
import maybe2x from '@helpers/maybe2x';
import createImageSource from '@helpers/dom/createImageSource';
import Star3D from '@components/star3D';

export async function createStarsParticles(): Promise<HTMLImageElement> {
  const img = await createImageSource(`assets/img/${maybe2x('stars_pay')}.png`);
  img.alt = '';
  img.classList.add('popup-stars-image');
  return img;
}

export default function StarsHero(): JSX.Element {
  return (
    <div class="popup-stars-image popup-stars-hero">
      <Star3D kind="stars" size={120} />
    </div>
  );
}
