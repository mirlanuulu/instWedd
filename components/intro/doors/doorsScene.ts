import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * Двери «Небесный» в тонах приглашения: пудровые французские двери со стеклом,
 * шампань-металл, бабочки на филёнках и живые бабочки. Открытие — «Вход в зал»:
 * ручки дёргаются, створки распахиваются, камера проходит в проём, сцена растворяется.
 * Тайминги — секунды от касания.
 */
const T_REVEAL = 2.4; // камера в проёме: под сценой можно показывать страницу
const T_DONE = 3.8; // сцена полностью растворилась

const C = {
  door: 0xecd4d2, // пудровый, как бывший конверт
  metal: 0xe3cfa4, // шампань
  metalR: 0.24,
  acc: 0xd98d96, // бабочки на филёнке
  fly: [0xefbfc3, 0xd98d96, 0xf0d9b8, 0xffffff],
  floor: 0xf6efe4,
};

/*
 * Производительность. Сцена тяжёлая для видеокарты (лак с clearcoat, мягкие тени,
 * MSAA, полный экран), поэтому:
 * - шейдеры компилируются заранее и без блокировки (compileAsync), а подпись
 *   «нажмите» появляется только после первого готового кадра (ready);
 * - разрешение подстраивается под устройство: если кадр не успевает, плотность
 *   пикселей снижается (см. minRatio). На мощных устройствах картинка как была;
 * - пока «свет из зала» полностью прозрачен, он не рисуется;
 * - карта теней до касания обновляется через кадр (бабочки двигаются медленно,
 *   разницы не видно), во время открытия — каждый кадр;
 * - по окончании WebGL-контекст освобождается целиком.
 */
const MAX_RATIO = 2;
const SLOW_FRAME_MS = 24; // медленнее ~42 к/с — снижаем разрешение
const TARGET_FRAME_MS = 18; // к чему стремимся, с запасом до 60 к/с
const SAMPLE_MS = 450; // окно замера: на слабом устройстве гость не успеет нажать раньше
const SAMPLE_MIN_FRAMES = 6;

export interface DoorsScene {
  /** Шейдеры скомпилированы, первый кадр нарисован: можно звать гостя нажать. */
  ready: Promise<void>;
  open: () => void;
  dispose: () => void;
}

interface Callbacks {
  onReveal: () => void;
  onDone: () => void;
}

type Geo = THREE.BufferGeometry;
type Pt = [number, number];

