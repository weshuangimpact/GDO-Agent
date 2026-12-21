// GDO 3D 動態沙盒（試用版 v5.2.2）— 幾何預覽與物理驗證
// three 0.170 + cannon-es 0.20（皆由 vendor/ 在本機載入，不連外部 CDN）
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as CANNON from 'cannon-es';
import { staticCheck, graspOffset } from './bt_check.js';
import { evalGoal, goalSummary } from './goal_check.js';
import { normalizeScene, containerArea, supportArea, TRAY_WALL, TABLE_TOP } from './scene.js';

// ======================================================================
// 常數
// ======================================================================
const BIN_FLOOR_TOP = 0.02;
const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = Math.max(1, Math.min(240, Number(new URLSearchParams(location.search).get('maxsub')) || 8));
const SAFE_Y = 0.7;
const HOME = new THREE.Vector3(0, 1.2, 0);
const SPEED_FAST = 0.6;          // m/s
const SPEED_FINE = 0.25;         // m/s
const ANG_SPEED = 1.6;           // rad/s
const GRIP_SPEED = 0.35;         // m/s（開合）
const GRIP_OPEN = 0.25;        // 夾爪開口上限（半開口）；標稱開口由「物件半寬 + 餘隙」決定
const GRIP_MIN = 0.012;
const GRIP_CLEAR = 0.02;         // 接近時手指與目標的餘隙（2 cm）
const FINGER_T = 0.018;          // 指厚（沿夾爪 X）
const PALM_Y = 0.11;
const FINGER_H = 0.115, FINGER_D = 0.06, FINGER_CY = (-0.025 + 0.09) / 2;
const TRAIL_MAX = 6000;
const PHASES = ['接近', '下降', '夾取', '抬升', '搬運', '放置', '釋放', '退回'];
const STATUS = {
  pending: { text: '待執行', cls: '' },
  running: { text: '執行中', cls: 'run' },
  ok: { text: '完成', cls: 'ok' },
  miss: { text: '抓取失敗', cls: 'fail' },
  offset: { text: '放置偏差', cls: 'warn' },
  skip: { text: '略過', cls: 'warn' },
};
const COL_APPROACH = new THREE.Color(0x3b82ff);
const COL_CARRY = new THREE.Color(0xff9a3c);

const clockNow = () => performance.now();
const $ = (id) => document.getElementById(id);

// ======================================================================
// 預設 BT：與 demo/bt_pass.json 相同（舊版會撞北牆的那組保留在 demo/bt_collision.json 當反例）
// ======================================================================
function defaultBTData() {
  return {
    Action: 'Sequence',
    Nodes: [
      { Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: 'shaft_top', offset_xyz: [0, 0.05, -0.38], rot_euler: [0, 0, 0], drop_xyz: [-0.9, 0.15, -0.3] }] },
      { Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: 'gear_top_left', offset_xyz: [-0.4, 0.05, -0.28], rot_euler: [0, 0, 0], drop_xyz: [-0.9, 0.15, 0.1] }] },
      { Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: 'central_t_assembly', offset_xyz: [0, 0.15, 0], rot_euler: [0, 1.57, 0], drop_xyz: [0.9, 0.15, 0] }] },
    ],
  };
}

// 物件清單（座標、質量、尤拉角沿用舊版 buildEnvironmentObjects）
const OBJECT_DEFS = [
  { id: 'gear_top_left', kind: 'gear', pos: [-0.4, BIN_FLOOR_TOP + 0.015, -0.28], mass: 2, rot: [0, 0, 0] },
  { id: 'gear_bottom_left', kind: 'gear', pos: [-0.4, BIN_FLOOR_TOP + 0.015, 0.28], mass: 2, rot: [0, 0, 0] },
  { id: 'gear_top_right', kind: 'gear', pos: [0.4, BIN_FLOOR_TOP + 0.015, -0.28], mass: 2, rot: [0, 0, 0] },
  { id: 'shaft_top', kind: 'shaft', pos: [0.0, BIN_FLOOR_TOP + 0.025, -0.38], mass: 1.5, rot: [0, 0, Math.PI / 2] },
  { id: 'shaft_bottom', kind: 'shaft', pos: [0.0, BIN_FLOOR_TOP + 0.025, 0.38], mass: 1.5, rot: [0, 0, Math.PI / 2] },
  { id: 'shaft_right', kind: 'shaft', pos: [0.42, BIN_FLOOR_TOP + 0.025, 0.1], mass: 1.5, rot: [Math.PI / 2, 0, 0] },
  { id: 'spring_top_left', kind: 'spring', pos: [-0.18, BIN_FLOOR_TOP + 0.04, -0.15], mass: 1, rot: [Math.PI / 2, Math.PI / 4, 0] },
  { id: 'spring_bottom_left', kind: 'spring', pos: [-0.18, BIN_FLOOR_TOP + 0.04, 0.15], mass: 1, rot: [Math.PI / 2, -Math.PI / 4, 0] },
  { id: 'spring_top_right', kind: 'spring', pos: [0.22, BIN_FLOOR_TOP + 0.04, -0.15], mass: 1, rot: [Math.PI / 2, -Math.PI / 4, 0] },
  { id: 'spring_bottom_center', kind: 'spring', pos: [0.1, BIN_FLOOR_TOP + 0.04, 0.22], mass: 1, rot: [0, 0, Math.PI / 2] },
  { id: 'central_t_assembly', kind: 't', pos: [0, BIN_FLOOR_TOP + 0.1, 0], mass: 5, rot: [0, 0, 0] },
];
const TARGET_IDS = OBJECT_DEFS.map((d) => d.id);

// ======================================================================
// Renderer / Scene
// ======================================================================
const host = $('canvasHost');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.style.position = 'absolute';
labelRenderer.domElement.style.inset = '0';
labelRenderer.domElement.style.pointerEvents = 'none';
host.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.background = new THREE.Color(0x10141b);
scene.fog = new THREE.Fog(0x10141b, 5.5, 13);

const camera = new THREE.PerspectiveCamera(45, 1, 0.02, 60);
camera.position.set(2.15, 1.75, 2.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0.28, 0);
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 0.4;
controls.maxDistance = 8;

scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a1d24, 0.55));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1.8, 3.6, 1.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -1.3, right: 1.3, top: 1.0, bottom: -1.0, near: 0.5, far: 8 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.015;
scene.add(sun, sun.target);

// 地面 + 兩層格線
const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.92, metalness: 0.0 }));
groundMesh.rotation.x = -Math.PI / 2;
groundMesh.receiveShadow = true;
scene.add(groundMesh);
const gridFine = new THREE.GridHelper(6, 120, 0x232a35, 0x1d232c);
gridFine.position.y = 0.0006;
const gridCoarse = new THREE.GridHelper(6, 12, 0x3a4658, 0x2f3947);
gridCoarse.position.y = 0.0012;
scene.add(gridFine, gridCoarse);

// 動態內容根節點（重置時整批清除）
let root = new THREE.Group();
scene.add(root);

// ======================================================================
// 狀態
// ======================================================================
let world, groundBody, gripperBody;
let objects = {};             // id -> { body, mesh, label, def, flashUntil, mats }
let binParts = {};            // bin_floor / bin_wall_* -> { mats, baseOpacity, flashUntil }
let gripper = null;           // { group, fingerL, fingerR, padL, padR, projLine }
let gripOpen = GRIP_OPEN;
const grip = { pos: HOME.clone(), quat: new THREE.Quaternion() };
let graspConstraint = null;
let tweens = [];
let waiters = [];
let simTime = 0, acc = 0;
let speed = 1;
let mode = 'idle';            // idle | run | pause | done
let paused = false;
let stepMode = false;
let runToken = 0;
let btData = null;
let goalSpec = null;   // 主程式帶入的語意目標 { goal, clauses }（BT 的 _goal 欄位）
let trialInfo = null;  // 主程式帶入的試用版標示 { sample_bt }（BT 的 _trial 欄位；只影響顯示，不影響預檢與物理）
let tasks = [];               // 解析後的任務
let curTask = -1;
let curPhase = -1;
let events = [];
let report = null;
let runStart = 0;
let trail = null;
let targetRing = null, dropMarks = [];
let breakpoints = [];         // 測試用：[{task, phase}]
let pauseOnCollision = false; // 測試用：下一次碰撞時自動暫停
let check = null;             // BT 靜態預檢結果（bt_check.js）
let sceneDef = null;          // v5.1：BT 的 _scene（正規化後）；null＝內建齒輪／軸場景
let containerAreas = {};      // 托盤／容器 id → 可放置區域
let initPos = {};             // 每個物件開始時的參考點位置（判定「不得移動」用）
// 執行回放（概念參考 klein-bt「record and rewind / step to previous failure」、rerun 時間軸）
let rec = { keys: [], samples: [], marks: [] };
let recStep = 0;
let replay = null;            // null | { t, playing }

class AbortRun extends Error { constructor() { super('abort'); this.name = 'AbortRun'; } }

// ======================================================================
// 幾何
// ======================================================================
function gearGeometry() {
  const teeth = 18, rOut = 0.12, rRoot = 0.104, hole = 0.026, thick = 0.03;
  const shape = new THREE.Shape();
  const seg = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * seg;
    const pts = [
      [rRoot, a], [rOut, a + seg * 0.18], [rOut, a + seg * 0.48], [rRoot, a + seg * 0.66],
    ];
    pts.forEach(([r, t], k) => {
      const x = Math.cos(t) * r, y = Math.sin(t) * r;
      if (i === 0 && k === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    });
    const tEnd = a + seg;
    shape.lineTo(Math.cos(tEnd) * rRoot, Math.sin(tEnd) * rRoot);
  }
  const h = new THREE.Path();
  h.absarc(0, 0, hole, 0, Math.PI * 2, true);
  shape.holes.push(h);
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0015, bevelSegments: 1, curveSegments: 24 });
  g.translate(0, 0, -thick / 2);
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

class HelixCurve extends THREE.Curve {
  constructor(radius, length, turns) { super(); this.r = radius; this.len = length; this.turns = turns; }
  getPoint(t, target = new THREE.Vector3()) {
    const a = t * Math.PI * 2 * this.turns;
    return target.set(Math.cos(a) * this.r, (t - 0.5) * this.len, Math.sin(a) * this.r);
  }
}
function springGeometry() {
  return new THREE.TubeGeometry(new HelixCurve(0.034, 0.24, 9), 360, 0.006, 8, false);
}

function metal(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, metalness: 0.7, roughness: 0.38, ...opts });
}

function makeLabel(text, cls = '') {
  const el = document.createElement('div');
  el.className = 'lbl3d' + (cls ? ' ' + cls : '');
  el.textContent = text;
  const o = new CSS2DObject(el);
  o.center.set(0.5, 1);
  return o;
}

// ======================================================================
// 世界建構
// ======================================================================
function buildWorld() {
  world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  world.broadphase = new CANNON.NaiveBroadphase();
  world.solver.iterations = 30;
  world.defaultContactMaterial.friction = 0.45;
  world.defaultContactMaterial.restitution = 0.0;

  groundBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
  groundBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  groundBody.gdoName = 'ground';
  world.addBody(groundBody);

  if (sceneDef) { buildTable(); buildSceneObjects(); } else { buildBin(); buildObjects(); }
  buildGripper();
  world.addEventListener('beginContact', onBeginContact);
}

function buildBin() {
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x6d86a6, metalness: 0.2, roughness: 0.35, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x3a4a60, metalness: 0.3, roughness: 0.6, transparent: true, opacity: 0.55 });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x8fb4e6, transparent: true, opacity: 0.75 });
  const parts = [
    ['bin_floor', 0, 0.01, 0, 1.2, 0.02, 0.9, floorMat],
    ['bin_wall_n', 0, 0.15, -0.45, 1.2, 0.3, 0.02, panelMat],
    ['bin_wall_s', 0, 0.15, 0.45, 1.2, 0.3, 0.02, panelMat],
    ['bin_wall_w', -0.6, 0.15, 0, 0.02, 0.3, 0.9, panelMat],
    ['bin_wall_e', 0.6, 0.15, 0, 0.02, 0.3, 0.9, panelMat],
  ];
  binParts = {};
  for (const [name, x, y, z, w, h, d, baseMat] of parts) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = baseMat.clone();   // 每面獨立材質，碰撞時可單獨閃紅
    binParts[name] = { mats: [mat], baseOpacity: mat.opacity, flashUntil: 0 };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = name === 'bin_floor';
    mesh.renderOrder = 2;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
    mesh.add(edges);
    root.add(mesh);
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)) });
    body.position.set(x, y, z);
    body.gdoName = name;
    world.addBody(body);
  }
}

