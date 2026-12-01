/* 메카티라노 3D — 조종석 1인칭 시점 */
(() => {
'use strict';
const APP = window.APP;
const $ = s => document.querySelector(s);
const wrap = $('#mWrap'), canvas = $('#cv3d'), cockpit = $('#cockpit');

const WORLD = 320;        // 이동 가능 범위 (±)
const BLOCK = 60, LOT = 44; // 도시 블록 / 건물 부지 크기
const EYE = 24;           // 조종석 눈높이
const WAVES_TO_CLEAR = 3;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let R, scene, camera, ray, groundPlane, inited = false;
let buildings = [], buildingMeshes = [];
let G = null, raf = 0, last = 0, paused = false, running = false;
let partSys, flashes = [], beams = [], rings = [], tracers = [];
const LASER_CD = 1.6, MISSILE_CD = 5, GUN_RATE = .085;
let winTex = [];
const V = () => new THREE.Vector3();
const tmp = V(), tmp2 = V();

/* ---------------- 입력 ---------------- */
const keys = {};
const touch = { mx: 0, my: 0, fire: false, sprint: false };
let look = { dx: 0, dy: 0 }, locked = false, lockFailed = false;
const mouse = { x: 0, y: 0, in: false };

addEventListener('keydown', e => {
  if (!running) return;
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyP') paused = !paused;
  if (e.code === 'KeyR') roar();
  if (e.code === 'KeyQ' && !e.repeat) missile();
  if (e.code === 'KeyE' && !e.repeat) laser();
  if (e.code === 'Space') jump();
});
addEventListener('keyup', e => { keys[e.code] = false; });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === wrap;
  updateLockHint();
});
document.addEventListener('pointerlockerror', () => { lockFailed = true; updateLockHint(); });
function updateLockHint() {
  const h = $('#lockHint');
  h.style.display = locked || !running ? 'none' : '';
  h.textContent = lockFailed
    ? '마우스를 화면 가장자리 쪽으로 옮기면 시선이 돌아가요'
    : '화면을 클릭하면 마우스로 시선 조종 · Esc로 해제';
}
function requestLock() {
  if (lockFailed || locked) return;
  try { const r = wrap.requestPointerLock(); if (r && r.catch) r.catch(() => { lockFailed = true; updateLockHint(); }); }
  catch { lockFailed = true; updateLockHint(); }
}
wrap.addEventListener('contextmenu', e => e.preventDefault());
wrap.addEventListener('mousedown', e => {
  if (!running || e.target.closest('.overlay') || e.target.closest('.topbar')) return;
  if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches) return; // 터치 기기는 터치 UI 사용
  e.preventDefault();
  requestLock();
  if (e.button === 0) touch.fire = true;      // 좌클릭: 기관포
  else if (e.button === 2) laser();            // 우클릭: 레이저
  else if (e.button === 1) missile();          // 휠클릭: 미사일
});
addEventListener('mouseup', e => { if (e.button === 0) touch.fire = false; });
addEventListener('mousemove', e => {
  if (!running) return;
  if (locked) { look.dx += e.movementX; look.dy += e.movementY; return; }
  const r = wrap.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) / r.width * 2 - 1; mouse.y = (e.clientY - r.top) / r.height * 2 - 1;
  mouse.in = Math.abs(mouse.x) <= 1 && Math.abs(mouse.y) <= 1;
});

// 터치: 왼쪽 = 가상 조이스틱, 오른쪽 = 시점 드래그, 버튼
const tLayer = $('#touch'), joy = $('#joy');
let joyId = null, joyO = null, lookId = null, lookP = null;
tLayer.addEventListener('pointerdown', e => {
  if (!running) return;
  const b = e.target.closest('.tb');
  const r = wrap.getBoundingClientRect();
  if (b) {
    e.preventDefault();
    const k = b.dataset.b;
    if (k === 'jump') jump(); else if (k === 'roar') roar(); else if (k === 'laser') laser(); else if (k === 'missile') missile(); else touch[k] = true;
    b.setPointerCapture(e.pointerId);
    const up = () => { if (k === 'fire' || k === 'sprint') touch[k] = false; b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    return;
  }
  tLayer.setPointerCapture(e.pointerId);
  if (e.clientX - r.left < r.width * .45 && joyId === null) {
    joyId = e.pointerId; joyO = { x: e.clientX, y: e.clientY };
    joy.style.display = 'block'; joy.style.left = (e.clientX - r.left) + 'px'; joy.style.top = (e.clientY - r.top) + 'px';
  } else if (lookId === null) { lookId = e.pointerId; lookP = { x: e.clientX, y: e.clientY }; }
});
tLayer.addEventListener('pointermove', e => {
  if (e.pointerId === joyId) {
    const rad = wrap.clientWidth * .07;
    let dx = (e.clientX - joyO.x) / rad, dy = (e.clientY - joyO.y) / rad;
    const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    touch.mx = dx; touch.my = -dy;
    joy.firstElementChild.style.transform = `translate(${dx * 70}%, ${dy * 70}%)`;
  } else if (e.pointerId === lookId) {
    look.dx += (e.clientX - lookP.x) * 1.6; look.dy += (e.clientY - lookP.y) * 1.6;
    lookP = { x: e.clientX, y: e.clientY };
  }
});
const tEnd = e => {
  if (e.pointerId === joyId) { joyId = null; touch.mx = touch.my = 0; joy.style.display = 'none'; joy.firstElementChild.style.transform = ''; }
  if (e.pointerId === lookId) lookId = null;
};
tLayer.addEventListener('pointerup', tEnd); tLayer.addEventListener('pointercancel', tEnd);

$('#fsBtn').onclick = () => {
  try { document.fullscreenElement ? document.exitFullscreen() : wrap.requestFullscreen(); } catch {}
};

/* ---------------- 초기화 ---------------- */
function init() {
  if (inited) return true;
  if (!window.THREE) { $('#mStartMsg').textContent = '3D 엔진을 불러오지 못했어요. 새로고침해 주세요.'; return false; }
  try {
    R = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    $('#mStartMsg').textContent = '이 브라우저에서 WebGL(3D)을 쓸 수 없어요.'; return false;
  }
  R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  scene = new THREE.Scene();
  const fogCol = new THREE.Color(0x3a2350);
  scene.fog = new THREE.FogExp2(fogCol, 0.0034);
  scene.background = fogCol;
  camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.5, 2600);
  camera.rotation.order = 'YXZ';
  ray = new THREE.Raycaster(); ray.far = 500;
  groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  scene.add(new THREE.HemisphereLight(0x9aa8ff, 0x2a1830, 1.4));
  const moon = new THREE.DirectionalLight(0xffe2c0, 1.6);
  moon.position.set(-300, 400, -200); scene.add(moon);

  buildSky(); buildGround(); buildPools();
  winTex = [0, 1, 2].map(makeWindowTexture);
  new ResizeObserver(resize).observe(wrap);
  resize();
  inited = true;
  return true;
}
function resize() {
  if (!R) return;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  R.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

function buildSky() {
  // 그라데이션 하늘 돔
  const geo = new THREE.SphereGeometry(2000, 32, 16);
  const cols = [], top = new THREE.Color(0x0a0a24), mid = new THREE.Color(0x2b1a4a), hor = new THREE.Color(0xd8664a);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 2000;
    const c = y > .15 ? mid.clone().lerp(top, Math.min(1, (y - .15) / .6)) : hor.clone().lerp(mid, clamp((y + .02) / .17, 0, 1));
    cols.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  // 별
  const sp = [];
  for (let i = 0; i < 1600; i++) {
    const th = rnd(0, Math.PI * 2), ph = rnd(.08, 1.5), r = 1800;
    sp.push(Math.cos(th) * Math.cos(ph) * r, Math.sin(ph) * r, Math.sin(th) * Math.cos(ph) * r);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false })));
  // 달 + 행성
  const m = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 16), new THREE.MeshBasicMaterial({ color: 0xfff0d8, fog: false }));
  m.position.set(-700, 650, -1300); scene.add(m);
  const pl = new THREE.Mesh(new THREE.SphereGeometry(30, 24, 12), new THREE.MeshBasicMaterial({ color: 0x9a7dff, fog: false }));
  pl.position.set(900, 500, -1100); scene.add(pl);
}

