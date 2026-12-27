import * as THREE from 'three';
import {
  P_EDGES,
  P_FACES,
  P_FACE_COLORS,
  P_FACE_INDEX,
  P_NORMALS,
  P_VERTICES,
  TETRA_GROUP,
  applyPMove,
  createSolvedPState,
  edgeSlotIndex,
  isPSolved,
  pStateToKey,
  parsePMove,
  type PFace,
  type PMove,
  type PState,
} from './pyraminxLogic';

/** 外接球半径 */
const R = 1.6;
const CW_ANGLE = (-2 * Math.PI) / 3;

/* ---------- 拖拽手感参数 ---------- */
/** 拖动超过这个距离才开始判断方向 */
const TRIGGER_DIST_PX = 11;
/** 沿旋转切线方向的投影至少要达到这个值才触发，避免手抖误触 */
const TRIGGER_PROJ_PX = 6;

/* ---------- 相机参数 ---------- */
const CAM_TARGET = new THREE.Vector3(0, -0.12, 0);
const CAM_START = new THREE.Vector3(0.7, 3.0, 6.4);
const CAM_MIN_RADIUS = 4.2;
const CAM_MAX_RADIUS = 13;
const CAM_MIN_PHI = 0.22;
const CAM_MAX_PHI = 2.45;

type Vec3T = [number, number, number];
const v3 = (a: Vec3T) => new THREE.Vector3(a[0], a[1], a[2]);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface PSticker {
  face: PFace;
  centroidLocal: THREE.Vector3;
  normalLocal: THREE.Vector3;
  mesh: THREE.Mesh;
}

interface PPiece {
  key: string;
  kind: 'tip' | 'center' | 'edge';
  /** 尖角 / 中心块所在的顶点面名 */
  face?: PFace;
  group: THREE.Group;
  stickers: PSticker[];
}

/** 拖拽候选：绕某根顶点轴转 120° 的一次转动（整角或角尖） */
interface DragCandidate {
  /** 逆时针（绕外法向 +120°）记法，例如 U' / u' */
  ccwMove: PMove;
  /** 顺时针（绕外法向 -120°）记法，例如 U / u */
  cwMove: PMove;
  /** 贴纸绕该轴正转时在屏幕上的运动方向（单位向量） */
  dir: THREE.Vector2;
}

interface StickerDrag {
  pointerId: number;
  startX: number;
  startY: number;
  /** 抓到的块可能是棱块（属于两个角层），所以有 1~2 个候选转动 */
  candidates: DragCandidate[];
}

interface OrbitState {
  pointerId: number;
  lastX: number;
  lastY: number;
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function bary(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, i: number, j: number, k: number): THREE.Vector3 {
  return a
    .clone()
    .multiplyScalar(i / 3)
    .addScaledVector(b, j / 3)
    .addScaledVector(c, k / 3);
}

function triangleGeometry(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, normal: THREE.Vector3, shrink: number, offset: number): THREE.BufferGeometry {
  const centroid = p0.clone().add(p1).add(p2).multiplyScalar(1 / 3);
  const pts = [p0, p1, p2].map((p) =>
    p
      .clone()
      .sub(centroid)
      .multiplyScalar(shrink)
      .add(centroid)
      .addScaledVector(normal, offset),
  );
  // 保证正面朝外
  const ab = pts[1].clone().sub(pts[0]);
  const ac = pts[2].clone().sub(pts[0]);
  if (ab.cross(ac).dot(normal) < 0) pts.reverse();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  geo.computeVertexNormals();
  return geo;
}

export class Pyraminx3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;

