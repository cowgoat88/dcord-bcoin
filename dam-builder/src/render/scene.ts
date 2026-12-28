import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MATERIALS } from '../data/materials';
import { GRID } from '../level/millCreek';
import { LANDS, type Land } from '../sandbox/lands';
import type { Conduit } from '../sim/conduit';
import type { Pt } from '../level/dam';

const { nx, ny, dx } = GRID;
const N = nx * ny, LX = nx * dx, LY = ny * dx;
export const VEX = 1.5;
const Z0 = 84;
export type Overlay = 'none' | 'depth' | 'speed' | 'shear' | 'change';
export const OVERLAY_MAX: Record<Overlay, number> = { none: 1, depth: 10, speed: 6, shear: 300, change: 3 };

export interface Frame { z: Float32Array; h: Float32Array; speed: Float32Array; tau: Float32Array; diff: Float32Array; mat: Uint8Array }

const wx = (x: number) => x - LX / 2, wz = (y: number) => y - LY / 2, wy = (z: number) => (z - Z0) * VEX;

const terrainVert = `
attribute vec3 tint; attribute float overlay;
varying vec3 vTint; varying vec3 vPos; varying vec3 vN; varying float vOver;
void main(){ vTint=tint; vPos=position; vN=normal; vOver=overlay; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const terrainFrag = `
uniform vec3 sun; uniform float contours; uniform float mode; uniform float vex; uniform float z0;
varying vec3 vTint; varying vec3 vPos; varying vec3 vN; varying float vOver;
float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec3 n=normalize(vN);
  float grain=noise(vPos.xz*.9)*.5+noise(vPos.xz*.23)*.5;
  vec3 c=vTint*(.86+.28*grain);
  if(mode>.5){ float g=dot(c,vec3(.3,.55,.15)); c=mix(vec3(g),vec3(.93),.45);
    float a=clamp(abs(vOver),0.,1.); vec3 pole=vOver>0.?vec3(.145,.49,.88):vec3(.86,.24,.24);
    c=mix(c,pole,a>.015?.2+.75*sqrt(a):0.); }
  float light=.42+.72*max(0.,dot(n,sun))+.12*n.y;
  c*=light;
  float e=vPos.y/vex+z0;
  float w=fwidth(e);
  float minor=1.-smoothstep(0.,1.3,abs(fract(e-.5)-.5)/max(w,1e-4));
  float major=1.-smoothstep(0.,1.8,abs(fract(e/5.-.5)-.5)*5./max(w,1e-4));
  float fade=clamp(1.-w*1.6,0.,1.);
  c=mix(c,c*.45,contours*max(minor*.35*fade,major*.65));
  gl_FragColor=vec4(pow(c,vec3(1./2.2)),1.);
}`;
const waterVert = `
attribute float depth; attribute float speed; attribute float overlay;
varying float vD; varying float vS; varying float vO; varying vec3 vPos; varying vec3 vN; varying vec3 vView;
void main(){ vD=depth; vS=speed; vO=overlay; vPos=position; vN=normal; vec4 m=modelViewMatrix*vec4(position,1.0); vView=cameraPosition-position; gl_Position=projectionMatrix*m; }`;
const waterFrag = `
uniform vec3 sun; uniform float t; uniform float mode;
varying float vD; varying float vS; varying float vO; varying vec3 vPos; varying vec3 vN; varying vec3 vView;
float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
void main(){
  if(vD<.01) discard;
  vec2 p=vPos.xz;
  float flow=clamp(vS*.3,0.,1.);
  float a=noise(p*.55+vec2(-t*(.5+vS*.35),t*.2)), b=noise(p*1.2+vec2(-t*(.8+vS*.5),-t*.3));
  vec3 n=normalize(normalize(vN)+vec3(a-.5,0.,b-.5)*(.16+.3*flow));
  vec3 v=normalize(vView);
  vec3 deep=vec3(.02,.13,.2), shallow=vec3(.10,.36,.38);
  vec3 c=mix(shallow,deep,1.-exp(-vD*.45));
  float fres=pow(1.-max(0.,dot(n,v)),4.);
  c=mix(c,vec3(.55,.68,.76),.12+.6*fres);
  c+=vec3(1.,.95,.85)*pow(max(0.,dot(reflect(-sun,n),v)),90.)*.7;
  float foam=smoothstep(2.6,6.5,vS+2.2*(b-.5))*smoothstep(.35,.7,a*.5+b*.6);
  c=mix(c,vec3(.9,.94,.95),foam*.75);
  float alpha=clamp(.45+vD*.6,0.,.93)*smoothstep(.01,.06,vD);
  if(mode>.5){ float q=clamp(vO,0.,1.); vec3 lo=vec3(.8,.89,.99),mid=vec3(.2,.55,.93),hi=vec3(.055,.24,.49);
    c=q<.5?mix(lo,mid,q*2.):mix(mid,hi,q*2.-1.); c=pow(c,vec3(2.2)); alpha=.95; }
  gl_FragColor=vec4(pow(c,vec3(1./2.2)),alpha);
}`;

export class Scene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
  readonly controls: OrbitControls;
  private scene = new THREE.Scene();
  private terrain: THREE.BufferGeometry;
  private water: THREE.BufferGeometry;
  private skirt: THREE.BufferGeometry;
  private tMat: THREE.ShaderMaterial;
  private wMat: THREE.ShaderMaterial;
  private ghost: THREE.Mesh;
  private marks = new THREE.Group();
  private preview = new THREE.Group();
  private pipes = new THREE.Group();
  private trees: THREE.InstancedMesh | null = null;
  private treeAt: { k: number; m: THREE.Matrix4; y: number }[] = [];
  frame: Frame | null = null;
  overlay: Overlay = 'none';
  private surf = new Float32Array(N);
  private readonly lin: [number, number, number][];
  frames = 0;

  constructor(canvas: HTMLCanvasElement, land: Land = LANDS.valley) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.scene.background = new THREE.Color(0xc6d3da);
    this.camera.position.set(330, 235, 300);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(70, 0, 0);
    this.controls.maxPolarAngle = 1.45; this.controls.minDistance = 40; this.controls.maxDistance = 1100;
    this.controls.enableDamping = true;
    this.lin = MATERIALS.map((m) => { const c = new THREE.Color(m.color); return [c.r, c.g, c.b]; });

    const sun = new THREE.Vector3(-0.5, 0.72, -0.48).normalize();
    const index: number[] = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
    const grid = (attrs: [string, number][]) => {
      const g = new THREE.BufferGeometry(), pos = new Float32Array(N * 3);
      for (let k = 0; k < N; k++) { pos[k * 3] = wx(((k % nx) + 0.5) * dx); pos[k * 3 + 2] = wz((Math.floor(k / nx) + 0.5) * dx); }
      const add = (n: string, a: Float32Array, s: number) => g.setAttribute(n, new THREE.BufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage));
      add('position', pos, 3); add('normal', new Float32Array(N * 3), 3);
      for (const [n, s] of attrs) add(n, new Float32Array(N * s), s);
      g.setIndex(index);
      return g;
    };
    this.terrain = grid([['tint', 3], ['overlay', 1]]);
    this.water = grid([['depth', 1], ['speed', 1], ['overlay', 1]]);
    this.tMat = new THREE.ShaderMaterial({ vertexShader: terrainVert, fragmentShader: terrainFrag, uniforms: { sun: { value: sun }, contours: { value: 1 }, mode: { value: 0 }, vex: { value: VEX }, z0: { value: Z0 } } });
    this.wMat = new THREE.ShaderMaterial({ vertexShader: waterVert, fragmentShader: waterFrag, transparent: true, depthWrite: false, uniforms: { sun: { value: sun }, t: { value: 0 }, mode: { value: 0 } } });
    for (const [g, m, o] of [[this.terrain, this.tMat, 0], [this.water, this.wMat, 2]] as const) {
      const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = o; this.scene.add(mesh);
    }

    // block sides
    this.skirt = new THREE.BufferGeometry();
    this.skirt.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.edge().length * 6), 3));
    const si: number[] = [];
    for (let e = 0; e < this.edge().length - 1; e++) si.push(e * 2, e * 2 + 1, e * 2 + 2, e * 2 + 2, e * 2 + 1, e * 2 + 3);
    this.skirt.setIndex(si);
    const sk = new THREE.Mesh(this.skirt, new THREE.MeshBasicMaterial({ color: 0x5d5148, side: THREE.DoubleSide }));
    sk.frustumCulled = false; this.scene.add(sk);

    this.scene.add(new THREE.HemisphereLight(0xe8f0f5, 0x5c5a45, 1.8));
    const dl = new THREE.DirectionalLight(0xfff2dc, 2); dl.position.copy(sun).multiplyScalar(500); this.scene.add(dl);

    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ color: 0xf47230, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
    this.ghost.frustumCulled = false; this.ghost.renderOrder = 3; this.scene.add(this.ghost, this.marks, this.preview, this.pipes);

    this.setLand(land);
  }

  /** Dress the ground with this land's trees and houses. */
  setLand(land: Land) {
    if (this.trees) { this.scene.remove(this.trees); this.trees.geometry.dispose(); this.trees.dispose(); }
    for (const h of this.houses) this.scene.remove(h.m);
    this.treeAt = []; this.houses = [];
    this.trees = this.plant(land); this.town(land);
  }

  private edge(): number[] {
    const e: number[] = [];
    for (let i = 0; i < nx; i++) e.push(i);
    for (let j = 0; j < ny; j++) e.push(j * nx + nx - 1);
    for (let i = nx - 1; i >= 0; i--) e.push((ny - 1) * nx + i);
    for (let j = ny - 1; j >= 0; j--) e.push(j * nx);
    return e;
  }

  private plant(land: Land): THREE.InstancedMesh {
    const cone = new THREE.ConeGeometry(2.1, 8, 6); cone.translate(0, 5, 0);
    const mesh = new THREE.InstancedMesh(cone, new THREE.MeshLambertMaterial({ color: 0xffffff }), 900);
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const col = new THREE.Color();
    for (let tries = 0; this.treeAt.length < 900 && tries < 9000; tries++) {
      const x = rnd() * (LX - 8) + 4, y = rnd() * (LY - 8) + 4;
      const density = land.trees(x, y);
      if (density <= 0 || rnd() > density || Math.sin(x * 0.03) * Math.cos(y * 0.045) < -0.25) continue;
      const k = Math.floor(y / dx) * nx + Math.floor(x / dx), size = 0.65 + rnd() * 0.7;
      this.treeAt.push({ k, y: NaN, m: new THREE.Matrix4().compose(new THREE.Vector3(wx(x), 0, wz(y)), new THREE.Quaternion(), new THREE.Vector3(size, size, size)) });
      mesh.setColorAt(this.treeAt.length - 1, col.setHSL(0.27 + rnd() * 0.07, 0.28, 0.2 + rnd() * 0.09));
    }
    mesh.count = this.treeAt.length; mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  private houses: { m: THREE.Object3D; k: number }[] = [];
  private town(land: Land) {
    const wall = new THREE.MeshLambertMaterial({ color: 0xe9e2d5 }), roof = new THREE.MeshLambertMaterial({ color: 0x8c4a3a });
    for (const [x, y] of land.houses) {
      const g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(8, 5, 6), wall); b.position.y = 2.2;
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 4.6, 3.2, 4), roof); r.rotation.y = Math.PI / 4; r.scale.set(1.35, 1, 1.05); r.position.y = 6.2;
      g.add(b, r); g.position.set(wx(x), 0, wz(y)); g.rotation.y = (x % 7) * 0.1;
      this.scene.add(g); this.houses.push({ m: g, k: Math.floor(y / dx) * nx + Math.floor(x / dx) });
    }
  }

  update(f: Frame) {
    this.frame = f;
    const { z, h } = f;
    const tp = this.terrain.attributes.position.array as Float32Array, tint = this.terrain.attributes.tint.array as Float32Array;
    const to = this.terrain.attributes.overlay.array as Float32Array;
    const wp = this.water.attributes.position.array as Float32Array;
    const wd = this.water.attributes.depth.array as Float32Array, ws = this.water.attributes.speed.array as Float32Array, wo = this.water.attributes.overlay.array as Float32Array;
    const src = this.overlay === 'speed' ? f.speed : this.overlay === 'shear' ? f.tau : h;
    const max = OVERLAY_MAX[this.overlay];
    for (let k = 0; k < N; k++) {
      tp[k * 3 + 1] = wy(z[k]);
      const c = this.lin[f.mat[k]];
      // wet ground reads darker
      const d = h[k] > 0.01 ? 0.72 : 1;
      tint[k * 3] = c[0] * d; tint[k * 3 + 1] = c[1] * d; tint[k * 3 + 2] = c[2] * d;
      to[k] = f.diff[k] / OVERLAY_MAX.change;
      let s = z[k] + h[k];
      if (h[k] < 0.02) {
        // extend the neighbouring water level into dry cells so shorelines cut the ground cleanly
        let best = -1e9;
        const i = k % nx;
        for (const n of [i > 0 ? k - 1 : k, i < nx - 1 ? k + 1 : k, k >= nx ? k - nx : k, k < N - nx ? k + nx : k])
          if (h[n] >= 0.02) best = Math.max(best, z[n] + h[n]);
        s = best > -1e8 && best < z[k] + 0.02 ? best : z[k] - 0.4;
        wd[k] = best > -1e8 && best < z[k] + 0.02 ? 0.05 : 0;
      } else wd[k] = h[k];
      this.surf[k] = s;
      wp[k * 3 + 1] = wy(s);
      ws[k] = f.speed[k]; wo[k] = Math.min(1, src[k] / max);
    }
    this.normals(z, this.terrain); this.normals(this.surf, this.water);
    for (const [g, names] of [[this.terrain, ['position', 'normal', 'tint', 'overlay']], [this.water, ['position', 'normal', 'depth', 'speed', 'overlay']]] as const)
      for (const n of names) g.attributes[n].needsUpdate = true;
    const sp = this.skirt.attributes.position.array as Float32Array;
    this.edge().forEach((k, e) => {
      const X = tp[k * 3], Z = tp[k * 3 + 2];
      sp.set([X, wy(z[k]), Z, X, wy(Z0 - 6), Z], e * 6);
    });
    this.skirt.attributes.position.needsUpdate = true;
    const trees = this.trees!;
    this.treeAt.forEach((t, i) => {
      const y = Math.abs(f.diff[t.k]) < 0.3 && h[t.k] < 1.5 ? wy(z[t.k]) : -500;
      if (y === t.y) return;
      t.y = y; t.m.elements[13] = y; trees.setMatrixAt(i, t.m); trees.instanceMatrix.needsUpdate = true;
    });
    for (const o of this.houses) o.m.position.y = wy(z[o.k]);
    this.tMat.uniforms.mode.value = this.overlay === 'change' ? 1 : 0;
    this.wMat.uniforms.mode.value = this.overlay === 'depth' || this.overlay === 'speed' || this.overlay === 'shear' ? 1 : 0;
  }

  private normals(a: Float32Array, g: THREE.BufferGeometry) {
    const n = g.attributes.normal.array as Float32Array;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const gx = (a[i < nx - 1 ? k + 1 : k] - a[i > 0 ? k - 1 : k]) * VEX, gz = (a[j < ny - 1 ? k + nx : k] - a[j > 0 ? k - nx : k]) * VEX;
      const s = 2 * dx, l = 1 / Math.hypot(gx, s, gz);
      n[k * 3] = -gx * l; n[k * 3 + 1] = s * l; n[k * 3 + 2] = -gz * l;
    }
  }

  /** Translucent model of the planned dam. */
  setGhost(target: Float32Array | null) {
    const g = new THREE.BufferGeometry();
    if (target) {
      const pos: number[] = [], h = dx / 2;
      // one flat-topped quad per cell corner set, joined where all four corners belong to the works
      const at = (k: number) => target[k];
      for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const k = j * nx + i, q = [k, k + 1, k + nx, k + nx + 1];
        if (q.some((c) => Number.isNaN(at(c)))) continue;
        const x = wx(i * dx + h), z = wz(j * dx + h), v = q.map((c) => wy(at(c) + 0.1));
        pos.push(x, v[0], z, x, v[2], z + dx, x + dx, v[1], z, x + dx, v[1], z, x, v[2], z + dx, x + dx, v[3], z + dx);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
    }
    this.ghost.geometry.dispose(); this.ghost.geometry = g;
  }
  showPlan(v: boolean) { this.ghost.visible = v; this.marks.visible = v; }

  private ground(p: Pt): number {
    if (!this.frame) return 0;
    const i = Math.min(nx - 1, Math.max(0, Math.floor(p[0] / dx))), j = Math.min(ny - 1, Math.max(0, Math.floor(p[1] / dx)));
    return this.frame.z[j * nx + i];
  }

  private drape(p: Pt, q: Pt, color: number, radius: number, lift = 1.2): THREE.Object3D {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(2, Math.ceil(L / 5)), pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const c: Pt = [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n];
      pts.push(new THREE.Vector3(wx(c[0]), wy(this.ground(c)) + lift, wz(c[1])));
    }
    return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, radius, 6), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
  }

  setPreview(kind: 'none' | 'line' | 'ring', p: Pt = [0, 0], q: Pt = [0, 0], width = 1) {
    clear(this.preview);
    if (kind === 'line') { const m = this.drape(p, q, 0xf47230, Math.max(0.8, width / 6)); m.renderOrder = 9; this.preview.add(m); }
    if (kind === 'ring') {
      const pts: THREE.Vector3[] = [];
      for (let a = 0; a < 40; a++) {
        const c: Pt = [p[0] + width * Math.cos((a * Math.PI) / 20), p[1] + width * Math.sin((a * Math.PI) / 20)];
        pts.push(new THREE.Vector3(wx(c[0]), wy(this.ground(c)) + 0.8, wz(c[1])));
      }
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 80, 0.45, 5, true), new THREE.MeshBasicMaterial({ color: 0xf47230, depthTest: false, transparent: true }));
      m.renderOrder = 9; this.preview.add(m);
    }
  }
  setAxis(a: Pt | null, b: Pt | null) {
    clear(this.marks);
    if (a && b) { const m = this.drape(a, b, 0x191919, 0.5, 1); m.renderOrder = 8; this.marks.add(m); }
  }
  private pipeKey = '';
  setConduit(c: Conduit | null) {
    const key = c ? JSON.stringify([c.inlet, c.outlet, c.diameter, c.open]) : '';
    if (key === this.pipeKey) return;
    this.pipeKey = key; clear(this.pipes);
    if (!c || !c.open) return; // plugged conduits are out of the picture
    const v = (p: Pt, z: number) => new THREE.Vector3(wx(p[0]), wy(z + c.diameter / 2), wz(p[1]));
    const curve = new THREE.LineCurve3(v(c.inlet, c.zIn), v(c.outlet, c.zOut));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 2, Math.max(1, c.diameter * 0.75), 10), new THREE.MeshBasicMaterial({ color: 0x4a5a66, transparent: true, opacity: 0.55, depthTest: false }));
    tube.renderOrder = 7; this.pipes.add(tube);
    for (const [p, z] of [[c.inlet, c.zIn], [c.outlet, c.zOut]] as const) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(3, c.diameter * VEX + 1.5, c.diameter + 2.5), new THREE.MeshLambertMaterial({ color: 0xcfd2d4 }));
      b.position.copy(v(p, z)); this.pipes.add(b);
    }
  }

  /** Plan position under the pointer, by marching the ray across the height field. */
  pick(cx: number, cy: number): Pt | null {
    if (!this.frame) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, 1 - ((cy - r.top) / r.height) * 2), this.camera);
    const o = ray.ray.origin, d = ray.ray.direction, p = new THREE.Vector3();
    let prev = 0;
    const below = (s: number): boolean | null => {
      p.copy(d).multiplyScalar(s).add(o);
      const x = p.x + LX / 2, y = p.z + LY / 2;
      if (x < 0 || y < 0 || x >= LX || y >= LY) return null;
      return p.y < wy(this.ground([x, y]));
    };
    for (let s = 10; s < 2500; s += 3) {
      if (below(s)) {
        let a = prev, b = s;
        for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
        below(b);
        return [p.x + LX / 2, p.z + LY / 2];
      }
      prev = s;
    }
    return null;
  }

  /** Screen position of a plan point, for tests and labels. */
  project(p: Pt): [number, number] {
    const v = new THREE.Vector3(wx(p[0]), wy(this.ground(p)), wz(p[1])).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }

  setContours(v: boolean) { this.tMat.uniforms.contours.value = v ? 1 : 0; }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    this.camera.fov = w < h ? 60 : 42;
    this.camera.updateProjectionMatrix();
  }
  render(time: number) {
    this.wMat.uniforms.t.value = time / 1000;
    this.controls.update(); this.renderer.render(this.scene, this.camera); this.frames++;
  }
}

function clear(g: THREE.Group) {
  for (const c of [...g.children]) {
    g.remove(c);
    c.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }
}