function buildGround() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const px = 256 / BLOCK, road = (BLOCK - LOT) / 2 * px;
  g.fillStyle = '#17151f'; g.fillRect(0, 0, 256, 256);              // 도로
  g.fillStyle = '#2b2838'; g.fillRect(road - 6, road - 6, 256 - road * 2 + 12, 256 - road * 2 + 12); // 인도
  g.fillStyle = '#211f2c'; g.fillRect(road, road, 256 - road * 2, 256 - road * 2);  // 부지
  g.fillStyle = '#ffcf5a';                                           // 중앙선 점선
  for (let i = 0; i < 256; i += 24) { g.fillRect(i, 0, 12, 2); g.fillRect(0, i, 2, 12); }
  g.fillStyle = '#3ee0ff'; g.globalAlpha = .25;                     // 네온 경계
  g.fillRect(road - 7, road - 7, 256 - road * 2 + 14, 1.5); g.fillRect(road - 7, 256 - road + 6, 256 - road * 2 + 14, 1.5);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const size = BLOCK * 16;
  tex.repeat.set(16, 16);
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tex, roughness: .9 }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  // 바깥쪽 어두운 땅
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: 0x120f1a }));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -.2; scene.add(outer);
}

function makeWindowTexture(v) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = ['#151826', '#1c1424', '#101a20'][v]; g.fillRect(0, 0, 64, 128);
  const lit = [['#ffd27a', '#ffe9b0'], ['#ff7ad9', '#ffc1ee'], ['#7af0ff', '#c9f9ff']][v];
  for (let y = 4; y < 128; y += 16) for (let x = 4; x < 64; x += 15) {
    const r = Math.random();
    g.fillStyle = r < .45 ? lit[(Math.random() * 2) | 0] : '#05060a';
    g.fillRect(x, y, 9, 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const boxGeo = () => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, .5, 0); return g; };
let sharedBox = null, roofMat = null;
function buildCity() {
  for (const b of buildings) { scene.remove(b.mesh); if (b.light) scene.remove(b.light); b.mesh.material.forEach((m, i) => i < 2 || i > 3 ? m.dispose() : 0); }
  buildings = []; buildingMeshes = [];
  sharedBox = sharedBox || boxGeo();
  roofMat = roofMat || new THREE.MeshStandardMaterial({ color: 0x2a2738, roughness: .9 });
  const tints = [0xffffff, 0xd8d0ff, 0xffe0d0, 0xd0f0ff];
  const add = (x, z, w, d, h) => {
    const v = (Math.random() * 3) | 0;
    const t = winTex[v].clone(); t.repeat.set(Math.max(1, Math.round(w / 9)), Math.max(1, Math.round(h / 14))); t.needsUpdate = true;
    const t2 = winTex[v].clone(); t2.repeat.set(Math.max(1, Math.round(d / 9)), Math.max(1, Math.round(h / 14))); t2.needsUpdate = true;
    const tint = tints[(Math.random() * tints.length) | 0];
    const sideA = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: .85, color: tint, roughness: .7, metalness: .2 });
    const sideB = new THREE.MeshStandardMaterial({ map: t2, emissiveMap: t2, emissive: 0xffffff, emissiveIntensity: .85, color: tint, roughness: .7, metalness: .2 });
    const mesh = new THREE.Mesh(sharedBox, [sideB, sideB, roofMat, roofMat, sideA, sideA]);
    mesh.scale.set(w, h, d); mesh.position.set(x, 0, z);
    scene.add(mesh);
    const b = { mesh, x, z, w, d, h, hp: Math.max(4, Math.round(h / 8)), collapsing: false, crashCd: 0 };
    if (h > 55) {
      b.light = new THREE.Mesh(new THREE.SphereGeometry(.9, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2040 }));
      b.light.position.set(x, h + 1, z); scene.add(b.light);
    }
    mesh.userData.b = b;
    buildings.push(b); buildingMeshes.push(mesh);
  };
  for (let bx = -5; bx < 5; bx++) for (let bz = -5; bz < 5; bz++) {
    const x0 = bx * BLOCK + (BLOCK - LOT) / 2, z0 = bz * BLOCK + (BLOCK - LOT) / 2;
    const r = Math.random();
    if (r < .12) continue; // 빈 공터
    if (r < .38) {
      const w = rnd(30, 42), d = rnd(30, 42);
      add(x0 + LOT / 2, z0 + LOT / 2, w, d, rnd(18, 48));
    } else {
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        if (Math.random() < .15) continue;
        const w = rnd(12, 19), d = rnd(12, 19);
        add(x0 + 11 + i * 22, z0 + 11 + j * 22, w, d, Math.random() < .18 ? rnd(60, 95) : rnd(16, 50));
      }
    }
  }
}