  private pieces = new Map<string, PPiece>();
  private stickerMeshes: THREE.Mesh[] = [];
  private faceMats = {} as Record<PFace, THREE.MeshStandardMaterial>;
  private darkMat = new THREE.MeshStandardMaterial({ color: 0x141922, roughness: 0.62, metalness: 0.08 });
  private state: PState = createSolvedPState();
  private groupQuats = TETRA_GROUP.map((m) => {
    const mat = new THREE.Matrix4().set(
      m[0][0], m[0][1], m[0][2], 0,
      m[1][0], m[1][1], m[1][2], 0,
      m[2][0], m[2][1], m[2][2], 0,
      0, 0, 0, 1,
    );
    return new THREE.Quaternion().setFromRotationMatrix(mat);
  });

  private raycaster = new THREE.Raycaster();
  private drag: StickerDrag | null = null;
  private orbit: OrbitState | null = null;
  private pinch: { dist: number; radius: number } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private animating = false;
  private speed = 1;
  private autoRotate = false;
  private rafId = 0;
  private lastTick = performance.now();

  /* 相机球坐标（阻尼平滑到目标值） */
  private theta = 0;
  private phi = 0;
  private radius = 0;
  private thetaGoal = 0;
  private phiGoal = 0;
  private radiusGoal = 0;

  /** 拖拽触发一次转动时回调，由对局层负责记账并排入转动动画 */
  onLayerTurn?: (move: PMove) => void;

  constructor(private container: HTMLElement) {
    const w = container.clientWidth || 640;
    const h = container.clientHeight || 640;
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 100);

    const off = CAM_START.clone().sub(CAM_TARGET);
    this.radius = this.radiusGoal = off.length();
    this.phi = this.phiGoal = Math.acos(clamp(off.y / this.radius, -1, 1));
    this.theta = this.thetaGoal = Math.atan2(off.x, off.z);
    this.applyCamera();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.style.cursor = 'grab';
    container.appendChild(el);

