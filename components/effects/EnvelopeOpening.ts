import { gsap } from '@/lib/gsap';

/*
 * Раскадровка открытия конверта, секунды от тапа. Вся сцена около 3 с.
 * Анимируются только transform и opacity.
 */
const T = {
  crack: 0.08, // печать продавлена, появляется трещина
  split: 0.14, // половины расходятся
  fall: 0.32, // и падают вместе с цветами и лентами
  lower: 0.45, // конверт опускается, освобождая место для клапана
  lowerDuration: 0.7,
  flap: 0.55, // клапан поднимается
  flapDuration: 0.85,
  rise: 1.35, // письмо выезжает из конверта
  riseDuration: 0.6,
  zoom: 2.0, // письмо растёт на весь экран
  zoomDuration: 0.8,
  reveal: 2.75, // письмо растворяется в первом экране
  revealDuration: 0.4,
} as const;

interface Callbacks {
  /** Письмо закрыло экран: под ним можно показывать первый экран. */
  onReveal: () => void;
  /** Сцена закончилась, интро можно убрать из DOM. */
  onDone: () => void;
}

/**
 * Проигрывает открытие конверта. Части сцены находит по data-part внутри intro.
 * Возвращает таймлайн или null, если разметка не та и играть нечего.
 */
export function playEnvelopeOpening(intro: HTMLElement, { onReveal, onDone }: Callbacks): gsap.core.Timeline | null {
  const select = gsap.utils.selector(intro);
  const part = (name: string) => select(`[data-part="${name}"]`);
  const [envelope] = part('envelope');
  const [letter] = part('letter');
  const [seal] = part('seal');
  const [flap] = part('flap');
  if (!envelope || !letter || !seal || !flap) return null;

  const envelopeBox = envelope.getBoundingClientRect();
  const letterBox = letter.getBoundingClientRect();
  const sealBox = seal.getBoundingClientRect();
  const viewport = { width: window.innerWidth, height: window.innerHeight };

  // Поднятый клапан встаёт над конвертом: опускаем конверт ровно настолько, чтобы клапан влез в кадр.
  const flapHeight = flap.offsetHeight;
  const lower = Math.max(0, Math.min(flapHeight + 12 - envelopeBox.top, viewport.height - 8 - envelopeBox.bottom));
  // Письмо поднимается, пока его нижний край не выйдет из кармана.
  const rise = letterBox.bottom - envelopeBox.top + 6;
  // Затем встаёт по центру и растёт, пока не закроет экран целиком (с учётом того, что конверт опустился).
  const cover = Math.max(viewport.width / letterBox.width, viewport.height / letterBox.height) * 1.04;
  const toCenter = {
    x: viewport.width / 2 - (letterBox.left + letterBox.width / 2),
    y: viewport.height / 2 - (letterBox.top + letterBox.height / 2) - lower,
  };
  const fall = viewport.height - sealBox.top + sealBox.height;

  const sealLeft = part('seal-left');
  const sealRight = part('seal-right');

  return (
    gsap
      .timeline({ defaults: { ease: 'power2.inOut' } })

      // Подпись гаснет сразу
      .to(part('caption'), { opacity: 0, duration: 0.25, ease: 'none' }, 0)

      // Печать: нажатие, трещина, половины расходятся и падают вместе с цветами и лентами.
      .to(part('seal-body'), { scale: 0.96, duration: T.crack, ease: 'power1.out' }, 0)
      .set(part('seal-crack'), { opacity: 1 }, T.crack)
      .set(part('seal-crack'), { opacity: 0 }, T.split + 0.05)
      .to(sealLeft, { x: -6, rotation: -6, transformOrigin: '30% 55%', duration: 0.18, ease: 'power2.out' }, T.split)
      .to(sealRight, { x: 6, rotation: 5, transformOrigin: '34% 55%', duration: 0.18, ease: 'power2.out' }, T.split)
      .to(sealLeft, { x: -40, y: fall, rotation: -50, duration: 0.65, ease: 'power2.in' }, T.fall)
      .to(sealRight, { x: 48, y: fall, rotation: 40, duration: 0.7, ease: 'power2.in' }, T.fall + 0.05)

      // Конверт опускается, клапан открывается. На середине поворота он виден с ребра: уходит под письмо.
      .to(envelope, { y: lower, duration: T.lowerDuration, ease: 'power2.inOut' }, T.lower)
      .to(flap, { rotationX: 180, duration: T.flapDuration, ease: 'power2.inOut' }, T.flap)
      .set(flap, { zIndex: 2 }, T.flap + T.flapDuration / 2)

      // Письмо выезжает вверх. Выйдя из кармана, оно оказывается поверх конверта.
      .to(letter, { y: -rise, duration: T.riseDuration }, T.rise)
      .set(letter, { zIndex: 8 }, T.zoom)

      // Письмо занимает экран, конверт уходит вниз.
      .to(letter, { x: toCenter.x, y: toCenter.y, scale: cover, duration: T.zoomDuration, ease: 'power3.inOut' }, T.zoom)
      .to(part('letter-detail'), { opacity: 0, duration: 0.3, ease: 'none' }, T.zoom + 0.05)
      .to(select('[data-envelope-body]'), { y: 28, opacity: 0, duration: 0.4, ease: 'power1.in' }, T.zoom)
      .to(flap, { opacity: 0, duration: 0.3, ease: 'none' }, T.zoom)

      // Экран теперь цвета бумаги, как и первый экран под ним: интро растворяется.
      .add(onReveal, T.reveal)
      .to(intro, { opacity: 0, duration: T.revealDuration, ease: 'power1.out' }, T.reveal)
      .add(onDone)
  );
}