/* ---------------- 이펙트 풀 ---------------- */
const NP = 900;
function buildPools() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(NP * 3).fill(-9999), col = new Float32Array(NP * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  const dg = dot.getContext('2d'), rg = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
  rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(.4, 'rgba(255,255,255,.6)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  dg.fillStyle = rg; dg.fillRect(0, 0, 32, 32);
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.1, map: new THREE.CanvasTexture(dot), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.frustumCulled = false;
  scene.add(pts);
  partSys = { geo, pos, col, vel: new Float32Array(NP * 3), life: new Float32Array(NP), base: new Float32Array(NP * 3), grav: new Float32Array(NP), i: 0 };

  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.visible = false; scene.add(m); flashes.push({ m, life: 0, max: 1, size: 1 });
  }
  for (let i = 0; i < 12; i++) {
    const g = new THREE.BoxGeometry(.45, .45, 1); g.translate(0, 0, .5);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x5ff0ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.visible = false; scene.add(m); beams.push({ m, life: 0 });
  }
  for (let i = 0; i < 60; i++) {
    const g = new THREE.BoxGeometry(.4, .4, 9); g.translate(0, 0, -4.5);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffd060, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.visible = false; scene.add(m);
    tracers.push({ m, on: false, from: V(), dir: V(), d: 0, s: 0, hit: null });
  }
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.RingGeometry(.85, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffb04a, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); rings.push({ m, life: 0 });
  }
}
function particles(p, n, color, speed = 30, grav = 30, up = 10) {
  const c = new THREE.Color(color), S = partSys;
  for (let k = 0; k < n; k++) {
    const i = S.i; S.i = (S.i + 1) % NP;
    S.pos[i * 3] = p.x; S.pos[i * 3 + 1] = p.y; S.pos[i * 3 + 2] = p.z;
    const a = rnd(0, Math.PI * 2), b = rnd(-1, 1), s = rnd(.3, 1) * speed;
    S.vel[i * 3] = Math.cos(a) * Math.sqrt(1 - b * b) * s; S.vel[i * 3 + 1] = b * s + up; S.vel[i * 3 + 2] = Math.sin(a) * Math.sqrt(1 - b * b) * s;
    S.life[i] = rnd(.5, 1.2); S.grav[i] = grav;
    const j = rnd(.75, 1.1);
    S.base[i * 3] = c.r * j; S.base[i * 3 + 1] = c.g * j; S.base[i * 3 + 2] = c.b * j;
  }
}
function flash(p, size, color, dur = .45) {
  const f = flashes.find(f => f.life <= 0) || flashes[0];
  f.m.position.copy(p); f.m.material.color.set(color); f.life = f.max = dur; f.size = size; f.m.visible = true;
}
function explode(p, big) {
  flash(p, big ? 14 : 7, 0xffa040, big ? .6 : .4);
  particles(p, big ? 90 : 40, 0xff8a30, big ? 45 : 30);
  particles(p, big ? 40 : 15, 0xffe080, big ? 30 : 20);
  APP.sfx('boom');
}

/* ---------------- 적 ---------------- */
const MAT = {};
function mats() {
  if (MAT.dark) return MAT;
  MAT.dark = new THREE.MeshStandardMaterial({ color: 0x3a3f50, metalness: .6, roughness: .4 });
  MAT.eye = new THREE.MeshBasicMaterial({ color: 0xff2050 });
  MAT.rotor = new THREE.MeshBasicMaterial({ color: 0x9aa0c0, transparent: true, opacity: .6 });
  MAT.tank = new THREE.MeshStandardMaterial({ color: 0x4d6b3c, roughness: .7 });
  MAT.tank2 = new THREE.MeshStandardMaterial({ color: 0x2f3b28, roughness: .8 });
  MAT.shotR = new THREE.MeshBasicMaterial({ color: 0xff3060 });
  MAT.shotO = new THREE.MeshBasicMaterial({ color: 0xffa020 });
  MAT.stun = new THREE.MeshBasicMaterial({ color: 0xffde59 });
  return MAT;
}
function makeDrone() {
  const M = mats(), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(2.6, 16, 12), M.dark); body.scale.set(1.3, .7, 1.3); g.add(body);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(.9, 12, 8), M.eye); eye.position.set(0, -.2, 2.9); g.add(eye);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, .25, 6, 24), M.dark); ring.rotation.x = Math.PI / 2; g.add(ring);
  const rot = new THREE.Mesh(new THREE.CircleGeometry(4, 20), M.rotor); rot.rotation.x = -Math.PI / 2; rot.position.y = 1.4; g.add(rot);
  g.userData.eye = eye;
  return g;
}
function makeTank() {
  const M = mats(), g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 12), M.tank); hull.position.y = 2.6; g.add(hull);
  const tr1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 13), M.tank2); tr1.position.set(-4.4, 1.2, 0); g.add(tr1);
  const tr2 = tr1.clone(); tr2.position.x = 4.4; g.add(tr2);
  const tur = new THREE.Mesh(new THREE.BoxGeometry(5, 2.4, 5), M.tank); tur.position.y = 5.2; g.add(tur);
  const gun = new THREE.Mesh(new THREE.CylinderGeometry(.45, .45, 8, 8), M.tank2); gun.rotation.x = Math.PI / 2; gun.position.set(0, 5.4, 5.5); g.add(gun);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(.5, 8, 6), M.eye); lamp.position.set(0, 6.6, 0); g.add(lamp);
  g.userData.eye = lamp;
  return g;
}
function spawnEnemy(type) {
  const p = G.p;
  let x, z, tries = 0;
  do {
    const a = rnd(0, Math.PI * 2), d = rnd(170, 260);
    x = clamp(p.x + Math.cos(a) * d, -WORLD, WORLD); z = clamp(p.z + Math.sin(a) * d, -WORLD, WORLD);
  } while (Math.hypot(x - p.x, z - p.z) < 120 && ++tries < 20);
  const m = type === 'drone' ? makeDrone() : makeTank();
  const e = type === 'drone'
    ? { type, m, x, z, y: rnd(20, 42), baseY: 0, hp: 2, r: 5, pts: 150, cd: rnd(2, 4), orbit: Math.random() < .5 ? 1 : -1, ph: rnd(0, 6), stun: 0, want: rnd(60, 95) }
    : { type, m, x, z, y: 0, hp: 5, r: 7, pts: 300, cd: rnd(2.5, 4.5), stun: 0, heading: 0 };
  e.baseY = e.y;
  m.position.set(x, e.y, z);
  scene.add(m);
  G.enemies.push(e);
}
function startWave(n) {
  G.wave = n;
  const drones = 2 + n * 2, tanks = n;
  for (let i = 0; i < drones; i++) spawnEnemy('drone');
  for (let i = 0; i < tanks; i++) spawnEnemy('tank');
  say(n > WAVES_TO_CLEAR ? `자유 모드 · WAVE ${n}` : `WAVE ${n}  적 ${drones + tanks}기 접근!`, 2.5);
}
function killEnemy(e) {
  e.dead = true;
  scene.remove(e.m);
  tmp.set(e.x, e.y + (e.type === 'tank' ? 4 : 0), e.z);
  explode(tmp, e.type === 'tank');
  G.score += e.pts; G.kills++;
  G.shake = Math.max(G.shake, .25);
}

/* ---------------- 게임 흐름 ---------------- */
function newGame() {
  for (const e of (G ? G.enemies : [])) scene.remove(e.m);
  for (const s of (G ? G.shots : [])) scene.remove(s.m);
  for (const m of (G ? G.missiles : [])) scene.remove(m.m);
  if (inited) for (const t of tracers) { t.on = false; t.m.visible = false; }
  buildCity();
  G = {
    p: { x: 0, z: 0, y: 0, vy: 0, vx: 0, vz: 0, yaw: 0, pitch: -.05, phase: 0, step: 0, onGround: true },
    hp: 100, en: 100, score: 0, kills: 0, wave: 0, enemies: [], shots: [],
    shake: 0, hurt: 0, cool: 0, roarCd: 0, lsrCd: 0, mslCd: 0, gunSide: 1, missiles: [], nextWave: 1.5, cleared: false, msgT: 0, hudT: 0, t: 0, lastRange: '',
  };
}
function say(text, t = 2) { const m = $('#msg'); m.textContent = text; m.style.opacity = 1; G.msgT = t; }