function buildObjects() {
  objects = {};
  const gearGeo = gearGeometry();
  const shaftGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.4, 32);
  const springGeo = springGeometry();
  for (const def of OBJECT_DEFS) {
    const body = new CANNON.Body({ mass: def.mass });
    body.quaternion.setFromEuler(def.rot[0], def.rot[1], def.rot[2], 'XYZ');
    body.position.set(...def.pos);
    body.gdoName = def.id;
    let mesh, refOffset = new THREE.Vector3();
    if (def.kind === 'gear') {
      // cannon-es Cylinder 為 Y 軸向 → 不需要再做 X 軸 -90° 修正
      body.addShape(new CANNON.Cylinder(0.12, 0.12, 0.03, 16));
      mesh = new THREE.Mesh(gearGeo, metal(0x9aa3ae, { metalness: 0.75, roughness: 0.32 }));
    } else if (def.kind === 'shaft') {
      body.addShape(new CANNON.Cylinder(0.025, 0.025, 0.4, 12));
      mesh = new THREE.Mesh(shaftGeo, metal(0xc4ccd6, { metalness: 0.8, roughness: 0.3 }));
    } else if (def.kind === 'spring') {
      body.addShape(new CANNON.Cylinder(0.04, 0.04, 0.25, 12));
      mesh = new THREE.Mesh(springGeo, metal(0x6f7884, { metalness: 0.65, roughness: 0.42 }));
    } else {
      ({ mesh, refOffset } = addTAssembly(body));
    }
    mesh.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const mats = [];
    mesh.traverse((m) => { if (m.isMesh) mats.push(m.material); });
    world.addBody(body);
    root.add(mesh);
    const label = makeLabel(def.id);
    root.add(label);
    objects[def.id] = { body, mesh, label, def, mats, refOffset, flashUntil: 0 };
  }
}

// central_t_assembly：灰盒 + 藍色圓柱（圓柱 shape 繞 Z 轉 90°，與 mesh rotation.z = π/2 一致）
// 舊版把剛體原點當質心 → T 組件一放下就傾倒。這裡把形狀依體積權重移到真實質心，
// 原本的原點保留為「參考點」(refOffset)，標籤、聚焦與放置誤差都以參考點計算，BT 座標完全相容。
function addTAssembly(body) {
  const vBox = 0.16 * 0.2 * 0.3, vCyl = Math.PI * 0.06 * 0.06 * 0.15;
  const comX = (vBox * 0.1 + vCyl * -0.05) / (vBox + vCyl);
  body.addShape(new CANNON.Box(new CANNON.Vec3(0.08, 0.1, 0.15)), new CANNON.Vec3(0.1 - comX, 0, 0));
  const cq = new CANNON.Quaternion();
  cq.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), Math.PI / 2);
  body.addShape(new CANNON.Cylinder(0.06, 0.06, 0.15, 16), new CANNON.Vec3(-0.05 - comX, 0, 0), cq);
  const refOffset = new THREE.Vector3(-comX, 0, 0);
  body.position.vadd(body.quaternion.vmult(new CANNON.Vec3(comX, 0, 0)), body.position);
  const mesh = new THREE.Group();
  mesh.userData.inner = true;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.3), metal(0x8d939c, { metalness: 0.6, roughness: 0.45 }));
  box.position.set(0.1 - comX, 0, 0);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.15, 40), metal(0x1f6fff, { metalness: 0.6, roughness: 0.35 }));
  cyl.rotation.z = Math.PI / 2;
  cyl.position.set(-0.05 - comX, 0, 0);
  mesh.add(box, cyl);
  return { mesh, refOffset };
}

// ---------- v5.1：依 _scene 建立桌面與物件 ----------
function buildTable() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x3a4a60, metalness: 0.2, roughness: 0.7, transparent: true, opacity: 0.6 });
  const geo = new THREE.BoxGeometry(1.2, TABLE_TOP, 0.9);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, TABLE_TOP / 2, 0);
  mesh.receiveShadow = true;
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x8fb4e6, transparent: true, opacity: 0.6 })));
  root.add(mesh);
  binParts = { table: { mats: [mat], baseOpacity: mat.opacity, flashUntil: 0 } };
  const body = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(0.6, TABLE_TOP / 2, 0.45)) });
  body.position.set(0, TABLE_TOP / 2, 0);
  body.gdoName = 'table';
  world.addBody(body);
}

function buildSceneObjects() {
  objects = {};
  containerAreas = {};
  const yAxis = new CANNON.Vec3(0, 1, 0), zAxis = new CANNON.Vec3(0, 0, 1);
  for (const def of sceneDef.objects) {
    const [w, h, d] = def.size;
    const color = new THREE.Color(def.color);
    const mat = new THREE.MeshStandardMaterial({ color, metalness: def.kind === 'gear' || def.kind === 'shaft' || def.kind === 'spring' ? 0.7 : 0.15, roughness: 0.45 });
    const lying = def.kind === 'shaft' || def.kind === 'spring';
    const vol = def.kind === 'box' || def.kind === 'tray' ? w * h * d : def.kind === 'cone' ? Math.PI * w * w / 12 * h : lying ? Math.PI * h * h / 4 * w : Math.PI * w * w / 4 * h;
    const body = new CANNON.Body({ mass: def.kind === 'tray' ? 0 : Math.min(5, Math.max(0.2, vol * 700)) });
    const qy = new CANNON.Quaternion();
    qy.setFromAxisAngle(yAxis, def.yaw || 0);
    if (lying) { const qz = new CANNON.Quaternion(); qz.setFromAxisAngle(zAxis, Math.PI / 2); body.quaternion.copy(qy.mult(qz)); } else body.quaternion.copy(qy);
    body.position.set(def.pos[0], TABLE_TOP + h / 2, def.pos[1]);
    body.gdoName = def.id;
    let mesh, refOffset = new THREE.Vector3();
    if (def.kind === 'tray') {
      mesh = new THREE.Group();
      const t = TRAY_WALL;
      for (const [x, y, z, sx, sy, sz] of [[0, -h / 2 + t / 2, 0, w, t, d], [-w / 2 + t / 2, 0, 0, t, h, d], [w / 2 - t / 2, 0, 0, t, h, d], [0, 0, -d / 2 + t / 2, w, h, t], [0, 0, d / 2 - t / 2, w, h, t]]) {
        body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)), new CANNON.Vec3(x, y, z));
        const pm = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
        pm.position.set(x, y, z);
        mesh.add(pm);
      }
      containerAreas[def.id] = containerArea(def);
    } else if (def.kind === 'box') {
      body.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)));
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    } else if (def.kind === 'cylinder') {
      body.addShape(new CANNON.Cylinder(w / 2, w / 2, h, 20));
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 40), mat);
    } else if (def.kind === 'cone') {
      body.addShape(new CANNON.Cylinder(0.004, w / 2, h, 20));
      mesh = new THREE.Mesh(new THREE.ConeGeometry(w / 2, h, 40), mat);
    } else if (def.kind === 'gear') {
      body.addShape(new CANNON.Cylinder(w / 2, w / 2, h, 20));
      mesh = new THREE.Mesh(gearGeometry(), mat);
      mesh.scale.set(w / 0.24, h / 0.03, w / 0.24);
    } else if (def.kind === 'shaft') {
      body.addShape(new CANNON.Cylinder(h / 2, h / 2, w, 16));
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(h / 2, h / 2, w, 24), mat);
    } else if (def.kind === 'spring') {
      body.addShape(new CANNON.Cylinder(h / 2, h / 2, w, 12));
      mesh = new THREE.Mesh(springGeometry(), mat);
      mesh.scale.set(h / 0.08, w / 0.25, h / 0.08);
    } else {   // t_assembly：與內建 T 組件同形狀；參考點放在包圍盒中心左側 2.75 cm（與內建場景一致）
      body.position.set(def.pos[0] - 0.0275, TABLE_TOP + 0.1, def.pos[1]);
      ({ mesh, refOffset } = addTAssembly(body));
    }
    mesh.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const mats = [];
    mesh.traverse((m) => { if (m.isMesh && !mats.includes(m.material)) mats.push(m.material); });
    world.addBody(body);
    root.add(mesh);
    const label = makeLabel(def.label || def.id);
    root.add(label);
    objects[def.id] = { body, mesh, label, def, mats, refOffset, flashUntil: 0 };
  }
}

function containerAt(x, z) {
  return Object.keys(containerAreas).find((c) => { const a = containerAreas[c]; return x > a.lo[0] && x < a.hi[0] && z > a.lo[2] && z < a.hi[2]; }) || null;
}

/** 目標判定用的場景狀態：每個物件目前位置、相對開始時的位移、容器範圍、名稱 */
function goalCtx() {
  const moved = {}, final = {}, labels = {}, bounds = {};
  const bb = new THREE.Box3();
  for (const k in objects) {
    const p = refPos(objects[k], new THREE.Vector3());
    final[k] = [+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4)];
    // v5.2.2：實際最終位置的世界座標包圍盒（放進容器／放在上面的判定用：中心 x、z 與底部高度）
    objects[k].mesh.updateMatrixWorld(true);
    bb.setFromObject(objects[k].mesh);
    if (!bb.isEmpty()) bounds[k] = { lo: bb.min.toArray().map((v) => +v.toFixed(4)), hi: bb.max.toArray().map((v) => +v.toFixed(4)) };
    const i = initPos[k];
    if (i) moved[k] = +Math.hypot(p.x - i[0], p.y - i[1], p.z - i[2]).toFixed(4);
    if (objects[k].def.label) labels[k] = objects[k].def.label;
  }
  // 放在上面（placed_on）的判定範圍：方塊頂面／托盤可放置區域（依場景初始位置）
  const supports = {};
  if (sceneDef) for (const o of sceneDef.objects) { const a = supportArea(o); if (a) supports[o.id] = a; }
  // 沙盒 FAIL（碰撞或任務失敗）或預檢未通過 → 目標不算全部達成（v5.2：修正「沙盒 FAIL 卻顯示目標全部達成」）
  const nCol = tasks.reduce((a, t) => a + t.collisions.length, 0);
  const nBad = tasks.filter((t) => ['miss', 'skip', 'offset'].includes(t.status)).length;
  const runFailed = nCol ? `碰撞 ${nCol} 次` : nBad ? `${nBad} 個任務未成功` : '';
  const unverifiable = goalSpec && Array.isArray(goalSpec.unverifiable) ? goalSpec.unverifiable : [];
  return { moved, final, bounds, labels, containers: containerAreas, supports, runFailed, precheckFailed: !!(check && check.errors), unverifiable };
}

