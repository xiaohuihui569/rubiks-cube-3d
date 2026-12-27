import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Face, Move, SetupMove, Suffix } from './notation';
import { parseFace, parseSuffix, parseTurn4, turn4FromLayer } from './notation';

export const FACE_COLORS: Record<Face, number> = {
  U: 0xffd53d,
  D: 0xf8fafc,
  L: 0xff7a2f,
  R: 0xe63946,
  F: 0x2ec46b,
  B: 0x2b7de9,
};

export const FACE_ORDER: Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

export type HighlightRule =
  | 'pending-white-edge'
  | 'pending-white-corner'
  | 'pending-middle-edge'
  | 'pending-yellow-edges'
  | 'pending-yellow-corners'
  | 'pending-top-corners'
  | 'pending-top-edges'
  | 'bottom-cross'
  | 'bottom-face'
  | 'middle-edges'
  | 'top-cross'
  | 'top-face'
  | 'top-corners'
  | 'top-edges';

interface Sticker {
  color: Face;
  localNormal: THREE.Vector3;
  mesh: THREE.Mesh;
  outline: THREE.Mesh;
}

interface Cubie {
  group: THREE.Group;
  home: THREE.Vector3;
  body: THREE.Mesh;
  stickers: Sticker[];
}

interface DragState {
  cubiePos: THREE.Vector3;
  face: Face;
  normalAxis: 'x' | 'y' | 'z';
  startX: number;
  startY: number;
  /** 4 阶拖拽时是否按住 Shift 走宽转（两层一起） */
  shift: boolean;
}

const FACE_NORMALS: Record<Face, THREE.Vector3> = {
  U: new THREE.Vector3(0, 1, 0),
  D: new THREE.Vector3(0, -1, 0),
  L: new THREE.Vector3(-1, 0, 0),
  R: new THREE.Vector3(1, 0, 0),
  F: new THREE.Vector3(0, 0, 1),
  B: new THREE.Vector3(0, 0, -1),
};

const FACE_TANGENTS: Record<Face, ['x' | 'y' | 'z', 'x' | 'y' | 'z']> = {
  U: ['z', 'x'], D: ['x', 'z'],
  R: ['y', 'z'], L: ['z', 'y'],
  F: ['x', 'y'], B: ['y', 'x'],
};

/** 支持的魔方阶数：三阶（默认）、二阶与四阶 */
export type CubeOrder = 2 | 3 | 4;

interface TurnCfg {
  axis: 'x' | 'y' | 'z';
  layer: number;
  sign: number;
}

/** 二阶坐标取 ±0.5、三阶取 ±1，转动层随阶数变化 */
function buildTurnConfig(order: CubeOrder): Record<Face, TurnCfg> {
  const layer = (order - 1) / 2;
  return {
    R: { axis: 'x', layer, sign: -1 },
    L: { axis: 'x', layer: -layer, sign: 1 },
    U: { axis: 'y', layer, sign: -1 },
    D: { axis: 'y', layer: -layer, sign: 1 },
    F: { axis: 'z', layer, sign: -1 },
    B: { axis: 'z', layer: -layer, sign: 1 },
  };
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function makeStickerTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const r = 22;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeOutlineTexture(color: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  // 只画边框，不铺半透明填充，保留贴纸原本颜色
  const m = 8;
  const r = 20;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(m + r, m);
    ctx.lineTo(size - m - r, m);
    ctx.quadraticCurveTo(size - m, m, size - m, m + r);
    ctx.lineTo(size - m, size - m - r);
    ctx.quadraticCurveTo(size - m, size - m, size - m - r, size - m);
    ctx.lineTo(m + r, size - m);
    ctx.quadraticCurveTo(m, size - m, m, size - m - r);
    ctx.lineTo(m, m + r);
    ctx.quadraticCurveTo(m, m, m + r, m);
    ctx.closePath();
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // 纯实心亮边框，不加任何光晕
  ctx.strokeStyle = color;
  ctx.lineWidth = 17;
  trace();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type MarkColor = 'blue' | 'red' | 'green' | 'purple';

/** 标记边框颜色：蓝=已成型/成果，红=缺的空位，绿=缺的色块当前位置，紫=红绿重合（同一块既缺位又占错） */
const MARK_COLORS: Record<MarkColor, string> = {
  blue: '#2f8bff',
  red: '#ff4040',
  green: '#25d366',
  purple: '#b45cff',
};

function snapQuaternion(q: THREE.Quaternion): void {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
  const e = m.elements;
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      const idx = col * 4 + row;
      const v = e[idx];
      e[idx] = Math.abs(v) < 0.5 ? 0 : Math.sign(v);
    }
  }
  q.setFromRotationMatrix(m).normalize();
}