function open() {
  stop();
  $('#mEnd').classList.remove('on'); $('#mStart').classList.add('on');
  if (!init()) { $('#mPlay').disabled = true; return; }
  newGame();
  syncCamera(0);
  R.render(scene, camera);
  updateHUD(true);
}
function start(fresh = true) {
  if (!init()) return;
  if (fresh) newGame();
  $('#mStart').classList.remove('on'); $('#mEnd').classList.remove('on');
  running = true; paused = false;
  updateLockHint();
  if (matchMedia('(pointer: fine)').matches) requestLock();
  last = performance.now();
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
}
function stop() {
  running = false; cancelAnimationFrame(raf);
  for (const k in keys) keys[k] = false;
  touch.fire = touch.sprint = false; touch.mx = touch.my = 0; mouse.in = false;
  if (document.pointerLockElement) document.exitPointerLock();
}
function endGame(win) {
  stop();
  const best = APP.saveBest(G.score);
  $('#mEndTitle').textContent = win ? '🎉 도시 방어 성공!' : '💥 메카티라노 대파…';
  $('#mEndText').innerHTML = `점수 <b>${G.score}</b> · 격파 ${G.kills} · 최고 ${best}<br>` +
    (win ? '데이트에서 메카티라노 특별 선택지가 열렸어요! 계속 타고 놀아도 돼요.' : '정비 완료! 다시 출격해 볼까요?');
  $('#mFree').style.display = win ? '' : 'none';
  $('#mToDate').style.display = win || APP.isCleared() ? '' : 'none';
  $('#mEnd').classList.add('on');
}
$('#mPlay').onclick = () => start(true);
$('#mRetry').onclick = () => start(true);
$('#mFree').onclick = () => { start(false); G.nextWave = 2; };
$('#mToDate').onclick = () => { APP.show('date'); APP.startDate(); };
document.addEventListener('visibilitychange', () => { if (document.hidden && running) paused = true; });

function loop(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (!paused) update(dt);
  else if (G.msgT <= 0) { $('#msg').textContent = '일시정지 (P)'; $('#msg').style.opacity = 1; }
  syncCamera(dt);
  R.render(scene, camera);
  if (running) raf = requestAnimationFrame(loop);
}

/* ---------------- 행동 ---------------- */
function jump() {
  if (!running || paused || !G.p.onGround) return;
  G.p.vy = 34; G.p.onGround = false; G.en = Math.max(0, G.en - 8);
}
function roar() {
  if (!running || paused || G.roarCd > 0 || G.en < 30) { if (running && G.roarCd > 0) say('포효 재충전 중…', 1); return; }
  G.en -= 30; G.roarCd = 10; G.shake = 1;
  APP.sfx('roar'); say('크아아아앙!!! 🦖', 1.6);
  for (const e of G.enemies) if (Math.hypot(e.x - G.p.x, e.z - G.p.z) < 150) e.stun = 3.5;
  for (const s of G.shots) { s.dead = true; scene.remove(s.m); }
  const r = rings.find(r => r.life <= 0) || rings[0];
  r.m.position.set(G.p.x, .5, G.p.z); r.life = .8; r.big = 150; r.m.visible = true; r.m.material.color.set(0xffde59);
}
function eyeWorld(side) { return camera.localToWorld(new THREE.Vector3(side * 6, -5.5, -4)); }

// 조준선(약간의 탄퍼짐 포함) 방향으로 무엇에 맞는지 계산
function aimHit(spread = 0) {
  ray.setFromCamera({ x: rnd(-spread, spread), y: rnd(-spread, spread) }, camera);
  const origin = ray.ray.origin, dir = ray.ray.direction;
  let best = { d: 480, type: null };
  for (const e of G.enemies) {
    tmp.set(e.x, e.y + (e.type === 'tank' ? 3.5 : 0), e.z);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(tmp, e.r), tmp2);
    if (hit) { const d = hit.distanceTo(origin); if (d < best.d) best = { d, type: 'enemy', e }; }
  }
  for (const s of G.shots) {
    const hit = ray.ray.intersectSphere(new THREE.Sphere(s.m.position, 2.5), tmp2);
    if (hit) { const d = hit.distanceTo(origin); if (d < best.d) best = { d, type: 'shot', s }; }
  }
  const hits = ray.intersectObjects(buildingMeshes, false);
  if (hits.length && hits[0].distance < best.d) best = { d: hits[0].distance, type: 'bld', b: hits[0].object.userData.b };
  const gp = ray.ray.intersectPlane(groundPlane, tmp2);
  if (gp) { const d = gp.distanceTo(origin); if (d < best.d) best = { d, type: 'ground' }; }
  best.point = origin.clone().addScaledVector(dir, best.d);
  return best;
}
function applyHit(h, dmg, col, big) {
  const pt = h.point;
  if (h.type === 'enemy') {
    if (h.e.dead) return;
    h.e.hp -= dmg; particles(pt, big ? 16 : 4, col, big ? 28 : 18);
    if (h.e.hp <= 0) killEnemy(h.e);
  } else if (h.type === 'shot') {
    if (h.s.dead) return;
    h.s.dead = true; scene.remove(h.s.m); flash(pt, 4, 0xff6080, .25); G.score += 20;
  } else if (h.type === 'bld') {
    damageBuilding(h.b, big ? dmg : dmg * .7, pt, big ? 12 : 3);
  } else if (h.type === 'ground') {
    particles(pt, big ? 8 : 2, col, 12);
  }
}

// 좌클릭: 기관포 (쿨타임 없음, 연사)
function gun() {
  G.cool = GUN_RATE; G.gunSide *= -1;
  const h = aimHit(.014);
  const from = camera.localToWorld(new THREE.Vector3(G.gunSide * 4.5, -6.8, -3));
  const t = tracers.find(t => !t.on) || tracers[0];
  t.from.copy(from); t.dir.copy(h.point).sub(from); t.d = t.dir.length(); t.dir.normalize();
  t.s = 0; t.hit = h; t.on = true;
  t.m.position.copy(from); t.m.lookAt(h.point); t.m.visible = true;
  flash(from, 1.1, 0xffd060, .05);
  APP.sfx('gun');
}

// 우클릭 / E: 레이저 (강력, 쿨타임)
function laser() {
  if (!running || paused) return;
  if (G.lsrCd > 0) { say(`레이저 충전 중 ${G.lsrCd.toFixed(1)}초`, .6); return; }
  if (G.en < 15) { say('⚠ 에너지 부족', .8); return; }
  G.lsrCd = LASER_CD; G.en -= 15;
  APP.sfx('laser'); G.shake = Math.max(G.shake, .2);
  const h = aimHit(0);
  for (const side of [-1, 1]) {
    const bm = beams.find(b => b.life <= 0) || beams[0];
    const from = eyeWorld(side);
    bm.m.position.copy(from); bm.m.lookAt(h.point); bm.m.scale.set(3, 3, from.distanceTo(h.point));
    bm.life = bm.max = .28; bm.m.visible = true; bm.m.material.opacity = 1;
  }
  flash(h.point, 6, 0x7ff6ff, .3);
  applyHit(h, 4, 0x7ff6ff, true);
}