function buildGripper() {
  const group = new THREE.Group();
  const steel = metal(0x9aa4b2, { metalness: 0.75, roughness: 0.32 });
  const dark = metal(0x2c3440, { metalness: 0.6, roughness: 0.4 });
  const accent = metal(0x3b82ff, { metalness: 0.6, roughness: 0.35 });
  const padMat = new THREE.MeshStandardMaterial({ color: 0xff9a3c, metalness: 0.1, roughness: 0.6 });

  const rodLen = 1.6;
  const rod = new THREE.Mesh(new THREE.BoxGeometry(0.045, rodLen, 0.045), dark);
  rod.position.y = 0.15 + rodLen / 2;
  const rodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.047, rodLen, 0.012), accent);
  rodStripe.position.copy(rod.position);
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 32), steel);
  flange.position.y = 0.14;
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.08), steel);
  palm.position.y = PALM_Y;
  const fingerGeo = new THREE.BoxGeometry(FINGER_T, FINGER_H, FINGER_D);
  const fingerL = new THREE.Mesh(fingerGeo, steel);
  const fingerR = new THREE.Mesh(fingerGeo, steel);
  const padGeo = new THREE.BoxGeometry(0.004, 0.06, 0.05);
  const padL = new THREE.Mesh(padGeo, padMat);
  const padR = new THREE.Mesh(padGeo, padMat);
  group.add(rod, rodStripe, flange, palm, fingerL, fingerR, padL, padR);
  group.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  const axes = new THREE.AxesHelper(0.06);
  axes.material.depthTest = false;
  axes.renderOrder = 10;
  group.add(axes);
  root.add(group);

  // TCP → 地面投影虛線
  const projGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const projLine = new THREE.Line(projGeo, new THREE.LineDashedMaterial({ color: 0x34d3ff, dashSize: 0.025, gapSize: 0.018, transparent: true, opacity: 0.7 }));
  root.add(projLine);
  const projDot = new THREE.Mesh(new THREE.RingGeometry(0.012, 0.02, 24), new THREE.MeshBasicMaterial({ color: 0x34d3ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  projDot.rotation.x = -Math.PI / 2;
  root.add(projDot);

  gripper = { group, fingerL, fingerR, padL, padR, projLine, projDot };

  gripperBody = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC });
  gripperBody.addShape(new CANNON.Box(new CANNON.Vec3(0.08, 0.02, 0.04)), new CANNON.Vec3(0, PALM_Y, 0));
  gripperBody.addShape(new CANNON.Box(new CANNON.Vec3(FINGER_T / 2, FINGER_H / 2, FINGER_D / 2)), new CANNON.Vec3(-0.1, FINGER_CY, 0));
  gripperBody.addShape(new CANNON.Box(new CANNON.Vec3(FINGER_T / 2, FINGER_H / 2, FINGER_D / 2)), new CANNON.Vec3(0.1, FINGER_CY, 0));
  gripperBody.gdoName = 'gripper';
  gripperBody.collisionResponse = $('tgResp').checked;
  gripperBody.position.set(grip.pos.x, grip.pos.y, grip.pos.z);
  world.addBody(gripperBody);
  applyGripGeometry();
}

// gripOpen = 指墊內側面到 TCP 的距離（半寬）
function applyGripGeometry() {
  const cx = gripOpen + FINGER_T / 2;
  gripper.fingerL.position.set(-cx, FINGER_CY, 0);
  gripper.fingerR.position.set(cx, FINGER_CY, 0);
  gripper.padL.position.set(-gripOpen + 0.002, 0.0, 0);
  gripper.padR.position.set(gripOpen - 0.002, 0.0, 0);
  if (gripperBody) {
    gripperBody.shapeOffsets[1].set(-cx, FINGER_CY, 0);
    gripperBody.shapeOffsets[2].set(cx, FINGER_CY, 0);
    gripperBody.updateBoundingRadius();
    gripperBody.aabbNeedsUpdate = true;
  }
}

function buildTrail() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
  geo.setDrawRange(0, 0);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
  line.frustumCulled = false;
  line.visible = $('tgTrail').checked;
  root.add(line);
  trail = { line, geo, n: 0, last: null };
}

function pushTrail(p) {
  if (!trail || curPhase < 0) return;
  if (trail.last && trail.last.distanceToSquared(p) < 0.003 * 0.003) return;
  if (trail.n >= TRAIL_MAX) {
    // 捲動：丟掉最舊的一半
    const pos = trail.geo.attributes.position.array, col = trail.geo.attributes.color.array;
    const half = TRAIL_MAX >> 1;
    pos.copyWithin(0, half * 3); col.copyWithin(0, half * 3);
    trail.n = TRAIL_MAX - half;
  }
  const carry = curPhase === 4 || curPhase === 5 || curPhase === 3;
  const c = carry ? COL_CARRY : COL_APPROACH;
  const i = trail.n * 3;
  const pos = trail.geo.attributes.position.array, col = trail.geo.attributes.color.array;
  pos[i] = p.x; pos[i + 1] = p.y; pos[i + 2] = p.z;
  col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  trail.n++;
  trail.last = p.clone();
  trail.geo.attributes.position.needsUpdate = true;
  trail.geo.attributes.color.needsUpdate = true;
  trail.geo.setDrawRange(0, trail.n);
}

function buildMarkers() {
  // 目前目標：脈動青色光環
  targetRing = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.125, 48), new THREE.MeshBasicMaterial({ color: 0x34d3ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.visible = false;
  targetRing.renderOrder = 3;
  root.add(targetRing);
  // 放置區
  dropMarks = [];
  tasks.forEach((t, i) => {
    if (t.skip) return;
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.13, 48), new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.11, 48), new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    g.add(ring, disc);
    g.position.set(t.drop[0], 0.003, t.drop[2]);
    const lbl = makeLabel(`#${i + 1} 放置區`, 'drop');
    lbl.position.set(0, 0.02, 0.15);
    lbl.center.set(0.5, 0);
    g.add(lbl);
    root.add(g);
    dropMarks.push(g);
  });
}

// ======================================================================
// BT 解析與驗證
// ======================================================================
function collectGraspNodes(bt) {
  const out = [];
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n.Node === 'FindGraspPoint') { out.push(n); return; }
    if (Array.isArray(n.Nodes)) n.Nodes.forEach(visit);
    if (Array.isArray(n.children)) n.children.forEach(visit);
  };
  visit(bt);
  return out;
}

function num3(v, d) {
  if (!Array.isArray(v) || v.length < 3) return d.slice();
  return [0, 1, 2].map((i) => (Number.isFinite(Number(v[i])) ? Number(v[i]) : d[i]));
}

function parseTasks(bt) {
  const warnings = [];
  const nodes = collectGraspNodes(bt);
  const list = nodes.map((n, i) => {
    const t = {
      index: i,
      target: String(n.Target ?? ''),
      offset: num3(n.offset_xyz, [0, 0, 0]),
      rot: num3(n.rot_euler, [0, 0, 0]),
      drop: num3(n.drop_xyz, [0.9, 0.15, 0]),
      skip: false, status: 'pending', grasp: null, placed: false,
      error: null, cycle: null, collisions: [], pairs: new Set(), progress: 0,
    };
    if (!objects[t.target]) {
      t.skip = true; t.status = 'skip'; t.grasp = 'SKIP';
      warnings.push(`任務 #${i + 1}：未知 Target「${t.target || '(空白)'}」→ 將略過`);
    } else if (objects[t.target].def.kind === 'tray') {
      t.skip = true; t.status = 'skip'; t.grasp = 'SKIP';
      warnings.push(`任務 #${i + 1}：「${t.target}」是托盤／容器，不能當 Target → 將略過`);
    }
    if (Math.abs(t.drop[0]) > 2 || Math.abs(t.drop[2]) > 2) {
      warnings.push(`任務 #${i + 1}：drop_xyz (${t.drop.join(', ')}) 超出工作範圍 |x|,|z| ≤ 2`);
    }
    return t;
  });
  if (!list.length) warnings.push('找不到任何 FindGraspPoint 節點。');
  return { list, warnings };
}

function showBtWarnings(warnings, okText) {
  const el = $('btMsg');
  if (warnings.length) {
    el.className = 'msg warn';
    el.innerHTML = warnings.map((w) => '⚠ ' + escapeHtml(w)).join('<br>');
  } else {
    el.className = 'msg ok';
    el.textContent = okText || '';
  }
}