export class Cube3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly order: CubeOrder;

  /** 魔方中心坐标：三阶 = 1，二阶 = 0.5，用于坐标与行列换算 */
  private readonly offset: number;
  /** 二阶体积更小，镜头按比例拉近 */
  private readonly viewScale: number;
  private readonly turnCfg: Record<Face, TurnCfg>;

  private cubies: Cubie[] = [];
  private stickerMeshes: THREE.Mesh[] = [];
  private stickerMats = {} as Record<Face, THREE.MeshStandardMaterial>;
  /** 被标记的贴纸提亮（自发光的本色），其余色块降调 */
  private highlightMats = {} as Record<Face, THREE.MeshStandardMaterial>;
  private dimMats = {} as Record<Face, THREE.MeshStandardMaterial>;
  private bodyMat = new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.55, metalness: 0.08 });
  /** 四种标记边框：蓝=已成型/成果，红=缺的空位，绿=缺的色块当前位置，紫=红绿重合 */
  private outlineMats: Record<MarkColor, THREE.MeshBasicMaterial> = {
    blue: new THREE.MeshBasicMaterial({
      map: makeOutlineTexture(MARK_COLORS.blue), transparent: true, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide,
    }),
    red: new THREE.MeshBasicMaterial({
      map: makeOutlineTexture(MARK_COLORS.red), transparent: true, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide,
    }),
    green: new THREE.MeshBasicMaterial({
      map: makeOutlineTexture(MARK_COLORS.green), transparent: true, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide,
    }),
    purple: new THREE.MeshBasicMaterial({
      map: makeOutlineTexture(MARK_COLORS.purple), transparent: true, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide,
    }),
  };
  private pinned = new Map<Sticker, MarkColor>();
  private initialMarks = new Map<Sticker, MarkColor>();
  private marksActive = false;
  private focusSeq = 0;
  private stickerTexture = makeStickerTexture();
  private queue: Promise<void> = Promise.resolve();
  private animating = false;
  private speed = 1;
  private autoRotate = false;
  private rafId = 0;
  private drag: DragState | null = null;
  private raycaster = new THREE.Raycaster();
  onLayerTurn?: (move: Move | string) => void;

  constructor(private container: HTMLElement, opts: { order?: CubeOrder } = {}) {
    this.order = opts.order ?? 3;
    this.offset = (this.order - 1) / 2;
    this.viewScale = this.order === 2 ? 0.7 : 1;
    this.turnCfg = buildTurnConfig(this.order);

    const w = container.clientWidth || 640;
    const h = container.clientHeight || 640;
    const vs = this.viewScale;
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 100);
    this.camera.position.set(5.3 * vs, 4.6 * vs, 5.8 * vs);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 5.5 * vs;
    this.controls.maxDistance = 14 * vs;
    this.controls.autoRotateSpeed = 1.8;
    this.controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.renderer.domElement.style.cursor = 'grab';
    this.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    this.bindPointerTurn();

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(6, 9, 7);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdbeafe, 0.4);
    fill.position.set(-7, -3, -5);
    this.scene.add(fill);

    this.buildCube();
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.startLoop();
    window.addEventListener('resize', this.onResize);
  }

  /** 把旋转后的坐标吸附回本阶魔方的格点（三阶整数、二阶半整数） */
  private snap(v: number): number {
    return Math.round(v - this.offset) + this.offset;
  }

  private layerMatches(coord: number, layer: number): boolean {
    return Math.abs(this.snap(coord) - layer) < 0.26;
  }

  /** 4 阶：判断贴纸坐标是否落在指定层（layer 可为 ±1.5 外层 / ±0.5 内层） */
  private layerHits(coord: number, layer: number): boolean {
    return Math.abs(coord - layer) < 0.26;
  }

  private buildCube(): void {
    const n = this.order;
    const bodyGeo = new RoundedBoxGeometry(0.96, 0.96, 0.96, 3, 0.09);
    const stickerGeo = new THREE.PlaneGeometry(0.78, 0.78);
    for (const face of FACE_ORDER) {
      const common = {
        color: FACE_COLORS[face],
        map: this.stickerTexture,
        alphaTest: 0.5,
        roughness: 0.32,
        metalness: 0.02,
      };
      this.stickerMats[face] = new THREE.MeshStandardMaterial(common);
      this.highlightMats[face] = new THREE.MeshStandardMaterial({
        ...common,
        emissive: new THREE.Color(FACE_COLORS[face]),
        emissiveIntensity: 0.55,
      });
      this.dimMats[face] = new THREE.MeshStandardMaterial({
        ...common,
        color: new THREE.Color(FACE_COLORS[face]).multiplyScalar(0.5),
      });
    }
    const outlineGeo = new THREE.PlaneGeometry(0.84, 0.84);

    for (let xi = 0; xi < n; xi++) {
      for (let yi = 0; yi < n; yi++) {
        for (let zi = 0; zi < n; zi++) {
          // 奇数阶去掉正中心（三阶的中心块不可见）
          if (n === 3 && xi === 1 && yi === 1 && zi === 1) continue;
          const x = xi - this.offset;
          const y = yi - this.offset;
          const z = zi - this.offset;
          const group = new THREE.Group();
          group.position.set(x, y, z);
          const body = new THREE.Mesh(bodyGeo, this.bodyMat);
          group.add(body);
          const cubie: Cubie = { group, home: new THREE.Vector3(x, y, z), body, stickers: [] };
          for (const face of FACE_ORDER) {
            const onFace =
              (face === 'R' && xi === n - 1) || (face === 'L' && xi === 0) ||
              (face === 'U' && yi === n - 1) || (face === 'D' && yi === 0) ||
              (face === 'F' && zi === n - 1) || (face === 'B' && zi === 0);
            if (!onFace) continue;
            const normal = FACE_NORMALS[face];
            const mesh = new THREE.Mesh(stickerGeo, this.stickerMats[face]);
            mesh.position.copy(normal).multiplyScalar(0.482);
            mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
            mesh.userData.cubie = cubie;
            const outline = new THREE.Mesh(outlineGeo, this.outlineMats.blue);
            outline.position.z = 0.012;
            outline.visible = false;
            outline.renderOrder = 20;
            mesh.add(outline);
            group.add(mesh);
            this.stickerMeshes.push(mesh);
            cubie.stickers.push({ color: face, localNormal: normal.clone(), mesh, outline });
          }
          this.scene.add(group);
          this.cubies.push(cubie);
        }
      }
    }
  }

  private buildMatcher(rule: HighlightRule): (c: Cubie, s: Sticker) => boolean {
    const v = new THREE.Vector3();
    return (c, s) => {
      const pos = c.group.position;
      const px = Math.round(pos.x);
      const py = Math.round(pos.y);
      const pz = Math.round(pos.z);
      const edge = c.stickers.length === 2;
      const corner = c.stickers.length === 3;
      const has = (color: Face) => c.stickers.some((k) => k.color === color);
      const normalIs = (k: Sticker, x: number, y: number, z: number) => {
        v.copy(k.localNormal).applyQuaternion(c.group.quaternion);
        return Math.round(v.x) === x && Math.round(v.y) === y && Math.round(v.z) === z;
      };
      const stickerFaces = (color: Face, x: number, y: number, z: number) => {
        const k = c.stickers.find((t) => t.color === color);
        return !!k && normalIs(k, x, y, z);
      };
      const atHome =
        px === Math.round(c.home.x) && py === Math.round(c.home.y) && pz === Math.round(c.home.z);
      const onBottom = normalIs(s, 0, -1, 0) && py === -1;
      const onTop = normalIs(s, 0, 1, 0) && py === 1;
      const inCrossSlot = (px === 0 && pz === 0) || Math.abs(px) + Math.abs(pz) === 1;
      switch (rule) {
        case 'bottom-cross': return onBottom && inCrossSlot;
        case 'bottom-face': return onBottom;
        case 'middle-edges': return edge && py === 0;
        case 'top-cross': return onTop && inCrossSlot;
        case 'top-face': return onTop;
        case 'top-corners': return corner && py === 1;
        case 'top-edges': return edge && py === 1;
        // 待拼目标：只高亮那一张“还没到位”的贴纸（单面），不再整块所有面一起亮
        case 'pending-white-edge':
          return s.color === 'D' && edge && has('D') && !(atHome && stickerFaces('D', 0, -1, 0));
        case 'pending-white-corner':
          return s.color === 'D' && corner && has('D') && !(atHome && stickerFaces('D', 0, -1, 0));
        case 'pending-middle-edge':
          // 目标棱在顶层：高亮朝向侧面的那一面（朝上的那面不亮）
          return edge && !has('U') && !has('D') && py === 1 && !normalIs(s, 0, 1, 0);
        case 'pending-yellow-edges':
          return s.color === 'U' && edge && has('U') && !stickerFaces('U', 0, 1, 0);
        case 'pending-yellow-corners':
          return s.color === 'U' && corner && has('U') && !stickerFaces('U', 0, 1, 0);
        case 'pending-top-corners':
          // 顶层角轮换：绿色标出占着位置但要移走的错角（它的侧面贴纸）
          return s.color !== 'U' && corner && has('U') && !atHome;
        case 'pending-top-edges':
          // 顶层棱轮换：绿色标出占着位置但要移走的错棱（它的侧面贴纸）
          return s.color !== 'U' && edge && has('U') && !atHome;
      }
    };
  }

  private paintSticker(s: Sticker, color: MarkColor | null): void {
    if (color) {
      // 被标记的面提亮，边框用实心亮色
      s.mesh.material = this.highlightMats[s.color];
      s.outline.material = this.outlineMats[color];
      s.outline.visible = true;
    } else {
      s.mesh.material = this.marksActive ? this.dimMats[s.color] : this.stickerMats[s.color];
      s.outline.visible = false;
    }
  }

  /** 按当前状态实时高亮成果（亮蓝边框 + 提亮贴纸） */
  highlightRule(rule: HighlightRule): void {
    this.pinned.clear();
    this.marksActive = true;
    const match = this.buildMatcher(rule);
    for (const c of this.cubies) {
      for (const s of c.stickers) this.paintSticker(s, match(c, s) ? 'blue' : null);
    }
  }

  /** 展示初始局面：蓝=已成型，红=缺的空位，绿=还差的色块现在在哪，紫=同一块红绿重合 */
  captureInitialMarks(pendingRule: HighlightRule, resultRule: HighlightRule): void {
    this.pinned.clear();
    this.initialMarks.clear();
    this.marksActive = true;
    const pendingMatch = this.buildMatcher(pendingRule);
    const resultMatch = this.buildMatcher(resultRule);
    // 顶层角/棱轮换：整块标记，已归位整块蓝，缺位又占错的重合块整块紫
    const permTop = resultRule === 'top-corners' || resultRule === 'top-edges';
    const v = new THREE.Vector3();
    for (const c of this.cubies) {
      const atHome =
        Math.round(c.group.position.x) === Math.round(c.home.x) &&
        Math.round(c.group.position.y) === Math.round(c.home.y) &&
        Math.round(c.group.position.z) === Math.round(c.home.z);
      const edge = c.stickers.length === 2;
      const corner = c.stickers.length === 3;
      const py = Math.round(c.group.position.y);
      if (permTop) {
        const topBlock = (resultRule === 'top-corners' ? corner : edge) && py === 1;
        if (!topBlock) continue;
        let correct = atHome;
        if (correct) {
          for (const s of c.stickers) {
            v.copy(s.localNormal).applyQuaternion(c.group.quaternion);
            const n = FACE_NORMALS[s.color];
            if (Math.round(v.x) !== n.x || Math.round(v.y) !== n.y || Math.round(v.z) !== n.z) {
              correct = false;
              break;
            }
          }
        }
        for (const s of c.stickers) {
          if (correct) {
            this.initialMarks.set(s, 'blue');
          } else {
            this.initialMarks.set(s, 'purple');
            this.pinned.set(s, 'purple');
          }
        }
        continue;
      }
      for (const s of c.stickers) {
        if (pendingMatch(c, s)) {
          this.pinned.set(s, 'green');
          this.initialMarks.set(s, 'green');
          continue;
        }
        if (!resultMatch(c, s)) continue;
        let correct: boolean;
        if (resultRule === 'bottom-cross' || resultRule === 'bottom-face') {
          correct = s.color === 'D';
        } else if (resultRule === 'top-cross' || resultRule === 'top-face') {
          correct = s.color === 'U';
        } else {
          v.copy(s.localNormal).applyQuaternion(c.group.quaternion);
          const n = FACE_NORMALS[s.color];
          const oriented =
            Math.round(v.x) === n.x && Math.round(v.y) === n.y && Math.round(v.z) === n.z;
          correct = atHome && oriented;
        }
        this.initialMarks.set(s, correct ? 'blue' : 'red');
      }
      // 同一块上既有红（缺的空位）又有绿（缺的色块所在位置）→ 整块改标紫色
      const marks = new Set<MarkColor>();
      for (const s of c.stickers) {
        const m = this.initialMarks.get(s);
        if (m) marks.add(m);
      }
      if (marks.has('red') && marks.has('green')) {
        for (const s of c.stickers) {
          this.initialMarks.set(s, 'purple');
          this.pinned.set(s, 'purple');
        }
      }
    }
    this.applyInitialMarks();
  }

  applyInitialMarks(): void {
    for (const c of this.cubies) {
      for (const s of c.stickers) this.paintSticker(s, this.initialMarks.get(s) ?? null);
    }
  }

  /** 把演示开始时“还差的块”锁定下来，转动过程中标记跟着这些块走 */
  captureHighlight(rule: HighlightRule): void {
    this.pinned.clear();
    this.marksActive = true;
    const match = this.buildMatcher(rule);
    for (const c of this.cubies) {
      for (const s of c.stickers) {
        if (match(c, s)) this.pinned.set(s, 'green');
      }
    }
    this.applyPinnedHighlight();
  }

  applyPinnedHighlight(): void {
    for (const c of this.cubies) {
      for (const s of c.stickers) this.paintSticker(s, this.pinned.get(s) ?? null);
    }
  }

  clearHighlight(): void {
    this.pinned.clear();
    this.initialMarks.clear();
    this.marksActive = false;
    for (const c of this.cubies) {
      for (const s of c.stickers) this.paintSticker(s, null);
    }
  }

  private bindPointerTurn(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const hit = this.pickSticker(e.clientX, e.clientY);
      if (!hit) return;
      const mesh = hit.object as THREE.Mesh;
      const cubie = mesh.userData.cubie as Cubie;
      const normal = new THREE.Vector3(0, 0, 1)
        .applyQuaternion(mesh.getWorldQuaternion(new THREE.Quaternion()));
      normal.set(Math.round(normal.x), Math.round(normal.y), Math.round(normal.z));
      const face = (Object.keys(FACE_NORMALS) as Face[]).find(
        (f) => FACE_NORMALS[f].equals(normal),
      )!;
      const normalAxis: 'x' | 'y' | 'z' =
        Math.abs(normal.x) > 0.5 ? 'x' : Math.abs(normal.y) > 0.5 ? 'y' : 'z';
      const pos = cubie.group.position;
      this.drag = {
        cubiePos: new THREE.Vector3(this.snap(pos.x), this.snap(pos.y), this.snap(pos.z)),
        face,
        normalAxis,
        startX: e.clientX,
        startY: e.clientY,
        shift: e.shiftKey,
      };
      el.setPointerCapture(e.pointerId);
      el.style.cursor = 'grabbing';
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.startX;
      const dy = e.clientY - this.drag.startY;
      if (Math.hypot(dx, dy) < 16) return;
      const move = this.resolveDragMove(this.drag, dx, dy);
      this.drag = null;
      el.style.cursor = 'grab';
      if (move) this.onLayerTurn?.(move);
    });
    const end = () => {
      this.drag = null;
      el.style.cursor = 'grab';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private pickSticker(clientX: number, clientY: number): THREE.Intersection | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.intersectObjects(this.stickerMeshes, false)[0] ?? null;
  }

  private resolveDragMove(drag: DragState, dx: number, dy: number): Move | string | null {
    if (this.order === 4) return this.resolveDragMove4(drag, dx, dy);
    const dragVec = new THREE.Vector2(dx, dy).normalize();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const project = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      return new THREE.Vector2((v.x * 0.5 + 0.5) * rect.width, (-v.y * 0.5 + 0.5) * rect.height);
    };
    const p0 = project(drag.cubiePos);
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    const axisVecs: Record<'x' | 'y' | 'z', THREE.Vector3> = {
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    };
    // 面中心块：自身在旋转轴上，改按拖动方向决定整面顺/逆时针
    const [t1, t2] = FACE_TANGENTS[drag.face];
    if (Math.abs(drag.cubiePos[t1]) < 0.25 && Math.abs(drag.cubiePos[t2]) < 0.25) {
      const s1 = project(drag.cubiePos.clone().add(axisVecs[t1])).sub(p0);
      const s2 = project(drag.cubiePos.clone().add(axisVecs[t2])).sub(p0);
      const det = s1.x * s2.y - s1.y * s2.x;
      if (Math.abs(det) < 1e-6) return null;
      const u = (dx * s2.y - dy * s2.x) / det;
      const v = (s1.x * dy - s1.y * dx) / det;
      const layer = this.snap(drag.cubiePos[drag.normalAxis]);
      return this.moveFromTurn(drag.normalAxis, layer, u + v >= 0 ? 1 : -1);
    }
    let best: { score: number; axis: 'x' | 'y' | 'z'; layer: number } | null = null;
    for (const axis of axes) {
      // 排除所抓贴纸所在面的法线轴：避免在棱/角上把“滑动整行”误判成“原地转整面”
      if (axis === drag.normalAxis) continue;
      const layer = this.snap(drag.cubiePos[axis]);
      if (Math.abs(layer) < 0.25) continue;
      // 绕 +轴正向旋转时，该块在屏幕上的瞬时移动方向
      const velocity = new THREE.Vector3().crossVectors(axisVecs[axis], drag.cubiePos);
      if (velocity.lengthSq() < 1e-6) continue;
      const dir = project(drag.cubiePos.clone().addScaledVector(velocity, 0.4)).sub(p0);
      if (dir.lengthSq() < 1e-6) continue;
      const score = dragVec.dot(dir.normalize());
      if (!best || Math.abs(score) > Math.abs(best.score)) best = { score, axis, layer };
    }
    if (!best || Math.abs(best.score) < 0.3) return null;
    return this.moveFromTurn(best.axis, best.layer, Math.sign(best.score));
  }

  private moveFromTurn(axis: 'x' | 'y' | 'z', layer: number, angleSign: number): Move {
    const face = (Object.keys(this.turnCfg) as Face[]).find(
      (f) => this.turnCfg[f].axis === axis && Math.abs(this.turnCfg[f].layer - layer) < 0.26,
    )!;
    return (angleSign === this.turnCfg[face].sign ? face : `${face}'`) as Move;
  }

  /**
   * 四阶拖拽：只转手指抓住的那一层（外层或中间层），方向按拖动方向在该层上的位移投影判定。
   * 按住 Shift 拖外层/内层时带上相邻的层一起转（宽转）；不按住时 4 个层位都可以单独转。
   */
  private resolveDragMove4(drag: DragState, dx: number, dy: number): string | null {
    const dragVec = new THREE.Vector2(dx, dy).normalize();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const project = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      return new THREE.Vector2((v.x * 0.5 + 0.5) * rect.width, (-v.y * 0.5 + 0.5) * rect.height);
    };
    const p0 = project(drag.cubiePos);
    const axisVecs: Record<'x' | 'y' | 'z', THREE.Vector3> = {
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    };
    // 面内两个切片轴：选定转哪一层，排除所抓贴纸的法线轴（避免误判成原地转所抓那面）
    const candidates: Array<'x' | 'y' | 'z'> = (['x', 'y', 'z'] as const).filter(
      (axis) => axis !== drag.normalAxis,
    );
    let best: { score: number; axis: 'x' | 'y' | 'z'; layer: number } | null = null;
    for (const axis of candidates) {
      const layer = drag.cubiePos[axis];
      // 绕 +轴正向旋转时，该块在屏幕上的瞬时移动方向
      const velocity = new THREE.Vector3().crossVectors(axisVecs[axis], drag.cubiePos);
      if (velocity.lengthSq() < 1e-6) continue;
      const dir = project(drag.cubiePos.clone().addScaledVector(velocity, 0.4)).sub(p0);
      if (dir.lengthSq() < 1e-6) continue;
      const score = dragVec.dot(dir.normalize());
      if (!best || Math.abs(score) > Math.abs(best.score)) best = { score, axis, layer };
    }
    if (!best || Math.abs(best.score) < 0.25) return null;
    const wide = drag.shift;
    return turn4FromLayer(best.axis, best.layer, Math.sign(best.score), wide);
  }

  private startLoop(): void {
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      this.controls.autoRotate = this.autoRotate && !this.animating;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }

  /** 容器尺寸变化后重新适配（演示层的独立画布用） */
  resize(): void {
    this.onResize();
  }

  private onResize = (): void => {
    const w = this.container.clientWidth || 640;
    const h = this.container.clientHeight || 640;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  setSpeed(speed: number): void {
    this.speed = Math.max(0.4, Math.min(2.5, speed));
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
  }

  resetView(): void {
    const vs = this.viewScale;
    this.camera.position.set(5.3 * vs, 4.6 * vs, 5.8 * vs);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  getCameraPosition(): number[] {
    return this.camera.position.toArray();
  }

  setCameraPosition(pos: number[]): void {
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  /** 演示时把镜头平滑转到目标面正面，便于观察；同一目标已到位时不重复转 */
  async focusFace(face: Face, shouldAbort?: () => boolean): Promise<void> {
    const vs = this.viewScale;
    const p = (x: number, y: number, z: number): [number, number, number] => [x * vs, y * vs, z * vs];
    const targets: Record<Face, [number, number, number]> = {
      U: p(2.8, 8.6, 3.6),
      D: p(2.8, -8.6, 3.6),
      F: p(2.8, 3.2, 8.6),
      B: p(-2.8, 3.2, -8.6),
      R: p(8.6, 3.2, -2.8),
      L: p(-8.6, 3.2, 2.8),
    };
    const to = new THREE.Vector3(...targets[face]);
    const from = this.camera.position.clone();
    if (from.distanceTo(to) < 0.08) return;
    const seq = ++this.focusSeq;
    const aborted = () => seq !== this.focusSeq || !!shouldAbort?.();
    const r0 = Math.max(0.01, from.length());
    const r1 = to.length();
    const theta0 = Math.atan2(from.x, from.z);
    const phi0 = Math.acos(THREE.MathUtils.clamp(from.y / r0, -1, 1));
    const theta1 = Math.atan2(to.x, to.z);
    const phi1 = Math.acos(THREE.MathUtils.clamp(to.y / r1, -1, 1));
    let dTheta = theta1 - theta0;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    const duration = 360;
    await new Promise<void>((resolve) => {
      const start = performance.now();
      const step = (now: number) => {
        if (aborted()) { resolve(); return; }
        const t = Math.min(1, (now - start) / duration);
        const e = easeInOutQuad(t);
        const theta = theta0 + dTheta * e;
        const phi = phi0 + (phi1 - phi0) * e;
        const r = r0 + (r1 - r0) * e;
        this.camera.position.set(
          r * Math.sin(phi) * Math.sin(theta),
          r * Math.cos(phi),
          r * Math.sin(phi) * Math.cos(theta),
        );
        this.camera.lookAt(this.controls.target);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  get isBusy(): boolean {
    return this.animating;
  }

  reset(): void {
    for (const c of this.cubies) {
      c.group.position.copy(c.home);
      c.group.quaternion.identity();
    }
    this.queue = Promise.resolve();
  }

  /** 瞬间应用一串转动，用于直接摆出教程的练习局面（无动画） */
  applyInstant(moves: SetupMove[]): void {
    for (const move of moves) {
      const isMiddle = move === 'E2';
      const cfg = isMiddle
        ? { axis: 'y' as const, layer: 0, sign: 1 }
        : this.turnCfg[parseFace(move)];
      const suffix = isMiddle ? '2' : parseSuffix(move);
      const quarter = suffix === '2' ? Math.PI : Math.PI / 2;
      const angle = isMiddle ? Math.PI : cfg.sign * quarter * (suffix === "'" ? -1 : 1);
      const pivot = new THREE.Group();
      this.scene.add(pivot);
      const selected = this.cubies.filter((c) => this.layerMatches(c.group.position[cfg.axis], cfg.layer));
      for (const c of selected) pivot.attach(c.group);
      pivot.rotation[cfg.axis] = angle;
      pivot.updateMatrixWorld(true);
      for (const c of selected) {
        this.scene.attach(c.group);
        c.group.position.set(this.snap(c.group.position.x), this.snap(c.group.position.y), this.snap(c.group.position.z));
        snapQuaternion(c.group.quaternion);
      }
      this.scene.remove(pivot);
    }
  }

  enqueue(moves: Array<Move | string>, onMoveStart?: (move: string, index: number) => void): Promise<void> {
    let p = this.queue;
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      p = p.then(async () => {
        onMoveStart?.(move, i);
        await this.turn(move);
      });
    }
    this.queue = p.catch(() => undefined);
    return this.queue;
  }

  async turn(move: Move | string, opts?: { slow?: boolean }): Promise<void> {
    const is4 = this.order === 4;
    let axis: 'x' | 'y' | 'z';
    let layers: number[];
    let angle: number;
    let suffix: Suffix;
    let duration: number;
    if (is4) {
      const spec = parseTurn4(move);
      axis = spec.axis;
      layers = spec.layers;
      angle = spec.angle;
      suffix = move.endsWith('2') ? '2' : move.endsWith("'") ? "'" : '';
      duration = Math.max(90, (spec.layers.length > 1 ? 320 : 240) / this.speed) * (suffix === '2' ? 1.25 : 1);
    } else {
      const face = parseFace(move as Move);
      suffix = parseSuffix(move as Move);
      const cfg = this.turnCfg[face];
      axis = cfg.axis;
      layers = [cfg.layer];
      const quarter = suffix === '2' ? Math.PI : Math.PI / 2;
      angle = cfg.sign * quarter * (suffix === "'" ? -1 : 1);
      duration = opts?.slow
        ? (suffix === '2' ? 1300 : 900)
        : Math.max(90, (suffix === '2' ? 300 : 220) / this.speed);
    }

    const pivot = new THREE.Group();
    this.scene.add(pivot);
    const selected = this.cubies.filter((c) =>
      is4
        ? layers.some((l) => this.layerHits(c.group.position[axis], l))
        : this.layerMatches(c.group.position[axis], layers[0]),
    );
    for (const c of selected) pivot.attach(c.group);

    this.animating = true;
    try {
      await new Promise<void>((resolve) => {
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          pivot.rotation[axis] = angle * easeInOutQuad(t);
          if (t < 1) {
            requestAnimationFrame(step);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(step);
      });
    } finally {
      for (const c of selected) {
        this.scene.attach(c.group);
        c.group.position.set(this.snap(c.group.position.x), this.snap(c.group.position.y), this.snap(c.group.position.z));
        snapQuaternion(c.group.quaternion);
      }
      this.scene.remove(pivot);
      this.animating = false;
    }
  }

  /** 导出面贴，顺序 U R F D L B，每面正视图从上到下、从左到右；三阶 54 个、二阶 24 个。 */
  getFacelets(): string {
    const n = this.order;
    const off = this.offset;
    const out = new Array<string>(6 * n * n).fill('');
    for (const c of this.cubies) {
      const pos = c.group.position;
      const x = Math.round(pos.x * 2) / 2;
      const y = Math.round(pos.y * 2) / 2;
      const z = Math.round(pos.z * 2) / 2;
      for (const s of c.stickers) {
        const nrm = s.localNormal.clone().applyQuaternion(c.group.quaternion);
        const nx = Math.round(nrm.x);
        const ny = Math.round(nrm.y);
        const nz = Math.round(nrm.z);
        let face: Face;
        let row = 0;
        let col = 0;
        if (ny === 1) {
          face = 'U'; row = z + off; col = x + off;
        } else if (ny === -1) {
          face = 'D'; row = off - z; col = x + off;
        } else if (nz === 1) {
          face = 'F'; row = off - y; col = x + off;
        } else if (nz === -1) {
          face = 'B'; row = off - y; col = off - x;
        } else if (nx === 1) {
          face = 'R'; row = off - y; col = off - z;
        } else if (nx === -1) {
          face = 'L'; row = off - y; col = z + off;
        } else {
          continue;
        }
        const r = Math.round(row);
        const cl = Math.round(col);
        const base = FACE_ORDER.indexOf(face) * n * n;
        if (r >= 0 && r < n && cl >= 0 && cl < n) {
          out[base + r * n + cl] = s.color;
        }
      }
    }
    return out.join('');
  }

  isSolved(): boolean {
    const per = this.order * this.order;
    const f = this.getFacelets();
    if (f.length !== per * 6) return false;
    for (let i = 0; i < 6; i++) {
      const first = f[i * per];
      for (let j = 1; j < per; j++) {
        if (f[i * per + j] !== first) return false;
      }
    }
    return true;
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