// Q / 휠클릭: 유도 미사일 4발 (쿨타임)
function lockTargets() {
  const f = camera.getWorldDirection(new THREE.Vector3());
  const list = [];
  for (const e of G.enemies) {
    if (e.dead) continue;
    tmp.set(e.x - camera.position.x, e.y + (e.type === 'tank' ? 3.5 : 0) - camera.position.y, e.z - camera.position.z);
    const d = tmp.length(); if (d > 400) continue;
    const dot = tmp.divideScalar(d).dot(f);
    if (dot > .84) list.push({ e, dot });
  }
  return list.sort((a, b) => b.dot - a.dot).slice(0, 4).map(x => x.e);
}
let missileGeo = null;
function makeMissile() {
  if (!missileGeo) {
    missileGeo = {
      body: new THREE.CylinderGeometry(.45, .45, 3, 8).rotateX(Math.PI / 2),
      tip: new THREE.ConeGeometry(.45, 1.2, 8).rotateX(Math.PI / 2).translate(0, 0, 2.1),
      fin: new THREE.BoxGeometry(2, .1, .7).translate(0, 0, -1.2),
      glow: new THREE.SphereGeometry(.7, 8, 6).translate(0, 0, -1.8),
      mBody: new THREE.MeshStandardMaterial({ color: 0xe8ecf4, metalness: .4, roughness: .4 }),
      mTip: new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
      mGlow: new THREE.MeshBasicMaterial({ color: 0xffb050, transparent: true, blending: THREE.AdditiveBlending }),
    };
  }
  const q = missileGeo, g = new THREE.Group();
  g.add(new THREE.Mesh(q.body, q.mBody), new THREE.Mesh(q.tip, q.mTip), new THREE.Mesh(q.fin, q.mBody), new THREE.Mesh(q.glow, q.mGlow));
  const f2 = new THREE.Mesh(q.fin, q.mBody); f2.rotation.z = Math.PI / 2; g.add(f2);
  g.visible = false; scene.add(g);
  return g;
}
function missile() {
  if (!running || paused) return;
  if (G.mslCd > 0) { say(`미사일 재장전 ${Math.ceil(G.mslCd)}초`, .7); return; }
  G.mslCd = MISSILE_CD;
  const targets = lockTargets();
  const aim = aimHit(0).point;
  const fwd = camera.getWorldDirection(new THREE.Vector3());
  const right = new THREE.Vector3(Math.cos(G.p.yaw), 0, -Math.sin(G.p.yaw));
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? 1 : -1;
    const pos = camera.localToWorld(new THREE.Vector3(side * 9, 3 + (i >> 1) * 1.6, 3));
    const vel = fwd.clone().multiplyScalar(45).add(new THREE.Vector3(0, 22, 0)).addScaledVector(right, side * 14);
    const tgt = targets.length ? targets[i % targets.length] : null;
    G.missiles.push({ m: makeMissile(), pos, vel, tgt, point: aim.clone(), life: 6, delay: i * .12, t: 0 });
  }
  say(targets.length ? `🚀 미사일 발사! 락온 ${targets.length}` : '🚀 미사일 발사!', 1);
}
function updateMissiles(dt) {
  for (const m of G.missiles) {
    if (m.delay > 0) { m.delay -= dt; continue; }
    if (m.t === 0) APP.sfx('missile');
    m.m.visible = true; m.t += dt; m.life -= dt;
    if (m.tgt && m.tgt.dead) { m.point.set(m.tgt.x, m.tgt.y, m.tgt.z); m.tgt = null; }
    const target = m.tgt ? tmp.set(m.tgt.x, m.tgt.y + (m.tgt.type === 'tank' ? 3 : 0), m.tgt.z) : m.point;
    const speed = Math.min(190, m.vel.length() + 160 * dt);
    const want = tmp2.copy(target).sub(m.pos).normalize().multiplyScalar(speed);
    m.vel.lerp(want, Math.min(1, dt * (m.t < .35 ? 1.2 : 5))).setLength(speed);
    m.pos.addScaledVector(m.vel, dt);
    m.m.position.copy(m.pos); m.m.lookAt(tmp2.copy(m.pos).add(m.vel));
    particles(m.pos, 2, 0xffa050, 3, -2, 0);
    if (Math.random() < .6) particles(m.pos, 1, 0x6a6478, 2, -4, 0);
    let boom = m.life <= 0 || m.pos.y <= .5 || m.pos.distanceTo(target) < 3.5;
    if (!boom) for (const b of buildings) if (!b.collapsing && Math.abs(m.pos.x - b.x) < b.w / 2 && Math.abs(m.pos.z - b.z) < b.d / 2 && m.pos.y < b.h) { boom = true; break; }
    if (boom) { m.dead = true; scene.remove(m.m); missileBlast(m.pos.clone()); }
  }
  G.missiles = G.missiles.filter(m => !m.dead);
}
function missileBlast(pos) {
  explode(pos, true);
  for (const e of G.enemies) {
    if (e.dead) continue;
    const d = Math.hypot(e.x - pos.x, e.y + (e.type === 'tank' ? 3 : 0) - pos.y, e.z - pos.z);
    if (d < 16) { e.hp -= 3; if (e.hp <= 0) killEnemy(e); }
  }
  for (const s of G.shots) if (!s.dead && s.m.position.distanceTo(pos) < 16) { s.dead = true; scene.remove(s.m); }
  for (const b of buildings) {
    if (b.collapsing) continue;
    const dx = Math.max(0, Math.abs(pos.x - b.x) - b.w / 2), dz = Math.max(0, Math.abs(pos.z - b.z) - b.d / 2), dy = Math.max(0, pos.y - b.h);
    if (Math.hypot(dx, dy, dz) < 10) damageBuilding(b, 3, null);
  }
  const near = Math.hypot(pos.x - G.p.x, pos.z - G.p.z);
  G.shake = Math.max(G.shake, near < 60 ? .5 : .25);
}
function damageBuilding(b, n, point, np = 10) {
  if (b.collapsing) return;
  b.hp -= n;
  if (point) particles(point, np, 0xc0c8ff, 20, 40);
  if (b.hp <= 0) {
    b.collapsing = true;
    b.tilt = (Math.random() - .5) * .12;
    G.score += Math.round(b.h * 2);
    G.shake = Math.max(G.shake, .4);
    APP.sfx('crash');
    tmp.set(b.x, 2, b.z); particles(tmp, 60, 0x9a8aa8, 25, 15, 8);
    if (b.light) { scene.remove(b.light); b.light = null; }
  }
}