// 與主程式交接：向開啟本分頁的主程式（window.opener）以 postMessage 要 BT，只接受同源、來自 opener 的回覆；
// 主程式嵌在跨站 iframe 時兩邊的 localStorage 會被分割，所以 localStorage 只作備援
function requestBTFromOpener(timeoutMs = 8000) {
  return new Promise((resolve) => {
    let op = null;
    try { op = window.opener; if (op && op.location.origin !== location.origin) op = null; } catch { op = null; }   // 只與同源的 opener 交接
    if (!op) { resolve(null); return; }
    let done = false, tm = 0;
    const finish = (v) => { if (done) return; done = true; clearTimeout(tm); window.removeEventListener('message', onMsg); resolve(v); };
    const onMsg = (e) => {
      if (e.origin !== location.origin || e.source !== op || !e.data || e.data.type !== 'gdo-bt') return;
      finish(e.data.bt && typeof e.data.bt === 'object' ? e.data.bt : null);
    };
    window.addEventListener('message', onMsg);
    tm = setTimeout(() => finish(null), timeoutMs);
    try { op.postMessage({ type: 'gdo-request-bt' }, location.origin); } catch { finish(null); }
  });
}
function readStoredBT() {
  try { const raw = localStorage.getItem('gdo_candidate_bt'); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
// 沙盒結果：postMessage 回傳給主程式（只送往同源），並寫入 localStorage 作為備援
function publishResult(obj) {
  // v5.2.2：帶上主程式開啟本分頁時給的交接編號（_handoff）；主程式只採用目前這一輪的結果
  if (btData && typeof btData._handoff === 'string') obj = { ...obj, handoff: btData._handoff };
  try { localStorage.setItem('gdo_sandbox_result', JSON.stringify(obj)); } catch {}
  try { if (window.opener) window.opener.postMessage({ type: 'gdo-sandbox-result', result: obj }, location.origin); } catch {}
}

async function loadInitialBT() {
  const bt = (await requestBTFromOpener()) || readStoredBT();
  return bt || { ...defaultBTData(), _trial: { sample_bt: true } };   // 直接開啟沙盒：內建預設範例
}

// ======================================================================
// 碰撞
// ======================================================================
function onBeginContact(e) {
  const a = e.bodyA, b = e.bodyB;
  if (!a || !b || curTask < 0 || mode !== 'run' && mode !== 'pause') return;
  const t = tasks[curTask];
  if (!t || t.skip) return;
  const tgt = objects[t.target]?.body;
  const nA = a.gdoName, nB = b.gdoName;
  let counted = false, other = null, self = null;
  if (a === gripperBody || b === gripperBody) {
    other = a === gripperBody ? b : a;
    if (other === tgt) return;
    self = gripperBody;
    counted = true;
  } else if (tgt && (a === tgt || b === tgt) && (curPhase === 3 || curPhase === 4 || (sceneDef && curPhase === 5 && !((a === tgt ? b : a).gdoName in containerAreas)))) {   // 依場景時，放置下降中搬運物件撞到其他物件也算碰撞
    other = a === tgt ? b : a;
    if (other.gdoName === 'ground' || other.gdoName === 'bin_floor' || other.gdoName === 'table') return;
    self = tgt;
    counted = true;
  }
  if (!counted) return;
  const key = [self.gdoName, other.gdoName].sort().join('|');
  if (t.pairs.has(key)) return;
  t.pairs.add(key);
  const rec = { a: self.gdoName, b: other.gdoName, phase: PHASES[curPhase] || '-', t: +(simTime - runStart).toFixed(3) };
  t.collisions.push(rec);
  addMark('hit', `碰撞 ${rec.a} ↔ ${rec.b}（${rec.phase}）`, other.gdoName);
  flash(other.gdoName);
  if (self !== gripperBody) flash(self.gdoName);
  logEvent(`碰撞：${rec.a} ↔ ${rec.b}（${rec.phase}）`, 'hit');
  if (pauseOnCollision) { pauseOnCollision = false; setTimeout(() => setPaused(true), 0); }
  toast(`⚠ 碰撞 ${rec.a} ↔ ${rec.b}`, true);
  renderTasks();
}

function flash(name) {
  const o = objects[name] || binParts[name];
  if (o) o.flashUntil = liveClock + 0.6;
}

// ======================================================================
// 時間 / 動作系統
// ======================================================================
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function checkToken(tok) { if (tok !== runToken) throw new AbortRun(); }

function moveTo(p, q, linSpeed, gripTo = null) {
  const tok = runToken;
  return new Promise((resolve, reject) => {
    const p0 = grip.pos.clone(), q0 = grip.quat.clone();
    const p1 = new THREE.Vector3(...p), q1 = q.clone();
    const dist = p0.distanceTo(p1);
    const ang = q0.angleTo(q1);
    const g0 = gripOpen, g1 = gripTo == null ? gripOpen : gripTo;
    const dur = Math.max(dist / linSpeed, ang / ANG_SPEED, Math.abs(g1 - g0) / GRIP_SPEED, 0.15);
    tweens.push({ start: simTime, dur, p0, p1, q0, q1, g0, g1, resolve, reject, tok });
  });
}

function setGrip(g) {
  return moveTo(grip.pos.toArray(), grip.quat, 1, g);
}

function wait(sec) {
  const tok = runToken;
  return new Promise((resolve, reject) => { waiters.push({ until: simTime + sec, resolve, reject, tok }); });
}

function updateTweens() {
  let resolved = false;
  if (tweens.length) {
    const tw = tweens[0];
    const k = Math.min(1, (simTime - tw.start) / tw.dur);
    const e = easeInOutCubic(k);
    grip.pos.lerpVectors(tw.p0, tw.p1, e);
    grip.quat.slerpQuaternions(tw.q0, tw.q1, e);
    const g = tw.g0 + (tw.g1 - tw.g0) * e;
    if (g !== gripOpen) { gripOpen = g; applyGripGeometry(); }
    if (k >= 1) { tweens.shift(); tw.resolve(); resolved = true; }
  }
  for (let i = waiters.length - 1; i >= 0; i--) {
    if (simTime >= waiters[i].until) { const w = waiters[i]; waiters.splice(i, 1); w.resolve(); resolved = true; }
  }
  return resolved;
}

function abortAll() {
  runToken++;
  const err = new AbortRun();
  tweens.forEach((t) => t.reject(err));
  waiters.forEach((w) => w.reject(err));
  tweens = []; waiters = [];
}

const _q = new THREE.Quaternion(), _qc = new THREE.Quaternion();
function driveGripperBody(dt) {
  // 以速度驅動 kinematic body（讓 LockConstraint 拿到正確速度），積分後再對齊目標姿態
  const b = gripperBody;
  b.velocity.set((grip.pos.x - b.position.x) / dt, (grip.pos.y - b.position.y) / dt, (grip.pos.z - b.position.z) / dt);
  _qc.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).invert();
  _q.copy(grip.quat).multiply(_qc);
  if (_q.w < 0) { _q.x = -_q.x; _q.y = -_q.y; _q.z = -_q.z; _q.w = -_q.w; }
  const angle = 2 * Math.acos(Math.min(1, _q.w));
  const s = Math.sqrt(1 - _q.w * _q.w);
  if (s < 1e-6 || angle < 1e-7) b.angularVelocity.set(0, 0, 0);
  else b.angularVelocity.set((_q.x / s) * angle / dt, (_q.y / s) * angle / dt, (_q.z / s) * angle / dt);
}
function snapGripperBody() {
  gripperBody.position.set(grip.pos.x, grip.pos.y, grip.pos.z);
  gripperBody.quaternion.set(grip.quat.x, grip.quat.y, grip.quat.z, grip.quat.w);
}

// 回傳 true 表示有動作完成 → 本幀停止子步，讓下一個動作（microtask）立刻銜接，不空轉
function physicsStep() {
  simTime += FIXED_DT;
  const resolved = updateTweens();
  driveGripperBody(FIXED_DT);
  world.step(FIXED_DT);
  snapGripperBody();
  if (mode === 'run' && (recStep++ & 3) === 0) recordSample();
  return resolved;
}

// ======================================================================
// 任務流程
// ======================================================================
const PLACE_TOL = 0.03;
function eulerQuat(r) { return new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ')); }

function halfWidthAlongGripX(body, quat = grip.quat) {
  body.updateAABB();
  const lb = body.aabb.lowerBound, ub = body.aabb.upperBound;
  const hx = (ub.x - lb.x) / 2, hy = (ub.y - lb.y) / 2, hz = (ub.z - lb.z) / 2;
  const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
  return Math.max(GRIP_MIN, Math.abs(ax.x) * hx + Math.abs(ax.y) * hy + Math.abs(ax.z) * hz);
}

function tcpInAABB(body, margin) {
  body.updateAABB();
  const lb = body.aabb.lowerBound, ub = body.aabb.upperBound, p = grip.pos;
  return p.x >= lb.x - margin && p.x <= ub.x + margin && p.y >= lb.y - margin && p.y <= ub.y + margin && p.z >= lb.z - margin && p.z <= ub.z + margin;
}

function setPhase(i) {
  curPhase = i;
  const t = tasks[curTask];
  if (t) t.progress = (i + 1) / PHASES.length;
  renderPhaseBar();
  renderTasks();
  updateStateChip();
  const bp = breakpoints.findIndex((b) => b.task === curTask && b.phase === PHASES[i]);
  if (bp >= 0) { breakpoints.splice(bp, 1); setPaused(true); }
}

async function runTask(t) {
  const tok = runToken;
  const o = objects[t.target];
  const body = o.body;
  const n = tasks.length;
  const [ox, oy, oz] = t.offset, [dx, dy, dz] = t.drop;
  const qGrasp = eulerQuat(t.rot), qZero = new THREE.Quaternion();
  const t0 = simTime;
  t.status = 'running';
  highlightTarget(t.target);
  logEvent(`[${t.index + 1}/${n}] 開始：${t.target}`);

  // 接近時張開：上限 GRIP_OPEN (0.25)，並依目標寬度 + 餘隙自動限制，避免手指掃到料箱牆或鄰近物件
  const openW = Math.min(GRIP_OPEN, halfWidthAlongGripX(body, qGrasp) + GRIP_CLEAR);
  setPhase(0);
  await moveTo([ox, SAFE_Y, oz], qGrasp, SPEED_FAST, openW); checkToken(tok);
  setPhase(1);
  await moveTo([ox, oy, oz], qGrasp, SPEED_FINE); checkToken(tok);

  setPhase(2);
  if (!tcpInAABB(body, 0.03)) {
    await setGrip(GRIP_MIN); checkToken(tok);
    return missTask(t, t0, tok, 'TCP 不在目標包圍盒內', [ox, SAFE_Y, oz], qGrasp, openW);
  }
  // 兩指需跨在物件兩側才能夾住（不再無條件黏住）；規則與預檢 graspOffset() 相同
  {
    body.updateAABB();
    const lb = body.aabb.lowerBound, ub = body.aabb.upperBound;
    const e = new THREE.Matrix4().makeRotationFromQuaternion(grip.quat).elements;   // 欄優先
    const m = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]];
    const g = graspOffset({ lo: [lb.x, lb.y, lb.z], hi: [ub.x, ub.y, ub.z] }, [grip.pos.x, grip.pos.y, grip.pos.z], m);
    if (g.s > g.sLim + 0.002 || g.p > g.pLim + 0.002) {
      await setGrip(GRIP_MIN); checkToken(tok);
      const why = g.s > g.sLim + 0.002
        ? `兩指無法跨在物件兩側（閉合方向偏移 ${(g.s * 100).toFixed(1)} cm ＞ ${(g.sLim * 100).toFixed(1)} cm）`
        : `兩指夾在物件邊緣（中心線偏移 ${(g.p * 100).toFixed(1)} cm ＞ ${(g.pLim * 100).toFixed(1)} cm）`;
      return missTask(t, t0, tok, why, [ox, SAFE_Y, oz], qGrasp, openW);
    }
  }
  const hw = halfWidthAlongGripX(body);
  await setGrip(hw); checkToken(tok);
  graspConstraint = new CANNON.LockConstraint(gripperBody, body);
  world.addConstraint(graspConstraint);
  await wait(0.15); checkToken(tok);
  const y0 = refPos(o).y;

  setPhase(3);
  await moveTo([ox, SAFE_Y, oz], qGrasp, SPEED_FINE); checkToken(tok);
  const dy0 = refPos(o).y - y0;
  if (dy0 < 0.2) {
    releaseConstraint();
    return missTask(t, t0, tok, `物件未跟隨上升（Δy=${dy0.toFixed(3)} m）`, null, null, openW);
  }
  t.grasp = 'OK';

  setPhase(4);
  await moveTo([dx, SAFE_Y, dz], qZero, SPEED_FAST); checkToken(tok);
  setPhase(5);
  await moveTo([dx, dy, dz], qZero, SPEED_FINE); checkToken(tok);
  setPhase(6);
  releaseConstraint();
  await setGrip(openW); checkToken(tok);
  setPhase(7);
  await moveTo([dx, SAFE_Y, dz], qZero, SPEED_FAST); checkToken(tok);
  await wait(0.6); checkToken(tok);

  const rp = refPos(o);
  const err = Math.hypot(rp.x - dx, rp.z - dz);
  t.error = err;
  t.placed = err < PLACE_TOL;   // 放置誤差容許 3 cm
  const cid = sceneDef ? containerAt(dx, dz) : null;
  if (cid) {   // 放進托盤／容器：最終位置在可放置區域內就算放置成功
    const a = containerAreas[cid];
    t.container = cid;
    t.placed = rp.x > a.lo[0] && rp.x < a.hi[0] && rp.z > a.lo[2] && rp.z < a.hi[2] && rp.y < a.top + 0.05;
  }
  t.status = t.placed ? 'ok' : 'offset';
  t.cycle = simTime - t0;
  t.progress = 1;
  o.label.element.classList.remove('target');
  if (t.placed) o.label.element.classList.add('done');
  logEvent(`[${t.index + 1}/${n}] ${t.placed ? '完成' : '放置偏差'}：${t.target}，誤差 ${(err * 100).toFixed(1)} cm，週期 ${t.cycle.toFixed(2)} s`, t.placed ? 'ok' : 'hit');
  if (!t.placed) addMark('miss', `放置偏差 ${t.target}`, t.target);
  if (!t.placed) toast(`放置偏差 ${t.target}：${(err * 100).toFixed(1)} cm`, true);
}

async function missTask(t, t0, tok, reason, liftTo, q, openW = GRIP_OPEN) {
  t.grasp = 'MISS';
  t.status = 'miss';
  addMark('miss', `抓取失敗 ${t.target}：${reason}`, t.target);
  logEvent(`[${t.index + 1}] 抓取失敗 MISS：${t.target} — ${reason}`, 'hit');
  toast(`✖ 抓取失敗 ${t.target}`, true);
  if (liftTo) { await moveTo(liftTo, q, SPEED_FINE); checkToken(tok); }
  await setGrip(openW); checkToken(tok);
  t.cycle = simTime - t0;
  t.progress = 1;
  objects[t.target]?.label.element.classList.remove('target');
}

function releaseConstraint() {
  if (graspConstraint) { world.removeConstraint(graspConstraint); graspConstraint = null; }
}

async function runAll() {
  const tok = runToken;
  runStart = simTime;
  initPos = {};
  for (const k in objects) { const p = refPos(objects[k], new THREE.Vector3()); initPos[k] = [p.x, p.y, p.z]; }
  report = null;
  setMode('run');
  logEvent(`開始執行排程：${tasks.length} 個任務`);
  publishResult({ state: 'running', total: tasks.length, ts: Date.now() });
  try {
    for (let i = 0; i < tasks.length; i++) {
      curTask = i;
      const t = tasks[i];
      if (t.skip) {
        logEvent(`[${i + 1}/${tasks.length}] 略過：未知 Target「${t.target}」`, 'hit');
        renderTasks();
        continue;
      }
      await runTask(t);
      checkToken(tok);
      renderTasks();
      if (stepMode && i < tasks.length - 1) { stepMode = false; setPaused(true); }
    }
    curPhase = -1; curTask = -1;
    highlightTarget(null);
    renderPhaseBar();
    await moveTo(HOME.toArray(), new THREE.Quaternion(), SPEED_FAST, GRIP_OPEN); checkToken(tok);
    stepMode = false;
    await finishRun();
  } catch (e) {
    if (e instanceof AbortRun || e?.name === 'AbortRun') return;
    console.warn('排程執行錯誤', e);
    logEvent('執行錯誤：' + e.message, 'hit');
    setMode('done');
  }
}