    el.addEventListener('contextmenu', this.onContextMenu);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerCancel);
    el.addEventListener('lostpointercapture', this.onLostCapture);
    el.addEventListener('wheel', this.onWheel, { passive: false });

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(5, 8, 7);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdbeafe, 0.45);
    fill.position.set(-6, -3, -5);
    this.scene.add(fill);

    this.buildPuzzle();
    this.applyCamera();
    this.startLoop();
    window.addEventListener('resize', this.onResize);
  }

  private applyCamera(): void {
    const sinPhi = Math.sin(this.phi);
    this.camera.position.set(
      CAM_TARGET.x + this.radius * sinPhi * Math.sin(this.theta),
      CAM_TARGET.y + this.radius * Math.cos(this.phi),
      CAM_TARGET.z + this.radius * sinPhi * Math.cos(this.theta),
    );
    this.camera.lookAt(CAM_TARGET);
  }

  private buildPuzzle(): void {
    for (const f of P_FACES) {
      this.faceMats[f] = new THREE.MeshStandardMaterial({
        color: P_FACE_COLORS[f],
        roughness: 0.36,
        metalness: 0.02,
      });
    }

    const ensurePiece = (key: string, kind: PPiece['kind'], face?: PFace): PPiece => {
      let pc = this.pieces.get(key);
      if (!pc) {
        const group = new THREE.Group();
        this.scene.add(group);
        pc = { key, kind, face, group, stickers: [] };
        this.pieces.set(key, pc);
      }
      return pc;
    };
    for (const f of P_FACES) {
      ensurePiece(`tip:${f}`, 'tip', f);
      ensurePiece(`center:${f}`, 'center', f);
    }
    for (let i = 0; i < 6; i++) ensurePiece(`edge:${i}`, 'edge');

    const addSticker = (pieceKey: string, face: PFace, tri: [THREE.Vector3, THREE.Vector3, THREE.Vector3], colored: boolean): void => {
      const piece = this.pieces.get(pieceKey)!;
      const normal = v3(P_NORMALS[face]);
      const centroid = tri[0].clone().add(tri[1]).add(tri[2]).multiplyScalar(1 / 3);
      if (colored) {
        const geo = triangleGeometry(tri[0], tri[1], tri[2], normal, 0.84, 0.012);
        const mesh = new THREE.Mesh(geo, this.faceMats[face]);
        mesh.userData.pieceKey = pieceKey;
        mesh.userData.face = face;
        piece.group.add(mesh);
        this.stickerMeshes.push(mesh);
        piece.stickers.push({
          face,
          centroidLocal: centroid.clone(),
          normalLocal: normal.clone(),
          mesh,
        });
      } else {
        const geo = triangleGeometry(tri[0], tri[1], tri[2], normal, 1.02, -0.002);
        const mesh = new THREE.Mesh(geo, this.darkMat);
        piece.group.add(mesh);
      }
    };

    for (const face of P_FACES) {
      const others = P_FACES.filter((f) => f !== face);
      const [a, b, c] = others;
      const A = v3(P_VERTICES[a]).multiplyScalar(R);
      const B = v3(P_VERTICES[b]).multiplyScalar(R);
      const C = v3(P_VERTICES[c]).multiplyScalar(R);
      const P = (i: number, j: number, k: number) => bary(A, B, C, i, j, k);
      const v00 = P(3, 0, 0), v10 = P(2, 1, 0), v11 = P(2, 0, 1);
      const v20 = P(1, 2, 0), v21 = P(1, 1, 1), v22 = P(1, 0, 2);
      const v30 = P(0, 3, 0), v31 = P(0, 2, 1), v32 = P(0, 1, 2), v33 = P(0, 0, 3);

      const slots: Array<{ key: string; tri: [THREE.Vector3, THREE.Vector3, THREE.Vector3] }> = [
        { key: `tip:${a}`, tri: [v00, v10, v11] },
        { key: `edge:${edgeSlotIndex(a, b)}`, tri: [v10, v20, v21] },
        { key: `edge:${edgeSlotIndex(a, c)}`, tri: [v11, v21, v22] },
        { key: `tip:${b}`, tri: [v20, v30, v31] },
        { key: `edge:${edgeSlotIndex(b, c)}`, tri: [v21, v31, v32] },
        { key: `tip:${c}`, tri: [v22, v32, v33] },
        { key: `center:${a}`, tri: [v10, v11, v21] },
        { key: `center:${b}`, tri: [v20, v21, v31] },
        { key: `center:${c}`, tri: [v21, v22, v32] },
      ];
      for (const slot of slots) {
        addSticker(slot.key, face, slot.tri, false);
        addSticker(slot.key, face, slot.tri, true);
      }
    }

    // 深色内芯：转动时挡住缝隙，避免透到背景
    const corePts: THREE.Vector3[] = [];
    for (const face of P_FACES) {
      const others = P_FACES.filter((f) => f !== face);
      const tri = others.map((f) => v3(P_VERTICES[f]).multiplyScalar(R * 0.9));
      const normal = v3(P_NORMALS[face]);
      const ab = tri[1].clone().sub(tri[0]);
      const ac = tri[2].clone().sub(tri[0]);
      const order = ab.cross(ac).dot(normal) < 0 ? [tri[0], tri[2], tri[1]] : tri;
      for (const p of order) corePts.push(p);
    }
    const coreGeo = new THREE.BufferGeometry();
    coreGeo.setAttribute('position', new THREE.Float32BufferAttribute(corePts.flatMap((p) => [p.x, p.y, p.z]), 3));
    coreGeo.computeVertexNormals();
    const core = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({ color: 0x141922, roughness: 0.7, side: THREE.DoubleSide }));
    this.scene.add(core);
  }

  private snapQuaternion(q: THREE.Quaternion): void {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
    const e = m.elements;
    let best: THREE.Quaternion | null = null;
    let bestScore = -Infinity;
    for (const cand of this.groupQuats) {
      const cm = new THREE.Matrix4().makeRotationFromQuaternion(cand);
      const ce = cm.elements;
      let score = 0;
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) score += e[i * 4 + j] * ce[i * 4 + j];
      }
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    if (best) q.copy(best);
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = clamp((now - this.lastTick) / 1000, 0.001, 0.05);
      this.lastTick = now;
      if (this.autoRotate && !this.isBusy && !this.orbit && !this.pinch) {
        this.thetaGoal += dt * 0.55;
      }
      const k = Math.min(1, dt * (this.orbit ? 45 : 16));
      this.theta += (this.thetaGoal - this.theta) * k;
      this.phi += (this.phiGoal - this.phi) * k;
      this.radius += (this.radiusGoal - this.radius) * k;
      this.applyCamera();
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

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
    this.speed = clamp(speed, 0.4, 2.5);
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
  }

  resetView(): void {
    const off = CAM_START.clone().sub(CAM_TARGET);
    this.radiusGoal = off.length();
    this.phiGoal = Math.acos(clamp(off.y / this.radiusGoal, -1, 1));
    // 取与当前角度最近的等价方位，避免重置时多转一圈
    const base = Math.atan2(off.x, off.z);
    const turns = Math.round((this.thetaGoal - base) / (Math.PI * 2));
    this.thetaGoal = base + turns * Math.PI * 2;
  }

  /** 与 Cube3D 接口对齐：三角魔方暂无标记演示 */
  clearHighlight(): void {}

  get isBusy(): boolean {
    return this.animating || this.pending > 0 || this.drag !== null;
  }

  get isDragging(): boolean {
    return this.drag !== null;
  }

  getState(): PState {
    return {
      centers: this.state.centers.slice(),
      perm: this.state.perm.slice(),
      ori: this.state.ori.slice(),
      tips: this.state.tips.slice(),
    };
  }

  getStateKey(): string {
    return pStateToKey(this.state);
  }

  isSolved(): boolean {
    return isPSolved(this.state);
  }

  reset(): void {
    // 清理进行中的拖拽与队列
    this.drag = null;
    this.orbit = null;
    this.pinch = null;
    this.pointers.clear();
    this.pending = 0;
    this.animating = false;
    this.queue = Promise.resolve();
    for (const piece of this.pieces.values()) {
      piece.group.quaternion.identity();
      piece.group.position.set(0, 0, 0);
    }
    this.state = createSolvedPState();
    this.updateCursor();
  }

  private affectedPieces(move: PMove): PPiece[] {
    const { kind, face } = parsePMove(move);
    if (kind === 'tip') return [this.pieces.get(`tip:${face}`)!];
    // 整角转动 = 绕顶点 face 的角层：角尖 + 轴心块 + 与该顶点相连的 3 个棱块
    const list: PPiece[] = [
      this.pieces.get(`tip:${face}`)!,
      this.pieces.get(`center:${face}`)!,
    ];
    for (let slot = 0; slot < 6; slot++) {
      const pair = P_EDGES[slot];
      if (pair.includes(face)) {
        const pieceId = this.state.perm[slot];
        list.push(this.pieces.get(`edge:${pieceId}`)!);
      }
    }
    return list;
  }

  async turn(move: PMove, opts?: { slow?: boolean }): Promise<void> {
    const { face, prime } = parsePMove(move);
    const axis = v3(P_NORMALS[face]);
    const angle = prime ? -CW_ANGLE : CW_ANGLE;
    const isTip = move[0] === move[0].toLowerCase();
    const duration = opts?.slow ? 900 : Math.max(90, (isTip ? 150 : 195) / this.speed);
    const affected = this.affectedPieces(move);

    const pivot = new THREE.Group();
    this.scene.add(pivot);
    for (const piece of affected) pivot.attach(piece.group);

    this.animating = true;
    try {
      await new Promise<void>((resolve) => {
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          pivot.quaternion.setFromAxisAngle(axis, angle * easeInOutQuad(t));
          if (t < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    } finally {
      pivot.quaternion.setFromAxisAngle(axis, angle);
      pivot.updateMatrixWorld(true);
      for (const piece of affected) {
        this.scene.attach(piece.group);
        piece.group.position.set(0, 0, 0);
        this.snapQuaternion(piece.group.quaternion);
      }
      this.scene.remove(pivot);
      applyPMove(this.state, move);
      this.animating = false;
    }
  }

  enqueue(moves: PMove[], onMoveStart?: (move: PMove, index: number) => void): Promise<void> {
    let p = this.queue;
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      this.pending++;
      p = p.then(async () => {
        onMoveStart?.(move, i);
        try {
          await this.turn(move);
        } finally {
          this.pending--;
        }
      });
    }
    this.queue = p.catch(() => undefined);
    return this.queue;
  }

  /* ---------- 相机与拖拽输入 ---------- */

  private updateCursor(): void {
    const el = this.renderer.domElement;
    el.style.cursor = this.orbit || this.drag ? 'grabbing' : 'grab';
  }

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = Math.exp(e.deltaY * 0.0011);
    this.radiusGoal = clamp(this.radiusGoal * factor, CAM_MIN_RADIUS, CAM_MAX_RADIUS);
  };

  private onPointerDown = (e: PointerEvent): void => {
    const el = this.renderer.domElement;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* 忽略：某些合成事件没有可捕获的指针 */
    }
    if (this.pointers.size === 2 && !this.drag) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), radius: this.radiusGoal };
      this.orbit = null;
      this.updateCursor();
      return;
    }
    if (this.pointers.size !== 1) return;

    // 左键按在贴纸上 → 拖拽转魔方；空白处左键 / 右键 / 中键 → 转视角
    if (e.button === 0) {
      const hit = this.pickSticker(e.clientX, e.clientY);
      if (hit) {
        if (!this.isBusy) this.beginStickerDrag(e, hit);
        this.updateCursor();
        return;
      }
    }
    this.orbit = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    this.updateCursor();
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (this.pinch) {
      if (this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 1) {
          this.radiusGoal = clamp(this.pinch.radius * (this.pinch.dist / d), CAM_MIN_RADIUS, CAM_MAX_RADIUS);
        }
      }
      return;
    }
    if (this.drag && this.drag.pointerId === e.pointerId) {
      this.tryTriggerDrag(e);
      return;
    }
    if (this.orbit && this.orbit.pointerId === e.pointerId) {
      const dx = e.clientX - this.orbit.lastX;
      const dy = e.clientY - this.orbit.lastY;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;
      this.thetaGoal -= dx * 0.0075;
      this.phiGoal = clamp(this.phiGoal - dy * 0.0075, CAM_MIN_PHI, CAM_MAX_PHI);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 1 && !this.drag) {
        const [id, pt] = [...this.pointers.entries()][0];
        this.orbit = { pointerId: id, lastX: pt.x, lastY: pt.y };
      }
      this.updateCursor();
      return;
    }
    if (this.drag && this.drag.pointerId === e.pointerId) {
      this.drag = null;
      this.updateCursor();
      return;
    }
    if (this.orbit && this.orbit.pointerId === e.pointerId) {
      this.orbit = null;
      this.updateCursor();
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      this.updateCursor();
      return;
    }
    if (this.drag && this.drag.pointerId === e.pointerId) {
      this.drag = null;
      this.updateCursor();
      return;
    }
    if (this.orbit && this.orbit.pointerId === e.pointerId) {
      this.orbit = null;
      this.updateCursor();
    }
  };

  private onLostCapture = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.drag && this.drag.pointerId === e.pointerId) {
      this.drag = null;
      this.updateCursor();
      return;
    }
    if (this.orbit && this.orbit.pointerId === e.pointerId) {
      this.orbit = null;
      this.updateCursor();
    }
    if (this.pinch) {
      this.pinch = null;
      this.updateCursor();
    }
  };

  private projectToScreen(p: THREE.Vector3): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = p.clone().project(this.camera);
    return new THREE.Vector2((v.x * 0.5 + 0.5) * rect.width, (-v.y * 0.5 + 0.5) * rect.height);
  }

  /** 绕 axis 正向（右手定则、从面外侧看逆时针）旋转时，贴纸在屏幕上的运动方向 */
  private screenTangent(axis: THREE.Vector3, point: THREE.Vector3): THREE.Vector2 | null {
    const lever = point.clone().addScaledVector(axis, -point.dot(axis));
    if (lever.length() < 0.03) return null;
    const velocity = new THREE.Vector3().crossVectors(axis, lever).normalize();
    const p0 = this.projectToScreen(point);
    const p1 = this.projectToScreen(point.clone().addScaledVector(velocity, 0.22));
    const dir = p1.sub(p0);
    if (dir.lengthSq() < 1e-6) return null;
    return dir.normalize();
  }

  private makeCandidate(axis: THREE.Vector3, point: THREE.Vector3, ch: string): DragCandidate | null {
    const dir = this.screenTangent(axis, point);
    if (!dir) return null;
    return {
      ccwMove: `${ch}'`,
      cwMove: ch,
      dir,
    };
  }

  private beginStickerDrag(e: PointerEvent, hit: THREE.Intersection): boolean {
    const mesh = hit.object as THREE.Mesh;
    const pieceKey = mesh.userData.pieceKey as string;
    const piece = this.pieces.get(pieceKey);
    if (!piece) return false;

    // 根据抓到的块所属的角层决定候选转动：
    // 角尖 → 原地拧角尖；轴心块 → 绕所属顶点整角转；棱块 → 两端顶点对应的两个角层二选一
    const point = hit.point.clone();
    const candidates: DragCandidate[] = [];
    if (piece.kind === 'tip') {
      const tipFace = piece.face!;
      const c = this.makeCandidate(v3(P_NORMALS[tipFace]), point, tipFace.toLowerCase());
      if (c) candidates.push(c);
    } else if (piece.kind === 'center') {
      const v = piece.face!;
      const c = this.makeCandidate(v3(P_NORMALS[v]), point, v);
      if (c) candidates.push(c);
    } else {
      const slot = this.state.perm.indexOf(Number(piece.key.split(':')[1]));
      const verts = slot >= 0 ? P_EDGES[slot] : P_FACES;
      for (const v of verts) {
        const c = this.makeCandidate(v3(P_NORMALS[v]), point, v);
        if (c) candidates.push(c);
      }
    }
    if (candidates.length === 0) return false;

    this.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      candidates,
    };
    return true;
  }

  /** 拖动越过阈值后按方向触发出一次 120° 转动，剩下的交给正常转动动画 */
  private tryTriggerDrag(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.hypot(dx, dy) < TRIGGER_DIST_PX) return;
    let best = drag.candidates[0];
    let bestAbs = 0;
    let bestProj = 0;
    for (const c of drag.candidates) {
      const p = dx * c.dir.x + dy * c.dir.y;
      const a = Math.abs(p);
      if (a > bestAbs) {
        best = c;
        bestAbs = a;
        bestProj = p;
      }
    }
    if (bestAbs < TRIGGER_PROJ_PX) return;
    this.drag = null;
    this.updateCursor();
    this.onLayerTurn?.(bestProj > 0 ? best.ccwMove : best.cwMove);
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

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    const el = this.renderer.domElement;
    el.removeEventListener('contextmenu', this.onContextMenu);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointercancel', this.onPointerCancel);
    el.removeEventListener('lostpointercapture', this.onLostCapture);
    el.removeEventListener('wheel', this.onWheel);
    this.renderer.dispose();
  }
}

/** 供测试与界面复用：把 PFace 转成索引，避免重复推导 */
export const PYRAMINX_FACE_ORDER = P_FACES;
export type { PFace, PMove };
export { P_FACE_INDEX };
