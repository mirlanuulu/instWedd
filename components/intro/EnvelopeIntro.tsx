'use client';

import { useEffect, useRef, useState } from 'react';
import { loadMotion } from '@/lib/motionLoader';
import { useIntro } from '@/components/providers/IntroProvider';
import { useInvite } from '@/components/providers/InviteProvider';
import { useLocale } from '@/components/providers/LocaleProvider';
import { useMusic } from '@/components/providers/MusicProvider';
import styles from './EnvelopeIntro.module.css';

/*
 * Конверт собран из одной фотографии (public/envelope), разрезанной на слои:
 *   inside      — внутренняя стенка, видна, когда клапан поднят;
 *   letter      — письмо с именами, лежит внутри;
 *   pocket      — передняя часть конверта (всё, кроме клапана);
 *   flap-front  — клапан, flap-back — его изнанка;
 *   seal        — сургуч с цветами и лентами, трескается на две половины.
 * Слои и вырезка лежат в системе координат исходного фото 768×1376.
 */
const ENVELOPE = '/envelope';

// Ломаная трещины по печати, в процентах от картинки seal (х, у)
const CRACK = '32% 0, 33% 36%, 30% 44%, 35% 52%, 31% 59%, 34% 67%, 32% 100%';

export function EnvelopeIntro() {
  const invite = useInvite();
  const { t, pick } = useLocale();
  const { phase, setPhase } = useIntro();
  const { start: startMusic } = useMusic();

  const root = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => setHydrated(true), []);

  // Размонтирование посреди сцены: таймлайн не должен доигрывать по удалённым узлам.
  const timeline = useRef<{ kill: () => void } | null>(null);
  useEffect(() => () => timeline.current?.kill(), []);

  async function open() {
    const intro = root.current;
    if (started.current || !intro) return;
    started.current = true;

    setPhase('opening');
    // Музыка стартует синхронно, внутри обработчика тапа: иначе браузер заблокирует звук.
    startMusic();

    // Без анимации: интро просто гаснет. Так же, если сцену проиграть не удалось.
    const fadeOut = () => {
      setPhase('opened');
      intro
        .animate({ opacity: [1, 0] }, { duration: 300, fill: 'forwards' })
        .finished.catch(() => {})
        .then(() => setFinished(true));
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return fadeOut();

    try {
      // Обычно чанк с GSAP уже загружен по простою или по самому этому касанию.
      const { playEnvelopeOpening } = await loadMotion();
      timeline.current = playEnvelopeOpening(intro, {
        onReveal: () => setPhase('opened'),
        onDone: () => setFinished(true),
      });
      if (!timeline.current) fadeOut();
    } catch {
      fadeOut();
    }
  }

  if (finished) return null;

  const [first, second] = invite.couple;

  return (
    <div ref={root} className={styles.intro} data-intro data-phase={phase}>
      <button
        type="button"
        className={styles.trigger}
        data-ready={hydrated && phase === 'sealed'}
        onClick={open}
      >
        <span className={styles.envelope} data-part="envelope" aria-hidden="true">
          <span className={styles.shadow} data-envelope-body />
          <img className={styles.inside} src={`${ENVELOPE}/inside.webp`} alt="" data-envelope-body />

          <span className={styles.letter} data-part="letter">
            <span className={styles.letterEdge} data-part="letter-detail" />
            <span className={styles.letterInner} data-part="letter-detail">
              <span className={`names ${styles.letterNames}`}>{pick(first.name)}</span>
              <span className={styles.letterAnd}>{t.hero.and}</span>
              <span className={`names ${styles.letterNames}`}>{pick(second.name)}</span>
            </span>
          </span>

          <img className={styles.pocket} src={`${ENVELOPE}/pocket.webp`} alt="" data-envelope-body />

          <span className={styles.flap} data-part="flap">
            <img className={`${styles.flapFace} ${styles.flapFront}`} src={`${ENVELOPE}/flap-front.webp`} alt="" />
            <img className={`${styles.flapFace} ${styles.flapBack}`} src={`${ENVELOPE}/flap-back.webp`} alt="" />
          </span>

          <span className={styles.seal} data-part="seal">
            <span className={styles.sealBody} data-part="seal-body">
              <img
                className={styles.sealHalf}
                style={{ clipPath: `polygon(0 0, ${CRACK}, 0 100%)` }}
                src={`${ENVELOPE}/seal.webp`}
                alt=""
                data-part="seal-left"
              />
              <img
                className={styles.sealHalf}
                style={{ clipPath: `polygon(${CRACK}, 100% 100%, 100% 0)` }}
                src={`${ENVELOPE}/seal.webp`}
                alt=""
                data-part="seal-right"
              />
              <svg className={styles.crack} data-part="seal-crack" viewBox="0 0 100 100" preserveAspectRatio="none">
                <polyline points="32,30 33,36 30,44 35,52 31,59 34,67 32,72" vectorEffect="non-scaling-stroke" />
              </svg>
            </span>
          </span>
        </span>

        {/* Имя кнопки для скринридера начинается с видимой подписи: так её находит и голосовое управление. */}
        <span className={styles.caption} data-part="caption">
          {t.intro.tap}
        </span>
        <span className="sr-only">. {t.intro.open}</span>
      </button>
    </div>
  );
}