async function sha256Hex(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

async function finishRun() {
  recordSample();
  const totalTime = simTime - runStart;
  const collisions = tasks.reduce((s, t) => s + t.collisions.length, 0);
  const success = tasks.filter((t) => t.status === 'ok').length;
  const verdict = tasks.length > 0 && success === tasks.length && collisions === 0 ? 'PASS' : 'FAIL';
  const clauses = goalSpec && Array.isArray(goalSpec.clauses) && goalSpec.clauses.length ? goalSpec.clauses : null;
  const ctx = goalCtx();
  if (verdict === 'FAIL' && !ctx.runFailed) ctx.runFailed = tasks.length ? '任務未全部成功' : '沒有任務';
  const goalResult = evalGoal(clauses, tasks, true, totalTime, ctx);
  report = {
    gdo_sandbox: '5.0',
    generated_at: new Date().toISOString(),
    bt: btData,
    bt_sha256: await sha256Hex(JSON.stringify(btData)),
    tasks: tasks.map((t) => ({
      index: t.index,
      target: t.target,
      grasp: t.grasp || (t.skip ? 'SKIP' : 'MISS'),
      placed: !!t.placed,
      placement_error_m: t.error == null ? null : +t.error.toFixed(4),
      cycle_time_s: t.cycle == null ? null : +t.cycle.toFixed(3),
      collisions: t.collisions.map((c) => ({ ...c })),
      ...(t.container ? { container: t.container } : {}),
    })),
    ...(sceneDef ? { scene: sceneDef, objects_final: ctx.final, objects_bounds: ctx.bounds, objects_moved_m: ctx.moved } : {}),
    summary: { total: tasks.length, success, collisions, total_time_s: +totalTime.toFixed(2), verdict, ...(goalResult ? { goal: { met: goalResult.met, failed: goalResult.failed, unknown: goalResult.unknown, total: goalResult.total, all_met: goalResult.all_met, blocked: goalResult.blocked } } : {}) },
    goal: goalSpec ? goalSpec.goal || null : null,
    goal_clauses: clauses,
    goal_result: goalResult,
    static_check: check ? { errors: check.errors, warnings: check.warnings, findings: check.items.filter((x) => x.level !== 'ok').map((x) => ({ level: x.level, task: x.task, rule: x.rule, text: x.text })) } : null,
    ...(trialInfo && trialInfo.sample_bt ? { trial_note: TRIAL_NOTE } : {}),
  };
  setMode('done');
  renderReport();
  renderSummary();
  renderReplayBar();
  logEvent(`全部結束：${verdict}（成功 ${success}/${tasks.length}，碰撞 ${collisions}）`, verdict === 'PASS' ? 'ok' : 'hit');
  toast(verdict === 'PASS' ? `✔ 全部完成 — PASS` : `全部完成 — FAIL（成功 ${success}/${tasks.length}，碰撞 ${collisions}）`, verdict !== 'PASS');
  publishResult({ ...report.summary, ts: report.generated_at, bt_sha256: report.bt_sha256, sample_bt: !!(trialInfo && trialInfo.sample_bt) });
}

// ======================================================================
// 執行控制
// ======================================================================
function setMode(m) {
  mode = m;
  if (m !== 'pause') paused = false;
  updateStateChip();
  updatePlayButton();
}
function setPaused(p) {
  if (mode !== 'run' && mode !== 'pause') return;
  paused = p;
  mode = p ? 'pause' : 'run';
  updateStateChip();
  updatePlayButton();
}

function play() {
  if (mode === 'run') { setPaused(true); return; }
  if (mode === 'pause') { stepMode = false; setPaused(false); return; }
  if (mode === 'done') resetScene();
  stepMode = false;
  runAll();
}
function step() {
  if (mode === 'pause') { stepMode = true; setPaused(false); return; }
  if (mode === 'run') { stepMode = true; return; }
  if (mode === 'done') resetScene();
  stepMode = true;
  runAll();
}

function resetScene() {
  abortAll();
  releaseConstraint();
  // 清除 CSS2D 標籤 DOM
  root.traverse((o) => { if (o.isCSS2DObject && o.element.parentNode) o.element.remove(); });
  scene.remove(root);
  root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  root = new THREE.Group();
  scene.add(root);
  grip.pos.copy(HOME); grip.quat.identity();
  gripOpen = GRIP_OPEN;
  simTime = 0; acc = 0;
  curTask = -1; curPhase = -1;
  events = []; report = null; stepMode = false;
  replay = null; rec = { keys: [], samples: [], marks: [] }; recStep = 0;
  sceneDef = btData && btData._scene && typeof btData._scene === 'object' && Array.isArray(btData._scene.objects) ? normalizeScene(btData._scene).scene : null;
  buildWorld();
  initPos = {};
  for (const k in objects) { const p = refPos(objects[k], new THREE.Vector3()); initPos[k] = [p.x, p.y, p.z]; }
  renderObjChips();
  buildTrail();
  const parsed = parseTasks(btData);
  tasks = parsed.list;
  showBtWarnings(parsed.warnings, `已載入 ${tasks.length} 個任務。`);
  check = staticCheck(btData);
  renderCheck();
  renderTrialStrip();
  buildMarkers();
  setMode('idle');
  renderAll();
  renderReplayBar();
}

// ======================================================================
// UI
// ======================================================================
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// JSON 解析錯誤：中文說明＋行列位置，原始英文訊息放括號
function jsonErrorText(text, err) {
  const raw = String(err.message || err).replace(/\s*\(line \d+ column \d+\)/, '').replace(/ in JSON at position \d+/, '');
  let where = '';
  const m = /position (\d+)/.exec(err.message), lc = /line (\d+) column (\d+)/.exec(err.message);
  if (m) { const pre = text.slice(0, Number(m[1])).split('\n'); where = `第 ${pre.length} 行第 ${pre[pre.length - 1].length + 1} 欄：`; }
  else if (lc) where = `第 ${lc[1]} 行第 ${lc[2]} 欄：`;
  let zh = 'JSON 語法錯誤';
  if (/Unexpected end of JSON input|Unterminated string/i.test(raw)) zh = 'JSON 不完整：可能缺少結尾的括號或引號';
  else if (/Expected property name|Expected double-quoted property name/i.test(raw)) zh = '這裡應該是以雙引號包住的欄位名稱（常見原因：多了一個逗號）';
  else if (/Expected ',' or '}'/i.test(raw)) zh = '缺少逗號或右大括號 }';
  else if (/Expected ',' or ']'/i.test(raw)) zh = '缺少逗號或右中括號 ]';
  else if (/Bad control character/i.test(raw)) zh = '字串中有不允許的控制字元（例如未跳脫的換行）';
  else if (/Unexpected non-whitespace character after JSON/i.test(raw)) zh = 'JSON 結束後還有多餘的內容';
  else if (/Unexpected token|Unexpected character/i.test(raw)) zh = '這裡出現不預期的字元（常見原因：單引號、註解或少了引號）';
  return `${where}${zh}（${raw}）`;
}

let toastTimer = 0;
function toast(msg, bad = false) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast' + (bad ? ' bad' : ''); }, 2600);
}

function logEvent(text, cls = '') {
  events.unshift({ t: simTime - (runStart || 0), text, cls });
  if (events.length > 200) events.length = 200;
  renderEvents();
}

function renderEvents() {
  $('eventLog').innerHTML = events.map((e) => `<li class="${e.cls}" data-t="${Math.max(0, e.t).toFixed(3)}"><b>${Math.max(0, e.t).toFixed(2)}s</b>${escapeHtml(e.text)}</li>`).join('');
}

function renderPhaseBar() {
  $('phaseBar').innerHTML = PHASES.map((p, i) => {
    const cls = curPhase < 0 ? '' : i < curPhase ? 'done' : i === curPhase ? 'on' : '';
    return `<div class="ph ${cls}">${p}</div>`;
  }).join('');
}

function renderSummary() {
  const total = tasks.length;
  const success = tasks.filter((t) => t.status === 'ok').length;
  const col = tasks.reduce((s, t) => s + t.collisions.length, 0);
  const time = report ? report.summary.total_time_s : mode === 'idle' ? 0 : simTime - runStart;
  $('summaryStrip').innerHTML = [
    ['任務數', total], ['成功', `${success}/${total}`], ['碰撞', col], ['排程總時間', `${time.toFixed(1)} s`],
  ].map(([k, v]) => `<div class="kpi"><span>${k}</span><b>${v}</b></div>`).join('');
}

function renderTasks() {
  const ol = $('taskList');
  ol.innerHTML = tasks.map((t, i) => {
    const st = STATUS[t.status];
    const cardCls = ['task', i === curTask && (mode === 'run' || mode === 'pause') ? 'active' : '', t.status === 'ok' ? 'ok' : t.status === 'offset' || t.status === 'skip' ? 'warn' : t.status === 'miss' ? 'fail' : ''].join(' ');
    const err = t.error == null ? '–' : `${(t.error * 100).toFixed(1)} cm`;
    const cyc = t.cycle == null ? (t.status === 'running' ? '…' : '–') : `${t.cycle.toFixed(2)} s`;
    const pre = check ? check.items.filter((x) => x.task === i + 1 && x.level !== 'ok') : [];
    const preErr = pre.some((x) => x.level === 'err');
    const preChip = pre.length ? `<span class="pre ${preErr ? 'err' : ''}" title="${escapeHtml(pre.map((x) => x.text).join('\n'))}">預檢 ${preErr ? '✖' : '⚠'} ${pre.map((x) => x.rule).join('/')}</span>` : '';
    return `<li class="${cardCls}" data-i="${i}">
      <div class="row1"><span class="idx">#${i + 1}</span><span class="tgt">${escapeHtml(t.target || '(空白)')}</span><span class="st ${st.cls}">${st.text}</span></div>
      <div class="meta"><span>任務週期 ${cyc}</span><span>放置誤差 ${err}</span><span>碰撞 ${t.collisions.length}</span><span>放置 (${t.drop.map((v) => v.toFixed(2)).join(', ')})</span>${preChip}</div>
      <div class="bar" style="width:${Math.round((t.progress || 0) * 100)}%"></div>
    </li>`;
  }).join('');
  renderSummary();
}

function stateText() {
  const n = tasks.length;
  if (mode === 'idle') return 'IDLE · 就緒';
  if (mode === 'done' && replay) return `⏪ 回放 ${replay.t.toFixed(2)} s · ${report ? report.summary.verdict : ''}`;
  if (mode === 'done') return report ? `${report.summary.verdict} · 成功 ${report.summary.success}/${report.summary.total}${report.goal_result ? ` · 目標 達成 ${report.goal_result.met}／未達成 ${report.goal_result.failed}／無法檢查 ${report.goal_result.unknown}` : ''}` : 'DONE';
  const t = tasks[curTask];
  const ph = curPhase >= 0 ? PHASES[curPhase] : '回原點';
  const head = t ? `[${curTask + 1}/${n}] ${ph} ${t.target}` : `${ph}`;
  return (mode === 'pause' ? '⏸ ' : '') + head;
}

function updateStateChip() {
  const chip = $('stateChip');
  let cls = '';
  if (mode === 'run') cls = 'run';
  else if (mode === 'pause') cls = 'pause';
  else if (mode === 'done') cls = report && report.summary.verdict === 'PASS' && (!report.goal_result || report.goal_result.all_met) ? 'ok' : 'bad';
  chip.className = 'state-chip ' + cls;
  $('stateText').textContent = stateText();
  if (!report) renderReport();
}

function updatePlayButton() {
  const b = $('btnPlay');
  const running = mode === 'run';
  b.querySelector('.ico').textContent = running ? '⏸' : mode === 'done' ? '■' : '▶';
  b.querySelector('.lbl').textContent = running ? '暫停' : mode === 'pause' ? '繼續' : mode === 'done' ? '已結束（重新執行）' : '執行排程';
  b.title = mode === 'done' ? '已結束；按此重置並重新執行 (Space)' : '執行 / 暫停 (Space)';
}

