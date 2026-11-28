'use client';

import { useEffect, useRef, useState } from 'react';
import { useIntro } from '@/components/providers/IntroProvider';
import { useLocale } from '@/components/providers/LocaleProvider';
import { useMusic } from '@/components/providers/MusicProvider';
import type { DoorsScene } from './doors/doorsScene';
import styles from './DoorsIntro.module.css';

const READY_TIMEOUT = 8000;

/*
 * Интро: небесные двери в тонах приглашения. Касание — двери распахиваются,
 * камера входит в проём, и гость оказывается на первом экране приглашения.
 * 3D (three.js) грузится отдельным чанком после гидрации. Если WebGL недоступен
 * или включено «уменьшить движение», интро просто гаснет по касанию.
 */
export function DoorsIntro() {
  const { t } = useLocale();
  const { phase, setPhase } = useIntro();
  const { start: startMusic } = useMusic();

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<DoorsScene | null>(null);
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    let alive = true;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !canvas.current) {
      setReady(true);
      return;
    }
    import('./doors/doorsScene')
      .then(({ createDoorsScene }) => {
        if (!alive || !canvas.current) return;
        try {
          scene.current = createDoorsScene(canvas.current, {
            onReveal: () => setPhase('opened'),
            onDone: () => {
              // Сцена отыграла: WebGL-контекст и видеопамять освобождаются сразу,
              // а не когда-нибудь потом (компонент остаётся смонтированным).
              scene.current?.dispose();
              scene.current = null;
              setFinished(true);
            },
          });
          // Подпись «нажмите» — только когда шейдеры готовы и первый кадр нарисован.
          // Если браузер потерял WebGL посреди компиляции, гость всё равно не ждёт дольше READY_TIMEOUT.
          return Promise.race([scene.current.ready, new Promise((r) => setTimeout(r, READY_TIMEOUT))]);
        } catch {
          scene.current = null;
        }
      })
      .catch(() => {})
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [setPhase]);

  function open() {
    const intro = root.current;
    if (started.current || !intro || !ready) return;
    started.current = true;

    setPhase('opening');
    // Музыка стартует синхронно, внутри обработчика тапа: иначе браузер заблокирует звук.
    startMusic();

    if (scene.current) {
      scene.current.open();
      return;
    }
    // Без 3D: интро просто гаснет.
    setPhase('opened');
    intro
      .animate({ opacity: [1, 0] }, { duration: 400, fill: 'forwards' })
      .finished.catch(() => {})
      .then(() => setFinished(true));
  }

  if (finished) return null;

  return (
    <div ref={root} className={styles.intro} data-intro data-phase={phase}>
      <div className={styles.backdrop} aria-hidden="true" />
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
      <button type="button" className={styles.trigger} data-ready={ready && phase === 'sealed'} onClick={open}>
        {/* Имя кнопки для скринридера начинается с видимой подписи: так её находит и голосовое управление. */}
        <span className={styles.caption}>{t.intro.tap}</span>
        <span className="sr-only">. {t.intro.open}</span>
      </button>
    </div>
  );
}