/* ---------------- 업데이트 ---------------- */
function update(dt) {
  const p = G.p;
  G.t += dt;

  // 시점
  p.yaw -= look.dx * .0024; p.pitch -= look.dy * .0024; look.dx = look.dy = 0;
  const turn = (keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0);
  p.yaw += turn * 1.9 * dt;
  let tilt = (keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0);
  if (lockFailed && !locked && mouse.in) { // 포인터 잠금이 안 되는 환경: 커서를 가장자리로 → 시선 이동
    const dz = .28, ex = Math.abs(mouse.x), ey = Math.abs(mouse.y);
    if (ex > dz) p.yaw -= Math.sign(mouse.x) * (ex - dz) / (1 - dz) * 2.4 * dt;
    if (ey > dz && mouse.y < .4) tilt -= Math.sign(mouse.y) * (ey - dz) / (1 - dz);
  }
  p.pitch = clamp(p.pitch + tilt * 1.2 * dt, -.7, .55);

  // 이동
  let fwd = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + touch.my;
  let str = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + touch.mx;
  fwd = clamp(fwd, -1, 1); str = clamp(str, -1, 1);
  const sprint = (keys.ShiftLeft || keys.ShiftRight || touch.sprint) && G.en > 1 && fwd > .3;
  const max = sprint ? 48 : 24;
  const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
  const tvx = (fx * fwd * (fwd < 0 ? .6 : 1) + rx * str * .75) * max;
  const tvz = (fz * fwd * (fwd < 0 ? .6 : 1) + rz * str * .75) * max;
  const acc = Math.min(1, dt * (p.onGround ? 3.2 : 1));
  p.vx += (tvx - p.vx) * acc; p.vz += (tvz - p.vz) * acc;
  if (sprint) G.en = Math.max(0, G.en - 16 * dt);
  p.x += p.vx * dt; p.z += p.vz * dt;
  p.x = clamp(p.x, -WORLD, WORLD); p.z = clamp(p.z, -WORLD, WORLD);
  const speed = Math.hypot(p.vx, p.vz);

  // 건물 충돌 (돌진이면 부숨)
  const PR = 6;
  for (const b of buildings) {
    b.crashCd = Math.max(0, b.crashCd - dt);
    if (b.collapsing) continue;
    const hw = b.w / 2 + PR, hd = b.d / 2 + PR;
    const dx = p.x - b.x, dz = p.z - b.z;
    if (Math.abs(dx) < hw && Math.abs(dz) < hd && p.y < b.h) {
      if (speed > 30 && b.crashCd <= 0) {
        b.crashCd = .35; damageBuilding(b, 4, tmp.set(p.x, EYE, p.z));
        G.shake = Math.max(G.shake, .5); APP.sfx('crash');
        if (b.collapsing) continue;
      }
      const ox = hw - Math.abs(dx), oz = hd - Math.abs(dz);
      if (ox < oz) { p.x = b.x + Math.sign(dx) * hw; p.vx *= -.2; } else { p.z = b.z + Math.sign(dz) * hd; p.vz *= -.2; }
    }
  }

  // 점프 / 착지 충격파
  if (!p.onGround) {
    p.vy -= 60 * dt; p.y += p.vy * dt;
    if (p.y <= 0) {
      p.y = 0; p.vy = 0; p.onGround = true;
      G.shake = Math.max(G.shake, .7); APP.sfx('stomp');
      const r = rings.find(r => r.life <= 0) || rings[0];
      r.m.position.set(p.x, .5, p.z); r.life = .55; r.big = 45; r.m.visible = true; r.m.material.color.set(0xffb04a);
      tmp.set(p.x, 1, p.z); particles(tmp, 50, 0xb0a0c0, 35, 20, 4);
      for (const e of G.enemies) {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (e.type === 'tank' && d < 45) { e.hp -= 3; e.stun = 1.5; if (e.hp <= 0) killEnemy(e); }
        else if (e.type === 'drone' && d < 35 && e.y < 30) { e.hp -= 1; if (e.hp <= 0) killEnemy(e); }
      }
      for (const b of buildings) if (!b.collapsing && Math.hypot(b.x - p.x, b.z - p.z) < 32) damageBuilding(b, 2);
    }
  }

  // 발걸음 (쿵쿵 흔들림)
  if (p.onGround && speed > 3) {
    p.phase += speed * dt * .11;
    const st = Math.floor(p.phase / Math.PI);
    if (st !== p.step) { p.step = st; G.shake = Math.max(G.shake, sprint ? .22 : .13); APP.sfx('step'); }
  } else p.phase += (Math.round(p.phase / Math.PI) * Math.PI - p.phase) * Math.min(1, dt * 4);

  // 사격
  G.cool -= dt;
  G.lsrCd = Math.max(0, G.lsrCd - dt);
  G.mslCd = Math.max(0, G.mslCd - dt);
  if ((touch.fire || keys.KeyF) && G.cool <= 0) gun();
  for (const t of tracers) {
    if (!t.on) continue;
    t.s += 560 * dt;
    if (t.s >= t.d) { t.on = false; t.m.visible = false; applyHit(t.hit, .34, 0xffd27a, false); }
    else t.m.position.copy(t.from).addScaledVector(t.dir, t.s);
  }
  updateMissiles(dt);
  G.en = Math.min(100, G.en + (sprint ? 0 : 13) * dt);
  G.roarCd = Math.max(0, G.roarCd - dt);

  // 적
  const head = tmp2.set(p.x, p.y + EYE, p.z).clone();
  for (const e of G.enemies) {
    if (e.dead) continue;
    const dx = e.x - p.x, dz = e.z - p.z, dist = Math.hypot(dx, dz) || 1;
    e.stun = Math.max(0, e.stun - dt);
    if (e.type === 'drone') {
      e.ph += dt * 2;
      if (e.stun > 0) {
        e.m.rotation.y += dt * 8; e.y = Math.max(8, e.y - dt * 6);
      } else {
        const nx = dx / dist, nz = dz / dist;
        let vx = -nz * e.orbit * 20 + nx * (e.want - dist) * .5;
        let vz = nx * e.orbit * 20 + nz * (e.want - dist) * .5;
        const s = Math.hypot(vx, vz); if (s > 30) { vx *= 30 / s; vz *= 30 / s; }
        e.x += vx * dt; e.z += vz * dt;
        e.y += (e.baseY + Math.sin(e.ph) * 3 - e.y) * Math.min(1, dt * 2);
        e.m.lookAt(p.x, p.y + EYE, p.z);
        e.cd -= dt;
        if (e.cd <= 0 && dist < 220) { e.cd = rnd(2.4, 4); shoot(e, 62, 7, MAT.shotR); }
      }
      e.m.children[3].rotation.z += dt * 30;
    } else {
      if (e.stun <= 0) {
        if (dist > 55) {
          const h = Math.atan2(-dx, -dz);
          e.heading += Math.atan2(Math.sin(h - e.heading), Math.cos(h - e.heading)) * Math.min(1, dt * 1.5);
          e.x += Math.sin(e.heading) * 10 * dt; e.z += Math.cos(e.heading) * 10 * dt;
        }
        e.m.rotation.y = e.heading;
        e.m.children[3].rotation.y = 0;
        e.cd -= dt;
        if (e.cd <= 0 && dist < 200) { e.cd = rnd(3, 4.5); shoot(e, 55, 12, MAT.shotO); }
      } else e.m.rotation.y += dt * 3;
    }
    e.x = clamp(e.x, -WORLD - 40, WORLD + 40); e.z = clamp(e.z, -WORLD - 40, WORLD + 40);
    e.m.position.set(e.x, e.y, e.z);
    e.m.userData.eye.material = e.stun > 0 ? MAT.stun : MAT.eye;
    // 몸통 박치기 (돌진으로 적도 들이받기)
    if (dist < e.r + 7 && Math.abs((e.y) - (p.y + EYE / 2)) < EYE) {
      if (speed > 30 || e.type === 'tank') { e.hp -= speed > 30 ? 5 : 1; if (e.hp <= 0) killEnemy(e); }
      if (!e.dead) hurt(5);
    }
  }
  G.enemies = G.enemies.filter(e => !e.dead);

  // 적 탄환
  for (const s of G.shots) {
    if (s.dead) continue;
    s.m.position.addScaledVector(s.v, dt); s.life -= dt;
    const sp = s.m.position;
    if (Math.random() < .5) particles(sp, 1, s.col, 2, 0, 0);
    if (sp.distanceTo(head) < 7.5) { s.dead = true; hurt(s.dmg); flash(sp, 4, 0xff4060, .3); }
    else if (sp.y <= 0 || s.life <= 0) { s.dead = true; flash(sp, 3, s.col, .3); }
    else for (const b of buildings) if (!b.collapsing && Math.abs(sp.x - b.x) < b.w / 2 && Math.abs(sp.z - b.z) < b.d / 2 && sp.y < b.h) { s.dead = true; flash(sp, 3, s.col, .3); break; }
    if (s.dead) scene.remove(s.m);
  }
  G.shots = G.shots.filter(s => !s.dead);

  // 웨이브
  if (G.enemies.length === 0) {
    if (G.wave >= WAVES_TO_CLEAR && !G.cleared) {
      G.cleared = true; APP.setCleared();
      return endGame(true);
    }
    G.nextWave -= dt;
    if (G.nextWave <= 0) { G.nextWave = 3; startWave(G.wave + 1); }
    else if (G.wave > 0 && G.msgT <= 0) say(`WAVE ${G.wave} 클리어! 다음 웨이브 준비…`, .5);
  }

  // 이펙트
  const S = partSys;
  for (let i = 0; i < NP; i++) {
    if (S.life[i] <= 0) continue;
    S.life[i] -= dt;
    if (S.life[i] <= 0) { S.pos[i * 3 + 1] = -9999; continue; }
    S.vel[i * 3 + 1] -= S.grav[i] * dt;
    S.pos[i * 3] += S.vel[i * 3] * dt; S.pos[i * 3 + 1] = Math.max(.2, S.pos[i * 3 + 1] + S.vel[i * 3 + 1] * dt); S.pos[i * 3 + 2] += S.vel[i * 3 + 2] * dt;
    const k = Math.min(1, S.life[i] * 1.5);
    S.col[i * 3] = S.base[i * 3] * k; S.col[i * 3 + 1] = S.base[i * 3 + 1] * k; S.col[i * 3 + 2] = S.base[i * 3 + 2] * k;
  }
  S.geo.attributes.position.needsUpdate = true; S.geo.attributes.color.needsUpdate = true;
  for (const f of flashes) if (f.life > 0) {
    f.life -= dt; const k = 1 - f.life / f.max;
    f.m.scale.setScalar(f.size * (.4 + k)); f.m.material.opacity = Math.max(0, 1 - k);
    if (f.life <= 0) f.m.visible = false;
  }
  for (const b of beams) if (b.life > 0) { b.life -= dt; b.m.material.opacity = Math.max(0, b.life / (b.max || .1)); b.m.scale.x = b.m.scale.y = 3 * (b.life / (b.max || .1)) + .5; if (b.life <= 0) b.m.visible = false; }
  for (const r of rings) if (r.life > 0) {
    r.life -= dt; const k = 1 - r.life / (r.big > 100 ? .8 : .55);
    r.m.scale.setScalar(2 + k * r.big); r.m.material.opacity = Math.max(0, 1 - k);
    if (r.life <= 0) r.m.visible = false;
  }
  for (const b of buildings) if (b.collapsing) {
    b.mesh.position.y -= dt * (8 + b.h * .25);
    b.mesh.rotation.z += b.tilt * dt; b.mesh.rotation.x += b.tilt * .6 * dt;
    if (Math.random() < .5) { tmp.set(b.x + rnd(-b.w / 2, b.w / 2), 1, b.z + rnd(-b.d / 2, b.d / 2)); particles(tmp, 3, 0x8a7a98, 10, 5, 6); }
    if (b.mesh.position.y < -b.h) { scene.remove(b.mesh); b.gone = true; }
  }
  if (buildings.some(b => b.gone)) {
    buildings = buildings.filter(b => !b.gone);
    buildingMeshes = buildings.map(b => b.mesh);
  }

  G.shake = Math.max(0, G.shake - dt * 1.8);
  G.hurt = Math.max(0, G.hurt - dt * 1.5);
  if (G.msgT > 0) { G.msgT -= dt; if (G.msgT <= 0) $('#msg').style.opacity = 0; }
  if (G.hp <= 0) return endGame(false);
  updateHUD();
}
function shoot(e, speed, dmg, mat) {
  const from = new THREE.Vector3(e.x, e.y + (e.type === 'tank' ? 5.4 : 0), e.z);
  const to = new THREE.Vector3(G.p.x + G.p.vx * .5, G.p.y + EYE - 2, G.p.z + G.p.vz * .5);
  to.x += rnd(-4, 4); to.y += rnd(-3, 3); to.z += rnd(-4, 4);
  const v = to.sub(from).normalize().multiplyScalar(speed);
  const m = new THREE.Mesh(new THREE.SphereGeometry(e.type === 'tank' ? 1.3 : 1, 10, 8), mat);
  m.position.copy(from); scene.add(m);
  G.shots.push({ m, v, dmg, life: 7, col: mat.color.getHex() });
}
function hurt(n) {
  G.hp = Math.max(0, G.hp - n); G.hurt = 1; G.shake = Math.max(G.shake, .6);
  APP.sfx('hit');
  if (G.hp < 30 && G.hp > 0) say('⚠ 기체 손상 심각!', 1.2);
}