function renderReport() {
  const box = $('verdictBox'), badge = $('reportBadge');
  if (!report) {
    const live = mode === 'run' || mode === 'pause';
    box.className = 'verdict' + (live ? ' live' : '');
    const n = Math.min(tasks.length, Math.max(1, curTask + 1));
    box.innerHTML = live ? `${mode === 'run' ? '執行中' : '已暫停'}（目前第 ${curTask >= 0 ? n : tasks.filter((t) => t.status !== 'pending').length || 1}／${tasks.length} 個任務）<small>執行結束後產生驗證報告</small>` : '尚未執行';
    badge.className = 'badge'; badge.textContent = '';
    $('reportPre').textContent = '';
    $('btnExport').disabled = true;
    return;
  }
  const s = report.summary, pass = s.verdict === 'PASS';
  box.className = 'verdict ' + (pass ? 'pass' : 'fail');
  const GRASP_TXT = { OK: '', MISS: '抓取失敗', SKIP: '略過' };
  const lines = report.tasks.map((t) => {
    const st = t.grasp !== 'OK' ? GRASP_TXT[t.grasp] : t.placed ? '完成' : '放置偏差';
    const ok = t.grasp === 'OK' && t.placed && !t.collisions.length;
    const col = t.collisions.length ? ` · 碰撞 ${t.collisions.map((c) => c.b).join('、')}` : '';
    return `<div class="vt ${ok ? 'ok' : 'bad'}"><span>#${t.index + 1} ${escapeHtml(t.target)}</span><b>${st}${col}</b></div>`;
  }).join('');
  const sc = report.static_check;
  const scLine = sc ? `<div class="vcheck ${sc.errors ? 'bad' : sc.warnings ? 'warn' : 'ok'}">靜態預檢：${sc.errors ? `錯誤 ${sc.errors} · ` : ''}${sc.warnings ? `警告 ${sc.warnings}` : '無警告'}${sc.findings.length ? `<ul>${sc.findings.map((f) => `<li>${escapeHtml(f.text)}</li>`).join('')}</ul>` : ''}</div>` : '';
  const gr = report.goal_result;
  const ICON = { pass: '✔', fail: '✘', pending: '⏳', unknown: '？' };
  const goalBlock = gr
    ? `<div class="vgoal ${gr.all_met ? 'ok' : 'bad'}"><div class="vgh">目標達成對照：${escapeHtml(goalSummary(gr))} ${gr.all_met ? '✔' : '✘'}</div>${report.goal ? `<div class="vgt">「${escapeHtml(report.goal)}」</div>` : ''}${gr.items.map((x) => `<div class="vg ${x.status}"><i>${ICON[x.status]}</i><span><b>${escapeHtml(x.id)} ${escapeHtml(x.clause)}</b><small>${escapeHtml(x.evidence)}</small></span></div>`).join('')}</div>`
    : report.goal ? `<div class="vgoal none"><div class="vgh">目標未拆解，無法對照</div><div class="vgt">「${escapeHtml(report.goal)}」</div></div>` : '';
  const trialLine = report.trial_note ? `<div class="vtrial">${escapeHtml(report.trial_note)}</div>` : '';
  const goalAll = gr && gr.all_met;
  const goalLine = gr ? `<div class="vgline ${goalAll ? 'ok' : 'bad'}">目標 ${goalAll ? `全部達成（${gr.met}/${gr.total}）` : `未全部達成：${escapeHtml(goalSummary(gr))}`}<small>「行為樹 PASS／FAIL」表示行為樹能否執行；「目標」表示有沒有完成使用者的目標</small></div>` : '';
  const simNote = report.scene ? '<div class="vtrial">沙盒以簡化形狀與單張照片估計的位置進行，結果僅供評估行為樹的可行性，不代表實機結果。</div>' : '';
  box.innerHTML = `${gr ? '行為樹 ' : ''}${s.verdict}<small>成功 ${s.success}/${s.total} · 碰撞 ${s.collisions} · 排程總時間 ${s.total_time_s} s</small>${goalLine}${trialLine}${simNote}${goalBlock}<div class="vtasks">${lines}</div>${scLine}`;
  badge.className = 'badge ' + (pass ? 'pass' : 'fail');
  badge.textContent = s.verdict;
  $('reportPre').textContent = JSON.stringify(report, null, 2);
  $('btnExport').disabled = false;
}

// 語意目標文字條：畫面上方固定顯示語意目標，每完成一個任務，對應的子句打勾
const goalBar = document.createElement('div');
goalBar.id = 'goalBar';
goalBar.className = 'overlay';
goalBar.hidden = true;
let goalSig = '';
function updateGoalBar() {
  const clauses = goalSpec && Array.isArray(goalSpec.clauses) && goalSpec.clauses.length ? goalSpec.clauses : null;
  if (!goalBar.parentNode) $('toast').parentNode.appendChild(goalBar);
  if (!goalSpec || (!clauses && !goalSpec.goal)) { if (!goalBar.hidden) { goalBar.hidden = true; goalSig = ''; } return; }
  const done = mode === 'done';
  const gctx = goalCtx();
  const res = clauses || gctx.unverifiable.length ? evalGoal(clauses, tasks, done, report ? report.summary.total_time_s : simTime - runStart, gctx) : null;
  const sig = JSON.stringify([goalSpec.goal, res && res.items.map((x) => x.status)]);
  if (sig === goalSig && !goalBar.hidden) return;
  goalSig = sig;
  goalBar.hidden = false;
  const ICON = { pass: '✔', fail: '✘', pending: '…', unknown: '？' };
  goalBar.innerHTML = `<div class="gb-goal"><span>🎯 語意目標</span>「${escapeHtml(goalSpec.goal || '')}」${res ? `<b class="${res.all_met ? 'ok' : ''}" title="${escapeHtml(goalSummary(res))}">達成 ${res.met}／未達成 ${res.failed}／無法檢查 ${res.unknown}</b>` : ''}</div>`
    + (res ? `<div class="gb-cl">${res.items.map((x) => `<span class="${x.status}" title="${escapeHtml(x.evidence)}"><i>${ICON[x.status]}</i>${escapeHtml(x.id)} ${escapeHtml(x.clause)}</span>`).join('')}</div>` : '<div class="gb-cl"><span class="pending">目標未拆解，無法對照</span></div>');
}

function renderObjChips() {
  const ids = Object.keys(objects).length ? Object.keys(objects) : TARGET_IDS;
  $('objChips').innerHTML = ids.map((id) => `<span data-id="${escapeHtml(id)}" title="${escapeHtml((objects[id] && objects[id].def.label) || id)}">${escapeHtml(id)}</span>`).join('');
}

function renderAll() {
  renderPhaseBar(); renderTasks(); renderEvents(); renderReport(); updateStateChip(); updatePlayButton();
}

function highlightTarget(id) {
  for (const k in objects) objects[k].label.element.classList.remove('target');
  if (id && objects[id]) objects[id].label.element.classList.add('target');
  targetRing.visible = !!id;
  targetRing.userData.id = id;
}

// ======================================================================
// 攝影機
// ======================================================================
const CAMS = {
  iso: { pos: [2.15, 1.75, 2.2], tgt: [0, 0.28, 0] },
  top: { pos: [0, 3.2, 0.001], tgt: [0, 0, 0] },
  front: { pos: [0, 0.9, 3.1], tgt: [0, 0.35, 0] },
  side: { pos: [3.1, 0.9, 0], tgt: [0, 0.35, 0] },
};
let camTween = null;
function tweenCamera(pos, tgt, dur = 0.6) {
  camTween = { t0: clockNow(), dur: dur * 1000, p0: camera.position.clone(), p1: new THREE.Vector3(...pos), c0: controls.target.clone(), c1: new THREE.Vector3(...tgt) };
}
// v5.2：俯視／正視／側視依場景範圍與視窗比例自動縮放（原本固定距離，寬螢幕時場景顯得太小）
function fitCam(name) {
  const c = CAMS[name];
  if (!c || name === 'iso') return c;
  const W = 1.24, D = 0.94, H = 0.55;                 // 桌面／料箱範圍（公尺）與主要物件高度
  const vt = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), asp = Math.max(0.3, camera.aspect || 1), m = 1.12;
  const need = (horiz, vert) => Math.max(vert / 2 / vt, horiz / 2 / (vt * asp)) * m;
  if (name === 'top') return { pos: [0, need(W, D) + 0.1, 0.001], tgt: [0, 0, 0] };
  if (name === 'front') { const d = need(W, H) + D / 2; return { pos: [0, 0.3 + d * 0.12, d], tgt: [0, 0.25, 0] }; }
  if (name === 'side') { const d = need(D, H) + W / 2; return { pos: [d, 0.3 + d * 0.12, 0], tgt: [0, 0.25, 0] }; }
  return c;
}
function setCam(name) {
  const c = fitCam(name);
  if (!c) return;
  document.querySelectorAll('#camSeg button').forEach((b) => b.classList.toggle('on', b.dataset.cam === name));
  tweenCamera(c.pos, c.tgt);
}
function focusObject(id) {
  const o = objects[id];
  if (!o) return;
  const p = refPos(o, new THREE.Vector3());
  tweenCamera([p.x + 0.7, p.y + 0.6, p.z + 0.75], [p.x, p.y, p.z]);
}

// ======================================================================
// 主迴圈
// ======================================================================
let lastFrame = clockNow();
let liveClock = 0;   // 非暫停時才前進的實際時間（碰撞閃紅等效果用，暫停時凍結）
let fpsAcc = 0, fpsN = 0, fpsShown = 0, fpsT = clockNow();
let hudT = 0;
const _v = new THREE.Vector3();

let goalBarT = -1e9;
function frame(now) {
  now = now ?? clockNow();
  // v5.2：目標條每 0.25 秒更新一次（原本每幀重算目標對照與物件位置）
  if (now - goalBarT > 250) { goalBarT = now; updateGoalBar(); }
  const dtReal = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  fpsN++;
  if (now - fpsT > 500) { fpsShown = (fpsN * 1000) / (now - fpsT); fpsN = 0; fpsT = now; }

  if (replay) {
    liveClock += dtReal;
    if (replay.playing) {
      const end = rpEnd();
      const t1 = Math.min(end, replay.t + dtReal * speed);
      for (const m of rec.marks) if (m.t > replay.t && m.t <= t1) { flash(m.obj); if (m.kind === 'hit') toast('⚠ ' + m.text, true); }
      seekReplay(t1, true);
      if (t1 >= end) { replay.playing = false; renderReplayBar(); }
    }
  } else if (mode === 'done') {
    liveClock += dtReal;   // 執行結束：結果已定，模擬時間不再前進（SIM t 停止）
  } else if (!paused) {
    liveClock += dtReal;
    acc += dtReal * speed;
    let n = 0;
    while (acc >= FIXED_DT && n < MAX_SUBSTEPS) { acc -= FIXED_DT; n++; if (physicsStep()) break; }
    if (n >= MAX_SUBSTEPS) acc = 0;
  }

  // 同步網格
  for (const k in objects) {
    const o = objects[k];
    o.mesh.position.copy(o.body.position);
    o.mesh.quaternion.copy(o.body.quaternion);
    o.body.updateAABB();
    const rp = refPos(o);
    o.label.position.set(rp.x, o.body.aabb.upperBound.y + 0.03, rp.z);
    const flashing = o.flashUntil > liveClock;
    for (const m of o.mats) m.emissive.setHex(flashing ? 0xaa1020 : 0x000000);
  }
  for (const k in binParts) {
    const bp = binParts[k], on = bp.flashUntil > liveClock;
    for (const m of bp.mats) { m.emissive.setHex(on ? 0xcc1828 : 0x000000); m.opacity = on ? 0.6 : bp.baseOpacity; }
  }
  gripper.group.position.copy(grip.pos);
  gripper.group.quaternion.copy(grip.quat);
  const pa = gripper.projLine.geometry.attributes.position;
  pa.setXYZ(0, grip.pos.x, grip.pos.y, grip.pos.z);
  pa.setXYZ(1, grip.pos.x, 0.002, grip.pos.z);
  pa.needsUpdate = true;
  gripper.projLine.computeLineDistances();
  gripper.projDot.position.set(grip.pos.x, 0.002, grip.pos.z);
  if (mode === 'run' || mode === 'pause') pushTrail(grip.pos);

  if (targetRing.visible && objects[targetRing.userData.id]) {
    const ro = objects[targetRing.userData.id], b = ro.body, rp = refPos(ro);
    const pulse = 1 + 0.12 * Math.sin(now / 180);
    targetRing.position.set(rp.x, 0.004 + (b.aabb.lowerBound.y > 0.03 ? b.aabb.lowerBound.y - 0.01 : BIN_FLOOR_TOP + 0.002), rp.z);
    targetRing.scale.setScalar(pulse * Math.max(1, halfExtentXZ(b) / 0.11));
    targetRing.material.opacity = 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(now / 180));
  }

  // 攝影機
  if (camTween) {
    const k = Math.min(1, (now - camTween.t0) / camTween.dur), e = easeInOutCubic(k);
    camera.position.lerpVectors(camTween.p0, camTween.p1, e);
    controls.target.lerpVectors(camTween.c0, camTween.c1, e);
    if (k >= 1) camTween = null;
  } else if ($('tgFollow').checked) {
    _v.copy(grip.pos);
    controls.target.lerp(_v, 1 - Math.exp(-dtReal * 4));
  }
  controls.update();

  if (now - hudT > 80) { hudT = now; updateHud(); }
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  declutterLabels();
}