export function createDoorsScene(canvas: HTMLCanvasElement, { onReveal, onDone }: Callbacks): DoorsScene {
  const R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  const dpr = window.devicePixelRatio || 1;
  let ratio = Math.min(dpr, MAX_RATIO);
  // Нижняя граница: на телефонах (dpr 2–3) — обычная плотность 1, на обычных
  // мониторах (dpr 1) — 0.75. Сцена пастельная и мягкая, такая разница почти не видна,
  // а слабой встроенной графике ноутбука это даёт вдвое больше кадров.
  const minRatio = Math.min(ratio, dpr > 1.5 ? 1 : 0.75);
  R.setPixelRatio(ratio);
  R.toneMapping = THREE.ACESFilmicToneMapping;
  R.shadowMap.enabled = true;
  R.shadowMap.type = THREE.PCFSoftShadowMap;
  R.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene();

  // Мягкое окружение для отражений металла и лака
  const pm = new THREE.PMREMGenerator(R);
  const envScene = new THREE.Scene();
  {
    const g = new THREE.SphereGeometry(10, 48, 24);
    const p = g.attributes.position!;
    const top = new THREE.Color(0xfffdf6),
      mid = new THREE.Color(0xe9d8c8),
      bot = new THREE.Color(0x9a7a68);
    const cols: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 10;
      const col = y > 0 ? mid.clone().lerp(top, y) : mid.clone().lerp(bot, -y);
      cols.push(col.r, col.g, col.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    envScene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    (
      [
        [0, 6, 6, 9, 3],
        [-6, 2, 4, 3, 6],
        [6, 1, 3, 3, 6],
        [0, -1, 8, 7, 2],
      ] as const
    ).forEach(([x, y, z, w, h]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6e8).multiplyScalar(2.8) }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    });
  }
  const envTex = pm.fromScene(envScene, 0.06).texture;
  scene.environment = envTex;

  const cam = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  const W = 1,
    H = 4.2,
    TH = 0.09,
    ZF = TH / 2;

  scene.add(new THREE.HemisphereLight(0xfff4ea, 0xc4a08a, 0.65));
  const key = new THREE.DirectionalLight(0xfff0e4, 2.9);
  key.position.set(-2.4, 3.6, 3.4);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -3.2, right: 3.2, top: 3.2, bottom: -3.2, near: 1, far: 15 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.015;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffe9dc, 0.45);
  fill.position.set(3, 1, 4);
  scene.add(fill);
  const back = new THREE.PointLight(0xffdcc0, 0, 7, 1.4);
  back.position.set(0, 0.4, -0.9);
  scene.add(back);

  /* ---------- геометрия ---------- */
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const NI = (g: Geo) => (g.index ? g.toNonIndexed() : g);
  const M4 = new THREE.Matrix4(),
    V3 = new THREE.Vector3(),
    S3 = new THREE.Vector3(),
    Q = new THREE.Quaternion(),
    EU = new THREE.Euler();
  const SPH = new THREE.SphereGeometry(1, 16, 12),
    SPHL = new THREE.SphereGeometry(1, 9, 7);
  const put = (list: Geo[], g: Geo, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => {
    M4.compose(V3.set(x, y, z), Q.setFromEuler(EU.set(rx, ry, rz, 'ZYX')), S3.set(sx, sy, sz));
    list.push(NI(g.clone().applyMatrix4(M4)));
  };
  const tube = (list: Geo[], pts: [number, number, number][], r: number) =>
    list.push(
      NI(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
          Math.max(16, pts.length * 10),
          r,
          6,
        ),
      ),
    );
  // зеркалим створку для правой стороны с исправлением порядка вершин
  function mirror(src: Geo) {
    const g = src.clone();
    g.scale(-1, 1, 1);
    for (const k in g.attributes) {
      const a = g.attributes[k] as THREE.BufferAttribute,
        n = a.itemSize,
        arr = a.array as Float32Array;
      for (let i = 0; i < a.count; i += 3)
        for (let j = 0; j < n; j++) {
          const t = arr[(i + 1) * n + j]!;
          arr[(i + 1) * n + j] = arr[(i + 2) * n + j]!;
          arr[(i + 2) * n + j] = t;
        }
    }
    return g;
  }
  const rect =
    (u0: number, u1: number, y0: number, y1: number) =>
    (d: number): Pt[] => [
      [u0 + d, y0 + d],
      [u1 - d, y0 + d],
      [u1 - d, y1 - d],
      [u0 + d, y1 - d],
    ];
  const U0 = 0.15,
    U1 = 0.87;
  const shape = (pts: Pt[]) => new THREE.Shape(pts.map(([u, y]) => new THREE.Vector2(u, y)));
  const frameShape = (o: (d: number) => Pt[], d0: number, d1: number) => {
    const sh = shape(o(d0));
    sh.holes.push(new THREE.Path(o(d1).map(([u, y]) => new THREE.Vector2(u, y))));
    return sh;
  };
  const ext = (sh: THREE.Shape, depth: number, bt: number, bs: number, seg: number, z: number) => {
    const g = new THREE.ExtrudeGeometry(sh, {
      depth,
      bevelEnabled: true,
      bevelThickness: bt,
      bevelSize: bs,
      bevelSegments: seg,
      curveSegments: 40,
    });
    g.translate(0, 0, z + bt);
    return NI(g);
  };
  const seg = (list: Geo[], x1: number, y1: number, x2: number, y2: number, w: number, z: number, dz = w) => {
    const L = Math.hypot(x2 - x1, y2 - y1);
    put(list, new THREE.BoxGeometry(1, 1, 1), (x1 + x2) / 2, (y1 + y2) / 2, z, 0, 0, Math.atan2(y2 - y1, x2 - x1), L, w, dz);
  };

  const wingShape = (sd: number) => {
    const s = new THREE.Shape(),
      X = (v: number) => v * sd;
    s.moveTo(0, 0.004);
    s.bezierCurveTo(X(0.02), 0.05, X(0.07), 0.062, X(0.077), 0.036);
    s.bezierCurveTo(X(0.08), 0.014, X(0.04), 0.004, X(0.008), 0);
    s.bezierCurveTo(X(0.042), -0.008, X(0.058), -0.032, X(0.046), -0.05);
    s.bezierCurveTo(X(0.034), -0.062, X(0.012), -0.042, 0, -0.006);
    return s;
  };
  const WING = [1, -1].map((sd) =>
    NI(
      new THREE.ExtrudeGeometry(wingShape(sd), {
        depth: 0.002,
        bevelEnabled: true,
        bevelThickness: 0.0015,
        bevelSize: 0.0015,
        bevelSegments: 2,
        curveSegments: 16,
      }),
    ),
  );
  function butterfly(B: { m: Geo[]; a: Geo[] }, x: number, y: number, z: number, k: number, rot = 0) {
    [1, -1].forEach((sd, i) => put(B.a, WING[i]!, x, y, z + 0.008 * k, 0, sd * 0.35, rot, k));
    put(B.m, SPH, x, y, z + 0.01 * k, 0, 0, rot, 0.006 * k, 0.042 * k, 0.006 * k);
    const c = Math.cos(rot),
      s = Math.sin(rot);
    (
      [
        [0.012, 0.05],
        [-0.012, 0.05],
      ] as const
    ).forEach(([dx, dy]) =>
      tube(
        B.m,
        [
          [x - 0.03 * k * s, y + 0.03 * k * c, z + 0.01 * k],
          [x + (dx * c - dy * s) * k, y + (dx * s + dy * c) * k, z + 0.014 * k],
        ],
        0.0012 * k,
      ),
    );
    for (let i = 0; i < 4; i++) {
      const px = (i < 2 ? 1 : -1) * 0.045,
        py = i % 2 ? -0.03 : 0.035;
      put(B.m, SPHL, x + (px * c - py * s) * k, y + (px * s + py * c) * k, z + 0.016 * k, 0, 0, 0, 0.0045 * k);
    }
  }
  function leverHandle(s: number) {
    const gs: Geo[] = [];
    const cyl = (r1: number, r2: number, h: number, n = 24) => new THREE.CylinderGeometry(r1, r2, h, n);
    const R90 = Math.PI / 2,
      x = s * 0.93,
      y = -0.3;
    const pl = new THREE.Shape();
    const w = 0.042,
      h = 0.2,
      r = 0.04;
    pl.moveTo(-w, -h + r);
    pl.absarc(0, -h + r, w, Math.PI, 0, false);
    pl.lineTo(w, h - r);
    pl.absarc(0, h - r, w, 0, Math.PI, false);
    pl.closePath();
    const pg = NI(
      new THREE.ExtrudeGeometry(pl, {
        depth: 0.006,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.006,
        bevelSegments: 3,
        curveSegments: 24,
      }),
    );
    pg.translate(x, y, ZF + 0.005);
    gs.push(pg);
    put(gs, cyl(0.018, 0.022, 0.03, 32), x, y + 0.07, ZF + 0.025, R90);
    put(gs, SPH, x, y + 0.07, ZF + 0.042, 0, 0, 0, 0.018, 0.018, 0.012);
    put(gs, cyl(0.011, 0.011, 0.17, 20), x - s * 0.085, y + 0.07, ZF + 0.05, 0, 0, R90);
    put(gs, SPH, x - s * 0.17, y + 0.07, ZF + 0.05, 0, 0, 0, 0.017, 0.015, 0.015);
    put(gs, SPH, x, y - 0.1, ZF + 0.016, 0, 0, 0, 0.012, 0.02, 0.004);
    return mergeGeometries(gs)!;
  }

  /* ---------- сборка створок ---------- */
  const world = new THREE.Group();
  scene.add(world);
  const leaves: { pivot: THREE.Group; s: number; hd: THREE.Mesh }[] = [];
  {
    const lac = new THREE.MeshPhysicalMaterial({
      color: C.door,
      roughness: 0.45,
      clearcoat: 0.45,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.6,
    });
    const metal = new THREE.MeshStandardMaterial({ color: C.metal, metalness: 1, roughness: C.metalR, envMapIntensity: 1.35 });
    const acc = new THREE.MeshPhysicalMaterial({
      color: C.acc,
      roughness: 0.5,
      sheen: 0.6,
      sheenColor: 0xffffff,
      clearcoat: 0.3,
      envMapIntensity: 0.6,
    });
    const leafO = rect(0, 0.998, -H / 2, H / 2);
    const glass = [rect(U0 + 0.01, U1 - 0.01, -0.36, 1.94)];
    const panelO = rect(U0, U1, -1.96, -0.56);
    const bodyShape = shape(leafO(0));
    glass.forEach((g) => bodyShape.holes.push(new THREE.Path(g(0).map(([u, y]) => new THREE.Vector2(u, y)))));
    const bodyG = NI(new THREE.ExtrudeGeometry(bodyShape, { depth: TH, bevelEnabled: false, curveSegments: 48 }));
    bodyG.translate(0, 0, -TH / 2);
    const B = { m: [] as Geo[], a: [] as Geo[] },
      wh: Geo[] = [],
      mun: Geo[] = [];
    B.m.push(ext(frameShape(leafO, 0.035, 0.044), 0.003, 0.004, 0.003, 3, ZF));
    wh.push(ext(shape(panelO(0.1)), 0.003, 0.016, 0.05, 8, ZF));
    B.m.push(ext(frameShape(panelO, 0.01, 0.03), 0.005, 0.008, 0.005, 4, ZF));
    B.m.push(ext(frameShape(panelO, 0.14, 0.148), 0.001, 0.003, 0.002, 3, ZF + 0.034));
    glass.forEach((g) => B.m.push(ext(frameShape(g, -0.022, 0), 0.006, 0.006, 0.004, 3, ZF)));
    seg(mun, 0.5, -0.36, 0.5, 1.94, 0.026, 0, TH * 0.7);
    [0.41, 1.17].forEach((y) => seg(mun, U0, y, U1, y, 0.026, 0, TH * 0.7));
    const zf = ZF + 0.035,
      u = 0.51,
      y = -1.26;
    butterfly(B, u + 0.02, y + 0.05, zf, 1.5, -0.25);
    butterfly(B, u - 0.17, y - 0.18, zf, 0.8, 0.4);
    butterfly(B, u + 0.18, y - 0.2, zf, 0.7, -0.5);
    for (let i = 0; i < 9; i++) put(B.m, SPHL, u - 0.2 + i * 0.05, y + 0.28 + Math.sin(i) * 0.03, zf + 0.004, 0, 0, 0, 0.005);
    const geo = {
      m: mergeGeometries(B.m)!,
      w: mergeGeometries(wh)!,
      a: mergeGeometries(B.a)!,
      b: bodyG,
      u: mergeGeometries(mun)!,
      gl: mergeGeometries(glass.map((g) => NI(new THREE.ShapeGeometry(shape(g(0)), 48))))!,
    };
    const glassM = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.16,
      roughness: 0.04,
      clearcoat: 1,
      envMapIntensity: 1.6,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    [1, -1].forEach((s) => {
      const pivot = new THREE.Group();
      pivot.position.x = -s * W;
      const add = (g: Geo, mat: THREE.Material, cast = true) => {
        const m = new THREE.Mesh(s > 0 ? g : mirror(g), mat);
        m.castShadow = cast;
        m.receiveShadow = true;
        pivot.add(m);
        return m;
      };
      add(geo.b, lac);
      add(geo.m, metal);
      add(geo.w, lac);
      add(geo.a, acc);
      add(geo.u, lac);
      add(geo.gl, glassM, false).renderOrder = 2;
      const hd = new THREE.Mesh(leverHandle(s), metal);
      hd.castShadow = true;
      pivot.add(hd);
      world.add(pivot);
      leaves.push({ pivot, s, hd });
    });
    const fl = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 8),
      new THREE.MeshPhysicalMaterial({ color: C.floor, roughness: 0.25, clearcoat: 0.6, envMapIntensity: 0.8 }),
    );
    fl.rotation.x = -Math.PI / 2;
    fl.position.set(0, -H / 2 - 0.001, 0);
    fl.receiveShadow = true;
    world.add(fl);
  }

  /* ---------- живые бабочки ---------- */
  const flies = (() => {
    const out: {
      g: THREE.Group;
      wl: THREE.Mesh;
      wr: THREE.Mesh;
      ph: number;
      cx: number;
      cy: number;
      cz: number;
      r: number;
      sp: number;
      dir: THREE.Vector3;
    }[] = [];
    const wg = [1, -1].map((sd) => new THREE.ShapeGeometry(wingShape(sd), 16));
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: C.fly[i % C.fly.length],
        roughness: 0.4,
        iridescence: 0.6,
        iridescenceIOR: 1.4,
        sheen: 0.5,
        side: THREE.DoubleSide,
        envMapIntensity: 0.9,
      });
      const g = new THREE.Group(),
        wl = new THREE.Mesh(wg[1], mat),
        wr = new THREE.Mesh(wg[0], mat);
      const body = new THREE.Mesh(SPH, new THREE.MeshStandardMaterial({ color: 0x7a6060, roughness: 0.5 }));
      body.scale.set(0.006, 0.04, 0.006);
      g.add(wl, wr, body);
      g.scale.setScalar(1.3 + Math.random() * 0.6);
      wl.castShadow = wr.castShadow = true;
      world.add(g);
      out.push({
        g,
        wl,
        wr,
        ph: Math.random() * 9,
        cx: (Math.random() - 0.5) * 1.6,
        cy: -1.4 + Math.random() * 3,
        cz: 0.25 + Math.random() * 0.5,
        r: 0.12 + Math.random() * 0.18,
        sp: 0.4 + Math.random() * 0.4,
        dir: new THREE.Vector3((Math.random() - 0.5) * 2, 0.8 + Math.random(), 0.6 + Math.random()).normalize(),
      });
    }
    return (t: number, tt: number) =>
      out.forEach((f) => {
        const a = t * f.sp + f.ph,
          fl = 0.25 + 1.05 * Math.abs(Math.sin(t * (11 + f.sp * 4) + f.ph));
        f.wl.rotation.y = fl;
        f.wr.rotation.y = -fl;
        const go = Math.max(0, tt - 0.5),
          k = go * go * 0.9;
        f.g.position.set(
          f.cx + Math.cos(a) * f.r + f.dir.x * k,
          f.cy + Math.sin(a * 1.3) * f.r * 0.6 + f.dir.y * k,
          f.cz + Math.sin(a * 0.7) * 0.08 + f.dir.z * k,
        );
        f.g.rotation.set(-0.5 + Math.sin(a) * 0.2, 0, Math.cos(a) * 0.5);
      });
  })();

  /* ---------- свет из зала ---------- */
  const radialTex = (stops: [number, string][]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 6),
    new THREE.MeshBasicMaterial({
      map: radialTex([
        [0, 'rgba(255,255,255,1)'],
        [0.35, 'rgba(255,248,238,.95)'],
        [0.7, 'rgba(252,236,226,.5)'],
        [1, 'rgba(252,236,226,0)'],
      ]),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  glow.position.set(0, 0.2, -1.1);
  scene.add(glow);

  /* ---------- камера ---------- */
  /*
   * Кадр. На телефоне в портрете двери заполняют экран, как задумано. На экранах
   * шире дверей (короткий телефон, браузер Instagram с панелями, планшет, ноутбук,
   * альбомная ориентация) раньше они растягивались по ширине и обрезались сверху
   * и снизу: видна была только середина со стеклом, а подпись ложилась на ручки.
   * Теперь обрезка по высоте не больше MAX_CROP, дальше двери целиком, по бокам фон.
   */
  const MAX_CROP = 0.08;
  let dist = 10,
    vw = 0,
    vh = 0;
  const fit = () => {
    const w = window.innerWidth,
      h = window.innerHeight;
    if (w === vw && h === vh) return;
    vw = w;
    vh = h;
    R.setSize(w, h, false);
    cam.aspect = w / h;
    const tn = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const byHeight = H / 2 / tn,
      byWidth = W / (tn * cam.aspect);
    dist = Math.min(byHeight, Math.max(byWidth, byHeight * (1 - MAX_CROP))) * 0.97 + ZF;
    cam.updateProjectionMatrix();
  };
  fit();
  // Панели браузера (особенно в Instagram) шлют resize пачкой: пересчитываем раз за кадр.
  let fitRaf = 0;
  const onResize = () => {
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(fit);
  };
  window.addEventListener('resize', onResize);

  /* ---------- анимация ---------- */
  const eo = (x: number) => 1 - (1 - x) ** 3,
    eio = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
    bell = (x: number) => Math.sin(Math.PI * clamp(x));

  const clock = new THREE.Clock();
  let t0: number | null = null;
  let revealed = false,
    done = false,
    disposed = false,
    raf = 0,
    frameNo = 0,
    opacity = '';

  /*
   * Подстройка разрешения. Копим время кадров; если в среднем медленно —
   * снижаем плотность пикселей. Цена кадра здесь почти целиком в пикселях
   * (∝ ratio²), поэтому шаг считается из замера: за 1–3 шага, пока гость
   * разглядывает двери. Если после снижения не стало быстрее, упираемся
   * не в видеокарту, а в ограничение частоты (режим энергосбережения на iPhone
   * держит 30 к/с): возвращаем прежнюю чёткость и больше не трогаем.
   */
  let last = 0,
    sum = 0,
    count = 0,
    skip = 5,
    tuning = true,
    prev: { ratio: number; avg: number } | null = null;
  const setRatio = (r: number) => {
    ratio = r;
    R.setPixelRatio(r);
    R.setSize(vw, vh, false);
    skip = 5; // пара кадров после смены буфера не показательна
    sum = count = 0;
  };
  const tune = (stamp: number, tt: number) => {
    const dt = last ? stamp - last : 0;
    last = stamp;
    // Ближе к концу открытия под сценой оживает страница: замер был бы нечестным.
    if (tt > 1.8) tuning = false;
    if (!tuning || !dt || dt > 250) return; // пауза вкладки или первый кадр
    if (skip > 0) return void skip--;
    sum += dt;
    if (++count < SAMPLE_MIN_FRAMES || sum < SAMPLE_MS) return;
    const avg = sum / count;
    sum = count = 0;
    if (prev && avg > prev.avg * 0.9) {
      // Снижение не помогло: дело не в пикселях.
      tuning = false;
      setRatio(prev.ratio);
      return;
    }
    if (avg <= SLOW_FRAME_MS || ratio <= minRatio) {
      tuning = false;
      return;
    }
    prev = { ratio, avg };
    const k = Math.min(0.9, Math.max(0.6, Math.sqrt(TARGET_FRAME_MS / avg)));
    setRatio(Math.max(minRatio, Math.round(ratio * k * 100) / 100));
  };

  const frame = (stamp: number) => {
    if (disposed) return;
    frameNo++;
    const now = clock.getElapsedTime();
    const tt = t0 === null ? -1 : now - t0;
    tune(stamp, tt);
    const pull = bell(tt / 0.55);
    const ang = 8 * eo(clamp((tt - 0.45) / 0.7)) + 68 * eio(clamp((tt - 1.2) / 2.2));
    const camK = eio(clamp((tt - 1.1) / 2.7));
    leaves.forEach(({ pivot, s, hd }) => {
      pivot.rotation.y = s * THREE.MathUtils.degToRad(ang);
      hd.position.z = 0.022 * pull;
      pivot.position.z = -0.006 * pull;
    });
    const lit = clamp((tt - 0.45) / 0.5);
    const glowOp = 0.7 * lit * (1 - clamp((tt - 3.3) / 0.8));
    (glow.material as THREE.MeshBasicMaterial).opacity = glowOp;
    // До касания свет полностью прозрачен: не тратим на него заливку всего проёма.
    glow.visible = glowOp > 0;
    back.intensity = 6 * lit;
    flies(now, tt);
    const zc = dist - (dist + 1.6) * camK;
    cam.position.set(Math.sin(now * 0.45) * 0.07, Math.cos(now * 0.33) * 0.05, zc);
    cam.lookAt(0, 0, Math.min(0, zc - 3));
    const op = String(1 - clamp((tt - 2.9) / 0.8));
    if (op !== opacity) canvas.style.opacity = opacity = op;
    R.shadowMap.needsUpdate = t0 !== null || frameNo % 2 === 1;
    R.render(scene, cam);

    if (t0 !== null && !revealed && tt > T_REVEAL) {
      revealed = true;
      onReveal();
    }
    if (t0 !== null && !done && tt > T_DONE) {
      done = true;
      onDone();
      return;
    }
    if (frameNo === 1) firstFrame();
    raf = requestAnimationFrame(frame);
  };

  /*
   * Раньше шейдеры компилировались прямо в первом кадре: страница замирала на 1–3 с,
   * причём подпись «нажмите» уже была видна, а касание не срабатывало.
   * Теперь компиляция идёт заранее (там, где браузер умеет, — в фоне),
   * и только после первого готового кадра двери зовут гостя.
   */
  let firstFrame = () => {};
  const firstFrameDrawn = new Promise<void>((resolve) => (firstFrame = resolve));
  const ready = R.compileAsync(scene, cam)
    .catch(() => {})
    .then(() => {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      return firstFrameDrawn;
    });

  return {
    ready,
    open() {
      if (t0 === null) t0 = clock.getElapsedTime();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      firstFrame();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(fitRaf);
      window.removeEventListener('resize', onResize);
      key.shadow.dispose();
      scene.traverse((n) => {
        const m = n as THREE.Mesh;
        m.geometry?.dispose();
        const mats = m.material ? ([] as THREE.Material[]).concat(m.material) : [];
        mats.forEach((mt) => {
          (mt as THREE.MeshBasicMaterial).map?.dispose();
          mt.dispose();
        });
      });
      envTex.dispose();
      pm.dispose();
      R.dispose();
      // Освободить видеопамять сразу, не дожидаясь сборщика мусора:
      // во встроенном браузере Instagram её мало, а впереди ещё вся страница.
      R.forceContextLoss();
    },
  };
}
