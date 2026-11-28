import * as THREE from 'three';
import { getKeyboardLayout, type KeySpec, type KeyboardLayoutId } from '../keyboardLayout';
import type { CatHitZone, KeyboardOrientation, PeekEdge, TailKeyMode } from '../catEngine';
import { DEFAULT_TAIL_KEY_IDS } from '../catEngine';
import { KeyboardAndMouse3D, Spring3D, clamp } from '../keyboard3d';
import { LovebirdRig } from './LovebirdRig';
import {
  normalizeLovebirdStyle,
  selectNearestFoot,
  shouldPeckKey,
  type BirdSide,
  type LovebirdStyle,
} from './actionRouter';

interface FootTrack {
  side: BirdSide;
  home: THREE.Vector3;
  pos: THREE.Vector3;
  from: THREE.Vector3;
  spring: Spring3D;
  keyId: string | null;
  down: boolean;
  t0: number;
  duration: number;
}

interface PeckTrack {
  keyId: string | null;
  down: boolean;
  t0: number;
  amount: number;
}

interface KeyPopup {
  sprite: THREE.Sprite;
  born: number;
}

const HOME_LEFT = new THREE.Vector3(0.23, 0.23, 0.72);
const HOME_RIGHT = new THREE.Vector3(-0.23, 0.23, 0.72);
const WING_REST = new THREE.Vector3(-0.50, 0.58, 0.02);
const expApproach = (speed: number, dt: number) => 1 - Math.exp(-speed * dt);
const smoothstep01 = (v: number) => {
  const x = clamp(v, 0, 1);
  return x * x * (3 - 2 * x);
};

function makePopupTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(17, 37, 48, 0.90)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 176, 58, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(121, 201, 230, 0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.font = '600 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#effaff';
    ctx.fillText(text.slice(0, 9), 96, 38, 156);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Desktop lovebird engine: feet type, anatomical right wing mice, beak pecks. */
export class LovebirdEngine {
  public showKeyBubbles = true;
  public privacyMode = false;
  public wheelPreview = false;
  public onDeepSleep: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly desk: KeyboardAndMouse3D;
  private readonly rig = new LovebirdRig();
  private readonly feet: Record<BirdSide, FootTrack>;
  private readonly peck: PeckTrack = { keyId: null, down: false, t0: -100, amount: 0 };
  private readonly rightWing = new Spring3D(WING_REST.clone(), 4.4, 0.80);
  private readonly popups: KeyPopup[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  private style: LovebirdStyle = '3d';
  private keyboardLayout: KeyboardLayoutId = '65';
  private keyboardOrientation: KeyboardOrientation = 'cat';
  private peckMode: TailKeyMode = 'smart';
  private peckKeyIds = new Set<string>(DEFAULT_TAIL_KEY_IDS);
  private pickerSelection = new Set<string>();
  private pickerHover: string | null = null;
  private peekEdge: PeekEdge = 'none';
  private peekPreview: PeekEdge = 'none';
  private renderScale = 1;
  private lastFoot: BirdSide | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private lastFrame = 0;
  private lastRendered = 0;
  private fpsCap = 0;
  private elapsed = 0;
  private lastInput = 0;
  private lastMouse = -100;
  private lastKey = -100;
  private leftMouseDown = false;
  private rightMouseDown = false;
  private petUntil = -100;
  private happyUntil = -100;
  private curiousUntil = -100;
  private angryUntil = -100;
  private sleeping = false;
  private sleepNotified = false;
  private dragging = false;
  private dragVelocity = 0;
  private petAmount = 0;
  private happyAmount = 0;
  private curiousAmount = 0;
  private angryAmount = 0;
  private sleepyAmount = 0;
  private dragAmount = 0;
  private bodyShiftX = 0;
  private cameraKey = '';
  private readonly handleContextRestored = () => {
    this.cameraKey = '';
    this.resize();
  };

  constructor(canvas: HTMLCanvasElement, _opts: { embedded?: boolean } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 80);
    this.scene.add(new THREE.HemisphereLight('#e8f6ff', '#567080', 2.2));
    const keyLight = new THREE.DirectionalLight('#ffffff', 2.5);
    keyLight.position.set(3, 6, 5);
    this.scene.add(keyLight);
    const rim = new THREE.DirectionalLight('#8bdcff', 1.2);
    rim.position.set(-4, 3, -2);
    this.scene.add(rim);

    this.scene.add(this.rig.root);
    this.desk = new KeyboardAndMouse3D(this.scene);
    this.desk.setAccentColors('#77d7ff', '#ffb3c8');
    this.desk.rebuildBoard('65', 'cat');

    const makeFoot = (side: BirdSide, home: THREE.Vector3): FootTrack => ({
      side,
      home: home.clone(),
      pos: home.clone(),
      from: home.clone(),
      spring: new Spring3D(home.clone(), 4.0, 0.80),
      keyId: null,
      down: false,
      t0: -100,
      duration: 0.085,
    });
    this.feet = { L: makeFoot('L', HOME_LEFT), R: makeFoot('R', HOME_RIGHT) };
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    this.resize();
  }

  public resize(): void {
    if (this.wheelPreview) return;
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : this.canvas.clientWidth || 640);
    const h = Math.max(1, parent ? parent.clientHeight : this.canvas.clientHeight || 420);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.cameraKey = '';
  }

  public start(): void {
    if (this.disposed || this.rafId !== null) return;
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  public stop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  private readonly frame = (now: number) => {
    this.rafId = null;
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const minFrameMs = this.fpsCap > 0 ? 1000 / this.fpsCap : 0;
    if (!minFrameMs || now - this.lastRendered >= minFrameMs - 1) {
      this.lastRendered = now;
      this.update(dt);
      this.renderer.render(this.scene, this.camera);
    }
    this.rafId = requestAnimationFrame(this.frame);
  };

  private update(dt: number): void {
    this.elapsed += dt;
    const t = this.elapsed;
    if (!this.sleeping && t - this.lastInput > 55) this.sleeping = true;
    if (this.sleeping && t - this.lastInput > 120 && !this.sleepNotified) {
      this.sleepNotified = true;
      this.onDeepSleep?.();
    }

    this.petAmount += ((t < this.petUntil ? 1 : 0) - this.petAmount) * expApproach(9, dt);
    this.happyAmount += ((t < this.happyUntil ? 1 : 0) - this.happyAmount) * expApproach(8, dt);
    this.curiousAmount += ((t < this.curiousUntil ? 1 : 0) - this.curiousAmount) * expApproach(7, dt);
    this.angryAmount += ((t < this.angryUntil ? 1 : 0) - this.angryAmount) * expApproach(10, dt);
    this.sleepyAmount += ((this.sleeping ? 1 : 0) - this.sleepyAmount) * expApproach(2.5, dt);
    this.dragAmount += ((this.dragging ? 1 : 0) - this.dragAmount) * expApproach(8, dt);
    this.dragVelocity *= Math.exp(-5 * dt);

    for (const side of ['L', 'R'] as const) {
      const foot = this.feet[side];
      if (foot.keyId) {
        const key = this.desk.keyTopWorld(foot.keyId, this.tmp);
        if (foot.down) {
          const u = clamp((t - foot.t0) / foot.duration, 0, 1);
          foot.pos.lerpVectors(foot.from, key, smoothstep01(u));
          foot.pos.y += Math.sin(u * Math.PI) * 0.16;
          foot.spring.x.copy(foot.pos);
          foot.spring.v.set(0, 0, 0);
        } else {
          this.tmp2.copy(key);
          this.tmp2.y += 0.13;
          this.tmp2.z -= 0.025;
          foot.pos.copy(foot.spring.step(this.tmp2, dt));
          if (t - foot.t0 > 0.65) foot.keyId = null;
        }
      } else {
        foot.pos.copy(foot.spring.step(foot.home, dt));
      }
    }

    const peckTarget = this.peck.down ? 1 : 0;
    this.peck.amount += (peckTarget - this.peck.amount) * expApproach(this.peck.down ? 22 : 10, dt);
    let headTarget: THREE.Vector3 | null = null;
    if (this.peck.keyId && this.peck.amount > 0.005) {
      headTarget = this.desk.keyTopWorld(this.peck.keyId, new THREE.Vector3());
      // A lovebird pecks with a short forward bow, not a long rubber neck. Keep
      // the head inside the body's silhouette and let the torso supply the reach.
      headTarget.x = clamp(headTarget.x * 0.42, -0.46, 0.46);
      headTarget.y = clamp(headTarget.y + 0.12, 0.60, 1.05);
      headTarget.z = clamp(headTarget.z - 0.20, 0.34, 0.66);
      if (!this.peck.down && this.peck.amount < 0.025) {
        this.peck.keyId = null;
        headTarget = null;
      }
    }

    const mousing = !this.sleeping && (this.leftMouseDown || this.rightMouseDown || t - this.lastMouse < 1.35);
    const wingTarget = mousing ? this.desk.mouseTopWorld(this.tmp) : this.tmp.copy(WING_REST);
    this.rightWing.step(wingTarget, dt);

    const steppingFoot = this.lastFoot ? this.feet[this.lastFoot] : null;
    const shiftTarget = steppingFoot?.keyId ? clamp(steppingFoot.pos.x * 0.38, -0.32, 0.32) : 0;
    this.bodyShiftX += (shiftTarget - this.bodyShiftX) * expApproach(8, dt);

    this.rig.update({
      time: t,
      feet: { L: this.feet.L.pos, R: this.feet.R.pos },
      footDown: { L: this.feet.L.down, R: this.feet.R.down },
      rightWingTarget: this.rightWing.x,
      headTarget,
      peck: this.peck.amount,
      pet: this.petAmount,
      happy: this.happyAmount,
      angry: this.angryAmount,
      sleepy: this.sleepyAmount,
      curious: this.curiousAmount,
      dragging: this.dragAmount,
      bodyShiftX: this.bodyShiftX,
      privacy: this.privacyMode,
    });
    this.desk.update(dt, this.leftMouseDown, this.rightMouseDown, 0, this.privacyMode ? 1 : 0);
    this.updatePopups(t);
    this.updateCamera();
  }

  private updateCamera(): void {
    const is108 = this.desk.getLayoutId() === '108';
    const key = `${this.style}|${is108}|${this.camera.aspect.toFixed(3)}|${this.renderScale}`;
    if (key === this.cameraKey) return;
    this.cameraKey = key;
    const aspectFit = Math.max(0.68, this.camera.aspect);
    const distance = (is108 ? 9.0 : 7.2) / Math.min(1.35, aspectFit) / Math.max(0.3, this.renderScale);
    const elevation = this.style === '2d' ? 0.16 : 0.30;
    this.camera.position.set(0, 1.0 + Math.sin(elevation) * distance, 0.30 + Math.cos(elevation) * distance);
    this.camera.lookAt(0, 0.86, 0.35);
    this.camera.fov = this.style === '2d' ? 32 : 35;
    this.camera.updateProjectionMatrix();
  }

  private wake(): void {
    this.lastInput = this.elapsed;
    this.sleeping = false;
    this.sleepNotified = false;
    if (this.rafId === null) this.start();
  }

  public onKeyDown(vk: number, repeat = false): void {
    this.wake();
    if (repeat || this.privacyMode) return;
    const key = this.desk.resolveKey(vk);
    if (!key) return;
    this.lastKey = this.elapsed;
    if (shouldPeckKey(key.spec.id, this.peckMode, this.peckKeyIds, this.desk.isRightEdgeTailKey(key.spec.id), this.elapsed < this.angryUntil)) {
      this.triggerPeck(key.spec.id, key.spec.bubble || key.spec.label || key.spec.id);
      return;
    }
    const side = selectNearestFoot(
      { x: key.x, z: key.z },
      this.feet.L.pos,
      this.feet.R.pos,
      this.lastFoot,
    );
    this.lastFoot = side;
    const foot = this.feet[side];
    if (foot.keyId && foot.keyId !== key.spec.id) this.desk.setKeyDown(foot.keyId, false);
    foot.from.copy(foot.pos);
    foot.keyId = key.spec.id;
    foot.down = true;
    foot.t0 = this.elapsed;
    const target = this.desk.keyTopWorld(key.spec.id, this.tmp);
    foot.duration = clamp(foot.pos.distanceTo(target) * 0.075, 0.055, 0.115);
    this.desk.setKeyDown(key.spec.id, true);
    if (this.showKeyBubbles) this.spawnKeyPopup(key.spec.bubble || key.spec.label || key.spec.id, target);
  }

  public onKeyUp(vk: number): void {
    const key = this.desk.resolveKey(vk);
    if (!key) return;
    this.desk.setKeyDown(key.spec.id, false);
    for (const side of ['L', 'R'] as const) {
      const foot = this.feet[side];
      if (foot.keyId === key.spec.id) {
        foot.down = false;
        foot.t0 = this.elapsed;
      }
    }
    if (this.peck.keyId === key.spec.id) this.peck.down = false;
  }

  private triggerPeck(keyId: string, label = keyId): void {
    if (this.peck.keyId && this.peck.keyId !== keyId) this.desk.setKeyDown(this.peck.keyId, false);
    this.peck.keyId = keyId;
    this.peck.down = true;
    this.peck.t0 = this.elapsed;
    this.desk.setKeyDown(keyId, true);
    if (this.showKeyBubbles) {
      const target = this.desk.keyTopWorld(keyId, this.tmp);
      this.spawnKeyPopup(label, target);
    }
  }

  public triggerBeakPeckDemo(): void {
    this.wake();
    const id = this.desk.getKeyById('enter') ? 'enter' : 'space';
    this.triggerPeck(id, id === 'enter' ? 'Enter' : 'Space');
    window.setTimeout(() => {
      if (this.peck.keyId === id) {
        this.peck.down = false;
        this.desk.setKeyDown(id, false);
      }
    }, 180);
  }

  /** Backwards-compatible MCP alias: the action is now a beak peck, never a tail slap. */
  public triggerTailPatDemo(): void {
    this.triggerBeakPeckDemo();
  }

  public onGlobalMouseMove(nx: number, ny: number): void {
    this.wake();
    this.desk.setMouseNormalized(clamp(nx, 0, 1), clamp(ny, 0, 1));
    this.lastMouse = this.elapsed;
  }

  public onMouseDown(btn: string): void {
    this.wake();
    this.lastMouse = this.elapsed;
    if (btn === 'left') this.leftMouseDown = true;
    if (btn === 'right') this.rightMouseDown = true;
    if (btn === 'middle') this.desk.pulseScrollWheel();
  }

  public onMouseUp(btn: string): void {
    if (btn === 'left') this.leftMouseDown = false;
    if (btn === 'right') this.rightMouseDown = false;
  }

  public onMouseWheel(): void {
    this.wake();
    this.lastMouse = this.elapsed;
    this.desk.pulseScrollWheel();
  }

  public onWindowCursor(relX: number, relY: number, overPet: boolean): void {
    if (overPet && relY < 0.64 && !this.leftMouseDown && !this.rightMouseDown) {
      this.petUntil = this.elapsed + 0.35;
      this.angryUntil = -100;
      this.wake();
    }
  }

  public hitTestCatZoneAtClientPoint(clientX: number, clientY: number): CatHitZone {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0.25 || x > 0.75 || y < 0.18 || y > 0.72) return null;
    if (Math.abs(x - 0.5) < 0.075 && y > 0.35 && y < 0.51) return 'nose';
    if (y < 0.46) return 'head';
    if (y < 0.58 && Math.abs(x - 0.5) < 0.15) return 'chin';
    return 'body';
  }

  private projectKeys(): Array<{ spec: KeySpec; x: number; y: number; z: number }> {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return [];
    this.camera.updateMatrixWorld();
    return getKeyboardLayout(this.keyboardLayout).keys.map((spec) => {
      const point = this.desk.keyTopWorld(spec.id, new THREE.Vector3()).project(this.camera);
      return {
        spec,
        x: rect.left + (point.x + 1) * 0.5 * rect.width,
        y: rect.top + (1 - point.y) * 0.5 * rect.height,
        z: point.z,
      };
    });
  }

  public getKeyboardClientBounds(): DOMRect {
    const projected = this.projectKeys().filter(({ z }) => z >= -1 && z <= 1);
    const rect = this.canvas.getBoundingClientRect();
    if (projected.length === 0) return new DOMRect(rect.left, rect.top, 0, 0);
    const pad = Math.max(10, rect.width * 0.012);
    const left = Math.min(...projected.map(({ x }) => x)) - pad;
    const right = Math.max(...projected.map(({ x }) => x)) + pad;
    const top = Math.min(...projected.map(({ y }) => y)) - pad;
    const bottom = Math.max(...projected.map(({ y }) => y)) + pad;
    return new DOMRect(left, top, right - left, bottom - top);
  }

  public hitTestKeyAtClientPoint(clientX: number, clientY: number): KeySpec | null {
    let nearest: { spec: KeySpec; distance: number } | null = null;
    for (const key of this.projectKeys()) {
      if (key.z < -1 || key.z > 1) continue;
      const distance = Math.hypot(clientX - key.x, clientY - key.y);
      if (!nearest || distance < nearest.distance) nearest = { spec: key.spec, distance };
    }
    const threshold = Math.max(18, this.canvas.clientWidth * 0.018);
    return nearest && nearest.distance <= threshold ? nearest.spec : null;
  }

  public setTailPickerHover(keyId: string): void {
    const next = keyId || null;
    if (this.pickerHover === next) return;
    if (this.pickerHover && !this.pickerSelection.has(this.pickerHover)) {
      this.desk.setKeyDown(this.pickerHover, false);
    }
    this.pickerHover = next;
    if (next) this.desk.setKeyDown(next, true);
  }

  public setTailPickerActive(active: boolean, selection = this.pickerSelection): void {
    this.pickerSelection = new Set(selection);
    this.pickerHover = null;
    this.desk.releaseAllKeys();
    if (active) {
      for (const id of this.pickerSelection) this.desk.setKeyDown(id, true);
    }
  }

  public onCatTapAtClientPoint(clientX: number, clientY: number): CatHitZone {
    const zone = this.hitTestCatZoneAtClientPoint(clientX, clientY);
    if (zone === 'nose') this.triggerCuriousDemo(1.4);
    else if (zone) this.triggerHappyDemo(zone === 'head' || zone === 'chin' ? 1.5 : 0.8);
    return zone;
  }

  public triggerCuriousDemo(seconds = 3.6): void {
    this.wake();
    this.curiousUntil = this.elapsed + seconds;
    this.angryUntil = -100;
  }

  public triggerCrossDemo(): void {
    this.wake();
    this.angryUntil = this.elapsed + 3.2;
    this.curiousUntil = -100;
  }

  public triggerHappyDemo(seconds = 2.6): void {
    this.wake();
    this.happyUntil = this.elapsed + seconds;
    this.petUntil = Math.max(this.petUntil, this.elapsed + seconds * 0.65);
    this.angryUntil = -100;
  }

  public triggerSleepDemo(): void {
    this.sleeping = true;
    this.lastInput = this.elapsed - 60;
  }

  public triggerWakeDemo(): void {
    this.wake();
    this.happyUntil = this.elapsed + 0.8;
  }

  public setKeyboardConfig(layout: KeyboardLayoutId, orientation: KeyboardOrientation): void {
    if (layout === this.keyboardLayout && orientation === this.keyboardOrientation) return;
    this.keyboardLayout = layout;
    this.keyboardOrientation = orientation;
    this.desk.rebuildBoard(layout, orientation);
    this.desk.releaseAllKeys();
    for (const side of ['L', 'R'] as const) {
      this.feet[side].keyId = null;
      this.feet[side].down = false;
    }
    this.peck.keyId = null;
    this.peck.down = false;
    this.cameraKey = '';
  }

  public setTailKeyConfig(mode: TailKeyMode, keyIds: readonly string[]): void {
    this.peckMode = mode;
    this.peckKeyIds = new Set(keyIds);
    if (mode === 'off' && this.peck.keyId) {
      this.desk.setKeyDown(this.peck.keyId, false);
      this.peck.keyId = null;
      this.peck.down = false;
    }
  }

  public setRenderStyle(style: LovebirdStyle | string): void {
    this.style = normalizeLovebirdStyle(style);
    this.rig.setStyle(this.style);
    this.desk.setStyle(this.style === '2d' ? '2d' : '3d');
    this.renderer.toneMapping = this.style === 'realistic3d' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.cameraKey = '';
  }

  public setPrivacyMode(active: boolean): void {
    this.privacyMode = Boolean(active);
    if (active) {
      this.leftMouseDown = false;
      this.rightMouseDown = false;
      this.desk.releaseAllKeys();
      for (const side of ['L', 'R'] as const) {
        this.feet[side].keyId = null;
        this.feet[side].down = false;
      }
      this.peck.keyId = null;
      this.peck.down = false;
      while (this.popups.length) this.removePopup(this.popups.length - 1);
    }
  }

  public onPrivacyTyping(): void {
    this.wake();
  }

  public setFpsCap(cap: number): void {
    this.fpsCap = cap === 30 ? 30 : cap === 60 ? 60 : 0;
  }

  public setGameActive(_active: boolean): void {}
  public setRenderScale(scale: number): void {
    this.renderScale = clamp(scale, 0.25, 2);
    this.cameraKey = '';
  }
  public setPeekEdge(edge: PeekEdge): void { this.peekEdge = edge; }
  public setPeekPreview(edge: PeekEdge): void { this.peekPreview = edge; }
  public getPeekEdge(): PeekEdge { return this.peekPreview !== 'none' ? this.peekPreview : this.peekEdge; }
  public setDragging(active: boolean, velocity = 0): void {
    this.dragging = active;
    this.dragVelocity = velocity;
    if (active) this.wake();
  }
  public updateDragVelocity(velocity: number): void { this.dragVelocity = velocity; }

  public getSleepStatus(): { asleep: boolean; sleepAmt: number; idleSec: number; sleepAfterSec: number } {
    return { asleep: this.sleeping, sleepAmt: this.sleepyAmount, idleSec: this.elapsed - this.lastInput, sleepAfterSec: 55 };
  }

  private spawnKeyPopup(label: string, at: THREE.Vector3): void {
    const material = new THREE.SpriteMaterial({ map: makePopupTexture(label), transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(at);
    sprite.position.y += 0.24;
    sprite.scale.set(0.42, 0.175, 1);
    sprite.renderOrder = 50;
    this.scene.add(sprite);
    this.popups.push({ sprite, born: this.elapsed });
    if (this.popups.length > 12) this.removePopup(0);
  }

  private updatePopups(t: number): void {
    for (let i = this.popups.length - 1; i >= 0; i -= 1) {
      const popup = this.popups[i];
      const age = t - popup.born;
      popup.sprite.position.y += 0.20 * 0.016;
      (popup.sprite.material as THREE.SpriteMaterial).opacity = clamp(1 - Math.max(0, age - 0.32) / 0.30, 0, 1);
      if (age > 0.65) this.removePopup(i);
    }
  }

  private removePopup(index: number): void {
    const [popup] = this.popups.splice(index, 1);
    if (!popup) return;
    this.scene.remove(popup.sprite);
    const material = popup.sprite.material as THREE.SpriteMaterial;
    material.map?.dispose();
    material.dispose();
  }

  public isContextLost(): boolean {
    if (this.disposed) return true;
    try { return this.renderer.getContext().isContextLost(); } catch { return true; }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    while (this.popups.length) this.removePopup(0);
    this.desk.dispose();
    this.rig.dispose();
    this.renderer.dispose();
    try { this.renderer.forceContextLoss(); } catch { /* already gone */ }
  }
}