// 物件標籤去重疊：依螢幕位置由下往上排，與已放好的標籤重疊就往上錯開（只改 CSS 位移，不影響物理與結果）
function declutterLabels() {
  if (labelRenderer.domElement.style.display === 'none') return;
  const els = [];
  for (const k in objects) els.push(objects[k].label.element);
  for (const g of dropMarks) g.traverse((o) => { if (o.isCSS2DObject) els.push(o.element); });
  const items = [];
  for (const e of els) {
    if (!e.isConnected || e.style.display === 'none') continue;
    const prev = parseFloat(e.style.marginTop) || 0;
    const r = e.getBoundingClientRect();
    items.push({ e, prev, l: r.left, r: r.right, t: r.top - prev, b: r.bottom - prev });
  }
  items.sort((a, b) => b.b - a.b);
  const placed = [];
  for (const it of items) {
    let shift = 0;
    for (let guard = 0; guard < 24; guard++) {
      const hit = placed.find((p) => it.l < p.r && it.r > p.l && it.t - shift < p.b && it.b - shift > p.t);
      if (!hit) break;
      shift = it.b - hit.t + 2;
    }
    placed.push({ l: it.l, r: it.r, t: it.t - shift, b: it.b - shift });
    const v = shift ? `${-shift}px` : '';
    if (it.e.style.marginTop !== v) it.e.style.marginTop = v;
    it.e.classList.toggle('shifted', shift > 0);
  }
}

const _ref = new THREE.Vector3(), _bq = new THREE.Quaternion();
function refPos(o, out = _ref) {
  _bq.set(o.body.quaternion.x, o.body.quaternion.y, o.body.quaternion.z, o.body.quaternion.w);
  return out.copy(o.refOffset).applyQuaternion(_bq).add(o.body.position);
}

function halfExtentXZ(b) {
  const lb = b.aabb.lowerBound, ub = b.aabb.upperBound;
  return Math.max(ub.x - lb.x, ub.z - lb.z) / 2;
}

function updateHud() {
  const t = tasks[curTask];
  $('hudTask').textContent = t ? `#${curTask + 1} ${t.target}` : '–';
  $('hudX').textContent = grip.pos.x.toFixed(3);
  $('hudY').textContent = grip.pos.y.toFixed(3);
  $('hudZ').textContent = grip.pos.z.toFixed(3);
  $('hudGrip').textContent = `${Math.round(gripOpen * 2000)} mm`;
  // SIM t＝本次排程開始後的模擬時間（待機時為 0；結束後停在排程總時間）
  $('hudT').textContent = replay ? `⏪ ${replay.t.toFixed(2)} s` : mode === 'idle' ? '0.00 s' : `${(report ? report.summary.total_time_s : simTime - runStart).toFixed(2)} s`;
  $('hudFps').textContent = fpsShown ? fpsShown.toFixed(0) : '–';
  if (mode === 'run' || mode === 'pause') {
    if (mode === 'run') renderSummary();
    updateStateChip();
  }
}

let lastRaf = performance.now();
function raf(now) { lastRaf = performance.now(); frame(now); requestAnimationFrame(raf); }
// 背景分頁（網址帶 bg=1）可能沒有 rAF → 以計時器驅動；一般視窗只用 rAF，避免軟體渲染時重複加幀
if (new URLSearchParams(location.search).get('bg') === '1') {
  setInterval(() => { if (performance.now() - lastRaf > 300 && performance.now() - lastFrame > 40) frame(performance.now()); }, 50);
}

function onResize() {
  const w = host.clientWidth || 1, h = host.clientHeight || 1;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  labelRenderer.setSize(w, h);
}
new ResizeObserver(onResize).observe(host);
window.addEventListener('resize', onResize);

// ======================================================================
// 事件繫結
// ======================================================================
$('btnPlay').addEventListener('click', play);
$('btnStep').addEventListener('click', step);
$('btnReset').addEventListener('click', () => { resetScene(); toast('場景已重置'); });
document.querySelectorAll('#speedSeg button').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
function setSpeed(s) {
  speed = s;
  document.querySelectorAll('#speedSeg button').forEach((x) => x.classList.toggle('on', Number(x.dataset.speed) === s));
}
document.querySelectorAll('#camSeg button').forEach((b) => b.addEventListener('click', () => setCam(b.dataset.cam)));
$('tgLabels').addEventListener('change', (e) => { labelRenderer.domElement.style.display = e.target.checked ? '' : 'none'; });
$('tgTrail').addEventListener('change', (e) => { if (trail) trail.line.visible = e.target.checked; });
$('tgShadow').addEventListener('change', (e) => { sun.castShadow = e.target.checked; });
$('tgResp').addEventListener('change', (e) => { if (gripperBody) gripperBody.collisionResponse = e.target.checked; });

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
function switchTab(name) {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x.id === 'tab-' + name));
}

$('taskList').addEventListener('click', (e) => {
  const li = e.target.closest('.task');
  if (!li) return;
  const t = tasks[Number(li.dataset.i)];
  if (t && objects[t.target]) { $('tgFollow').checked = false; focusObject(t.target); }
});

$('objChips').addEventListener('click', (e) => {
  const id = e.target.dataset?.id;
  if (!id) return;
  const ta = $('btInput');
  const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? s;
  ta.value = ta.value.slice(0, s) + id + ta.value.slice(en);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = s + id.length;
});

const TRIAL_NOTE = '此結果針對內建範例任務，不代表已完成你輸入的目標。';
const stripMeta = (bt) => JSON.stringify(bt && typeof bt === 'object' ? Object.fromEntries(Object.entries(bt).filter(([k]) => !k.startsWith('_'))) : bt);
function renderTrialStrip() {
  const el = $('trialStrip');
  const lines = [];
  if (check && check.errors) lines.push('<span class="fail">此 BT 未通過模擬前預檢，以下為失敗示範。</span>');
  if (trialInfo && trialInfo.sample_bt) lines.push(escapeHtml(TRIAL_NOTE));
  if (sceneDef) lines.push('沙盒以簡化形狀與單張照片估計的位置進行，結果僅供評估行為樹的可行性，不代表實機結果。');
  el.innerHTML = lines.map((l) => `<span>${l}</span>`).join('');
  el.hidden = !lines.length;
}
function applyBT(bt, source) {
  btData = bt;
  goalSpec = bt && bt._goal && typeof bt._goal === 'object' ? bt._goal : null;
  trialInfo = bt && bt._trial && typeof bt._trial === 'object' ? bt._trial : null;
  $('btInput').value = JSON.stringify(bt, null, 2);
  resetScene();
  const unknown = tasks.filter((t) => t.skip).length;
  if (source) logEvent(`已套用 BT（${source}）：${tasks.length} 個任務${unknown ? `，${unknown} 個將略過` : ''}`);
}

$('btnApply').addEventListener('click', () => {
  let parsed;
  try { parsed = JSON.parse($('btInput').value); } catch (e) {
    $('btMsg').className = 'msg err';
    $('btMsg').textContent = 'JSON 解析失敗：' + jsonErrorText($('btInput').value, e);
    return;
  }
  if (!parsed || typeof parsed !== 'object') { $('btMsg').className = 'msg err'; $('btMsg').textContent = '格式錯誤：需為 JSON 物件。'; return; }
  if (stripMeta(parsed) !== stripMeta(btData)) { parsed._trial = { ...(parsed._trial || {}), sample_bt: false }; delete parsed._handoff; }   // 手動改過任務 → 不再是內建範例，也不是主程式交接的那一棵
  try { localStorage.setItem('gdo_candidate_bt', JSON.stringify(parsed)); } catch {}
  applyBT(parsed, '手動');
  if (!$('btMsg').classList.contains('warn')) $('btMsg').textContent = `已套用，共 ${tasks.length} 個任務。按「執行排程」開始。`;
});
$('btnFromMain').addEventListener('click', async () => {
  const bt = (await requestBTFromOpener()) || readStoredBT();
  if (!bt) { $('btMsg').className = 'msg warn'; $('btMsg').textContent = '主程式尚未提供 Candidate BT。'; return; }
  applyBT(bt, '主程式');
});
$('btnDefault').addEventListener('click', () => {
  $('btInput').value = JSON.stringify(defaultBTData(), null, 2);
  $('btMsg').className = 'msg';
  $('btMsg').textContent = '已填入預設範例，按「套用 JSON」生效。';
});