/* ---------------- 카메라 / HUD ---------------- */
function syncCamera(dt) {
  const p = G.p;
  const bob = Math.abs(Math.sin(p.phase));
  const sh = G.shake * G.shake;
  camera.position.set(p.x + rnd(-1, 1) * sh * 1.2, p.y + EYE + bob * 1.6 - .8 + rnd(-1, 1) * sh * 1.2, p.z + rnd(-1, 1) * sh * 1.2);
  camera.rotation.y = p.yaw;
  camera.rotation.x = p.pitch + (bob - .5) * .02;
  camera.rotation.z = Math.sin(p.phase) * .018 + (G.p.vx * Math.cos(p.yaw) - G.p.vz * Math.sin(p.yaw)) * -.0012;
  camera.updateMatrixWorld();
  // 조종석은 카메라보다 덜 흔들려서 '타고 있는' 느낌
  const cx = rnd(-1, 1) * sh * 10, cy = rnd(-1, 1) * sh * 10 + bob * 5;
  cockpit.style.transform = `translate(${cx}px, ${cy}px)`;
}
const lockEls = [0, 1, 2, 3].map(() => { const d = document.createElement('div'); d.className = 'lockon'; cockpit.appendChild(d); return d; });
const hpI = $('#hpBar i'), enI = $('#enBar i'), radar = $('#radar').getContext('2d');
function updateHUD(force) {
  $('#hurt').style.opacity = G.hurt * .9;
  // 조이스틱
  const fwd = clamp((keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + touch.my, -1, 1);
  const str = clamp((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + touch.mx, -1, 1);
  $('#stick').style.transform = `translate(${str * 18}%, ${-fwd * 14}%) rotate(${str * 12}deg)`;
  drawRadar();
  const lt = running && G.mslCd <= 0 ? lockTargets() : [];
  lockEls.forEach((el, i) => {
    const e = lt[i];
    if (!e) { el.style.display = 'none'; return; }
    tmp.set(e.x, e.y + (e.type === 'tank' ? 3.5 : 0), e.z).project(camera);
    el.style.display = 'block';
    el.style.left = (tmp.x * .5 + .5) * 100 + '%'; el.style.top = (-tmp.y * .5 + .5) * 100 + '%';
  });
  // 나침반
  const deg = ((-G.p.yaw * 180 / Math.PI) % 360 + 360) % 360;
  const strip = $('#compassStrip');
  if (!strip.dataset.ok) {
    let s = '';
    for (let k = -1; k < 3; k++) for (let d = 0; d < 360; d += 15) {
      const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d];
      s += `<span style="display:inline-block;width:2.2em;text-align:center">${lab || (d % 45 ? '·' : d)}</span>`;
    }
    strip.innerHTML = s; strip.dataset.ok = 1;
  }
  const unit = strip.firstChild.offsetWidth;
  strip.style.transform = `translateX(${-(deg / 15 + 24) * unit + strip.parentNode.clientWidth / 2 - unit / 2}px)`;

  G.hudT -= 1 / 60;
  if (!force && G.hudT > 0) return;
  G.hudT = .1;
  hpI.style.width = G.hp + '%'; $('#hpBar').classList.toggle('warn', G.hp < 30);
  enI.style.width = G.en + '%'; $('#enBar').classList.toggle('warn', G.en < 15);
  $('#spd').textContent = Math.round(Math.hypot(G.p.vx, G.p.vz) * 3.6);
  const lsrOk = G.lsrCd <= 0, mslOk = G.mslCd <= 0;
  $('#lsrBar i').style.width = (1 - G.lsrCd / LASER_CD) * 100 + '%'; $('#lsrBar').classList.toggle('warn', !lsrOk);
  $('#mslBar i').style.width = (1 - G.mslCd / MISSILE_CD) * 100 + '%'; $('#mslBar').classList.toggle('warn', !mslOk);
  $('#roarSt').textContent = G.roarCd > 0 ? `ROAR ${Math.ceil(G.roarCd)}s` : (G.en >= 30 ? 'ROAR READY [R]' : 'ROAR: EN 부족');
  $('#wave').textContent = G.wave > WAVES_TO_CLEAR ? `${G.wave} (자유)` : `${Math.max(1, G.wave)} / ${WAVES_TO_CLEAR}`;
  $('#foes').textContent = G.enemies.length;
  $('#kills').textContent = G.kills;
  $('#score').textContent = G.score;
  // 조준 거리
  if (running && ray) {
    ray.setFromCamera({ x: 0, y: 0 }, camera);
    let txt = '';
    for (const e of G.enemies) {
      tmp.set(e.x, e.y + (e.type === 'tank' ? 3.5 : 0), e.z);
      if (ray.ray.intersectSphere(new THREE.Sphere(tmp, e.r * 1.4), tmp2)) { txt = `◆ LOCK ${e.type === 'drone' ? '드론' : '탱크'} ${Math.round(tmp.distanceTo(camera.position))}m`; break; }
    }
    $('#range').textContent = txt;
  }
}
function drawRadar() {
  const c = radar, W = 220, Rr = 100, range = 260;
  c.fillStyle = '#04150c'; c.fillRect(0, 0, W, W);
  c.save(); c.translate(W / 2, W / 2);
  c.strokeStyle = 'rgba(93,255,154,.35)'; c.lineWidth = 1;
  for (const r of [Rr, Rr * .66, Rr * .33]) { c.beginPath(); c.arc(0, 0, r, 0, 7); c.stroke(); }
  c.beginPath(); c.moveTo(-Rr, 0); c.lineTo(Rr, 0); c.moveTo(0, -Rr); c.lineTo(0, Rr); c.stroke();
  // 스윕
  const a = (G.t * 2) % (Math.PI * 2);
  const grd = c.createConicGradient ? c.createConicGradient(a - .6, 0, 0) : null;
  if (grd) { grd.addColorStop(0, 'rgba(93,255,154,0)'); grd.addColorStop(.095, 'rgba(93,255,154,.35)'); grd.addColorStop(.1, 'rgba(93,255,154,0)'); c.fillStyle = grd; c.beginPath(); c.arc(0, 0, Rr, 0, 7); c.fill(); }
  const toR = (x, z) => {
    const dx = x - G.p.x, dz = z - G.p.z;
    const cs = Math.cos(G.p.yaw), sn = Math.sin(G.p.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs; // 카메라 기준 (앞 = -z)
    return [lx / range * Rr, lz / range * Rr];
  };
  // 건물
  c.fillStyle = 'rgba(93,255,154,.16)';
  for (const b of buildings) {
    if (b.collapsing) continue;
    const [x, y] = toR(b.x, b.z);
    if (x * x + y * y < Rr * Rr) c.fillRect(x - 2, y - 2, 4, 4);
  }
  for (const e of G.enemies) {
    let [x, y] = toR(e.x, e.z);
    const m = Math.hypot(x, y); if (m > Rr - 4) { x *= (Rr - 4) / m; y *= (Rr - 4) / m; }
    c.fillStyle = e.stun > 0 ? '#ffde59' : e.type === 'drone' ? '#ff4060' : '#ffa020';
    c.beginPath(); c.arc(x, y, e.type === 'tank' ? 5 : 4, 0, 7); c.fill();
  }
  c.fillStyle = '#5dff9a';
  c.beginPath(); c.moveTo(0, -8); c.lineTo(6, 6); c.lineTo(-6, 6); c.closePath(); c.fill();
  c.restore();
  c.fillStyle = '#5dff9a'; c.font = 'bold 16px monospace'; c.fillText('RADAR', 8, 20);
}

APP.mecha = { open, stop };
})();