$('btnExport').addEventListener('click', () => {
  if (!report) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  a.download = `gdo-sandbox-report-${report.generated_at.replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  showEmbedExportNote();
});
// v5.2.2：主程式嵌在別的網站裡（例如 Hugging Face Space 頁面）時，下載可能被外框的 iframe 設定擋下且沒有任何提示 → 一律附上說明與完整頁面連結
function openerFramed() {
  try { return !!window.opener && window.opener !== window.opener.top; } catch { return false; }
}
function showEmbedExportNote() {
  if (!openerFramed() && window.self === window.top) return;
  let el = document.getElementById('exportEmbedNote');
  if (!el) {
    el = document.createElement('div');
    el.id = 'exportEmbedNote';
    el.className = 'msg warn';
    $('btnExport').insertAdjacentElement('afterend', el);
  }
  const full = new URL('index.html', location.href).href;
  el.innerHTML = `主程式嵌在其他網站的頁面中，瀏覽器可能不允許下載。若沒有出現下載，請<a href="${escapeHtml(full)}" target="_blank" rel="noopener">在新分頁開啟完整頁面</a>，重新執行後再匯出。`;
}

window.addEventListener('keydown', (e) => {
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'TEXTAREA' || tag === 'INPUT' && document.activeElement.type !== 'checkbox' || tag === 'SELECT') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (e.code === 'Space') { e.preventDefault(); play(); }
  else if (k === 'n') step();
  else if (k === 'r') { resetScene(); toast('場景已重置'); }
  else if (k === '1') setCam('iso');
  else if (k === '2') setCam('top');
  else if (k === '3') setCam('front');
  else if (k === '4') setCam('side');
  else if (k === 'l') { const c = $('tgLabels'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); }
  else if (k === 't') { const c = $('tgTrail'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); }
  else if (e.key === '[') jumpFail(-1);
  else if (e.key === ']') jumpFail(1);
});

// 展示案例下拉選單：切換即重置並載入（展示檔放在 demo/，與程式一起提供）
async function loadDemo(name) {
  if (!name) return;
  try {
    const res = await fetch(`demo/${name}.json`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const bt = await res.json();
    bt._trial = { sample_bt: true };   // 內建展示案例
    if (mode === 'run' || mode === 'pause') abortAll();
    applyBT(bt, '展示案例');
    const d = bt._demo || {};
    toast(`🎬 ${d.title || name}`);
    if (d.note) logEvent(`展示說明：${d.note}`);
  } catch (e) {
    toast('展示檔載入失敗：' + e.message, true);
  }
}
$('demoSel').addEventListener('change', (e) => { loadDemo(e.target.value); e.target.blur(); });

// ======================================================================
// BT 靜態預檢顯示（規則在 bt_check.js；概念參考 BTGenBot bt_validator）
// ======================================================================
const checkBox = document.createElement('div');
checkBox.id = 'checkBox';
checkBox.className = 'check-box';
$('btMsg').after(checkBox);
function renderCheck() {
  if (!check) { checkBox.innerHTML = ''; return; }
  const head = check.errors ? `<b class="bad">✖ 靜態預檢：錯誤 ${check.errors}、警告 ${check.warnings}（主程式 Step 5 模擬前預檢會退回；沙盒仍可執行觀察）</b>`
    : check.warnings ? `<b class="warn">⚠ 靜態預檢：警告 ${check.warnings}（不影響預檢結果，仍以物理驗證為準）</b>`
    : `<b class="ok">✔ 靜態預檢通過（${check.tasks} 個任務）</b>`;
  const ICON = { ok: '✔', warn: '⚠', err: '✖' };
  checkBox.innerHTML = head + `<ul>${check.items.map((x) => `<li class="${x.level}"><i>${ICON[x.level]}</i><span class="rule">${escapeHtml(x.rule)}</span>${escapeHtml(x.text)}</li>`).join('')}</ul>`;
}

// ======================================================================
// 執行回放：每 4 個物理步（模擬時間 30 Hz）記錄夾爪與物件姿態；結束後可拖曳、播放、跳到失敗事件
// 概念參考 klein-bt（record and rewind、step to previous failure）與 rerun 時間軸；程式為 GDO 自行實作
// ======================================================================
function recordSample() {
  if (!rec.keys.length) rec.keys = Object.keys(objects);
  const b = new Float32Array(rec.keys.length * 7);
  rec.keys.forEach((k, i) => {
    const o = objects[k].body;
    b.set([o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], i * 7);
  });
  rec.samples.push({ t: simTime - runStart, g: [grip.pos.x, grip.pos.y, grip.pos.z, grip.quat.x, grip.quat.y, grip.quat.z, grip.quat.w], o: gripOpen, b, task: curTask, ph: curPhase });
}
function addMark(kind, text, obj) {
  rec.marks.push({ t: +(simTime - runStart).toFixed(3), kind, text, obj, task: curTask });
}

const replayBar = document.createElement('div');
replayBar.className = 'overlay tc';
replayBar.innerHTML = `<div class="replay" id="replayBar">
  <span class="rp-tag">⏪ 回放</span>
  <button id="rpPrev" title="上一個失敗事件 ([)">⏮ 失敗</button>
  <button id="rpPlay" title="播放 / 暫停回放">▶</button>
  <div class="rp-track"><input type="range" id="rpSlider" min="0" max="1000" value="1000"><div class="rp-marks" id="rpMarks"></div></div>
  <button id="rpNext" title="下一個失敗事件 (])">失敗 ⏭</button>
  <span class="rp-time" id="rpTime">–</span>
  <button id="rpExit" title="結束回放，回到最終狀態">✕</button>
</div>`;
$('viewport').appendChild(replayBar);
function rpEnd() { return rec.samples.length ? rec.samples[rec.samples.length - 1].t : 0; }

function renderReplayBar() {
  const show = mode === 'done' && rec.samples.length > 1;
  replayBar.style.display = show ? '' : 'none';
  if (!show) return;
  const end = rpEnd(), t = replay ? replay.t : end;
  $('rpSlider').value = String(Math.round((t / (end || 1)) * 1000));
  $('rpTime').textContent = `${t.toFixed(2)} / ${end.toFixed(2)} s`;
  $('rpPlay').textContent = replay && replay.playing ? '⏸' : '▶';
  $('replayBar').classList.toggle('on', !!replay);
  const fails = rec.marks.length;
  $('rpPrev').disabled = !fails; $('rpNext').disabled = !fails;
  $('rpMarks').innerHTML = rec.marks.map((m, i) => `<i class="${m.kind}" data-i="${i}" style="left:${((m.t / (end || 1)) * 100).toFixed(2)}%" title="${m.t.toFixed(2)} s · ${escapeHtml(m.text)}"></i>`).join('');
}

const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
function seekReplay(t, keepPlaying = false) {
  if (mode !== 'done' || rec.samples.length < 2) return;
  const S = rec.samples, end = rpEnd();
  t = Math.max(0, Math.min(end, Number(t) || 0));
  if (!replay) { replay = { t, playing: false }; abortAll(); }
  replay.t = t;
  if (!keepPlaying) replay.playing = false;
  let lo = 0, hi = S.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (S[mid].t <= t) lo = mid; else hi = mid; }
  const a = S[lo], b = S[hi], k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  rec.keys.forEach((key, i) => {
    const o = objects[key]; if (!o) return;
    const j = i * 7;
    _pa.set(a.b[j], a.b[j + 1], a.b[j + 2]).lerp(_pb.set(b.b[j], b.b[j + 1], b.b[j + 2]), k);
    _qa.set(a.b[j + 3], a.b[j + 4], a.b[j + 5], a.b[j + 6]).slerp(_qb.set(b.b[j + 3], b.b[j + 4], b.b[j + 5], b.b[j + 6]), k);
    o.body.position.set(_pa.x, _pa.y, _pa.z);
    o.body.quaternion.set(_qa.x, _qa.y, _qa.z, _qa.w);
    o.body.velocity.set(0, 0, 0); o.body.angularVelocity.set(0, 0, 0);
  });
  grip.pos.set(a.g[0], a.g[1], a.g[2]).lerp(_pb.set(b.g[0], b.g[1], b.g[2]), k);
  grip.quat.set(a.g[3], a.g[4], a.g[5], a.g[6]).slerp(_qb.set(b.g[3], b.g[4], b.g[5], b.g[6]), k);
  snapGripperBody();
  gripOpen = a.o + (b.o - a.o) * k; applyGripGeometry();
  const smp = k < 0.5 ? a : b;
  if (smp.ph !== curPhase || smp.task !== curTask) { curPhase = smp.ph; curTask = smp.task; renderPhaseBar(); }
  updateStateChip();
  renderReplayBar();
}
function toggleReplayPlay() {
  if (mode !== 'done' || rec.samples.length < 2) return;
  if (!replay || (!replay.playing && replay.t >= rpEnd() - 1e-3)) seekReplay(0);
  replay.playing = !replay.playing;
  renderReplayBar();
}
function jumpFail(dir) {
  if (mode !== 'done' || !rec.marks.length) return;
  const PRE = 0.4;   // 跳到失敗前 0.4 s，看得到發生經過
  const cur = replay ? replay.t + PRE : Infinity;
  const ts = rec.marks.map((m) => m.t).sort((x, y) => x - y);
  let target = dir > 0 ? ts.find((x) => x > cur + 1e-3) : [...ts].reverse().find((x) => x < cur - 1e-3);
  if (target === undefined) target = dir > 0 ? ts[0] : ts[ts.length - 1];
  const m = rec.marks.find((x) => x.t === target);
  seekReplay(Math.max(0, target - PRE));
  if (m) { flash(m.obj); toast(`${m.kind === 'hit' ? '⚠' : '✖'} ${m.t.toFixed(2)} s · ${m.text}`, true); }
}
function exitReplay() {
  if (!replay) return;
  seekReplay(rpEnd());
  replay = null;
  curTask = -1; curPhase = -1;
  renderPhaseBar(); updateStateChip(); renderReplayBar();
}
$('rpSlider').addEventListener('input', (e) => seekReplay((Number(e.target.value) / 1000) * rpEnd()));
$('rpPlay').addEventListener('click', toggleReplayPlay);
$('rpPrev').addEventListener('click', () => jumpFail(-1));
$('rpNext').addEventListener('click', () => jumpFail(1));
$('rpExit').addEventListener('click', exitReplay);
$('rpMarks').addEventListener('click', (e) => { const m = rec.marks[Number(e.target.dataset?.i)]; if (m) { seekReplay(Math.max(0, m.t - 0.4)); flash(m.obj); } });
$('eventLog').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-t]');
  if (li && mode === 'done' && rec.samples.length > 1) seekReplay(Number(li.dataset.t));
});

// ======================================================================
// 測試掛勾（headless 自動化用，不影響一般操作）
// ======================================================================
window.__gdo = {
  get mode() { return mode; },
  get report() { return report; },
  get simTime() { return simTime; },
  get curTask() { return curTask; },
  get phase() { return curPhase >= 0 ? PHASES[curPhase] : null; },
  tasks: () => tasks.map((t) => ({ target: t.target, status: t.status, error: t.error, collisions: t.collisions.slice() })),
  setSpeed, setCam, play, step, reset: resetScene, switchTab,
  setPaused,
  breakAt: (task, phase) => breakpoints.push({ task, phase }),
  pauseOnNextCollision: () => { pauseOnCollision = true; },
  loadBT: (bt) => applyBT(bt, '測試'),
  loadDemo,
  bodies: () => Object.fromEntries(Object.entries(objects).map(([k, o]) => [k, { p: o.body.position.toArray().map((v) => +v.toFixed(3)), q: o.body.quaternion.toArray().map((v) => +v.toFixed(3)), lo: o.body.aabb.lowerBound.toArray().map((v) => +v.toFixed(3)), hi: o.body.aabb.upperBound.toArray().map((v) => +v.toFixed(3)) }])),
  fps: () => fpsShown,
  get check() { return check; },
  get goal() { return goalSpec; },
  get trial() { return trialInfo; },
  labelOverlaps: () => { const rs = [...document.querySelectorAll('.lbl3d')].filter((e) => e.isConnected && e.style.display !== 'none').map((e) => e.getBoundingClientRect()); let n = 0; for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i], b = rs[j]; if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) n++; } return { labels: rs.length, overlaps: n }; },
  goalStatus: () => { const c = goalSpec && goalSpec.clauses; const x = goalCtx(); return (c && c.length) || x.unverifiable.length ? evalGoal(c && c.length ? c : null, tasks, mode === 'done', report ? report.summary.total_time_s : simTime - runStart, goalCtx()) : null; },
  get scene() { return sceneDef; },
  goalCtx,
  replay: {
    get state() { return replay ? { t: replay.t, playing: replay.playing, end: rpEnd(), marks: rec.marks.map((m) => ({ ...m })) } : null; },
    get marks() { return rec.marks.map((m) => ({ ...m })); },
    seek: (t) => seekReplay(t), prevFail: () => jumpFail(-1), nextFail: () => jumpFail(1), play: () => toggleReplayPlay(), exit: () => exitReplay(),
  },
};

// ======================================================================
// 啟動
// ======================================================================
renderObjChips();
onResize();
{ const sp = Number(new URLSearchParams(location.search).get('speed')); if ([0.5, 1, 2, 4].includes(sp)) setSpeed(sp); }
btData = await loadInitialBT();
goalSpec = btData && btData._goal && typeof btData._goal === 'object' ? btData._goal : null;
trialInfo = btData && btData._trial && typeof btData._trial === 'object' ? btData._trial : null;
$('btInput').value = JSON.stringify(btData, null, 2);
resetScene();
requestAnimationFrame(raf);
window.__gdo.ready = true;
{
  const autoplay = new URLSearchParams(location.search).get('autoplay') === '1';
  if (autoplay) { toast('▶ 展示模式：自動播放'); setTimeout(() => { if (mode === 'idle') play(); }, 900); }
}
