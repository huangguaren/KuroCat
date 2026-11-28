import * as THREE from 'three';
import type { BirdSide, LovebirdStyle } from './actionRouter';

export interface LovebirdPose {
  time: number;
  feet: Record<BirdSide, THREE.Vector3>;
  footDown: Record<BirdSide, boolean>;
  rightWingTarget: THREE.Vector3 | null;
  headTarget: THREE.Vector3 | null;
  peck: number;
  pet: number;
  happy: number;
  angry: number;
  sleepy: number;
  curious: number;
  dragging: number;
  bodyShiftX: number;
  privacy: boolean;
}

type MaterialRole =
  | 'blue'
  | 'deepBlue'
  | 'lightBlue'
  | 'white'
  | 'beak'
  | 'beakTip'
  | 'feet'
  | 'eye'
  | 'eyeShine'
  | 'mouth';

const ROLE_COLORS: Record<MaterialRole, string> = {
  blue: '#42a9d4',
  deepBlue: '#237da9',
  lightBlue: '#79c9e6',
  white: '#eef1ee',
  beak: '#d7b4b2',
  beakTip: '#79736f',
  feet: '#b8a5a1',
  eye: '#101923',
  eyeShine: '#ffffff',
  mouth: '#594d4d',
};

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);

function mesh(
  geometry: THREE.BufferGeometry,
  role: MaterialRole,
  material: THREE.Material,
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.userData.role = role;
  return m;
}

function ellipsoid(
  role: MaterialRole,
  material: THREE.Material,
  scale: [number, number, number],
  position: [number, number, number],
): THREE.Mesh {
  const m = mesh(new THREE.SphereGeometry(1, 28, 20), role, material);
  m.scale.set(...scale);
  m.position.set(...position);
  return m;
}

function setBetween(object: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  const delta = b.clone().sub(a);
  const length = Math.max(0.001, delta.length());
  object.position.copy(a).add(b).multiplyScalar(0.5);
  object.quaternion.setFromUnitVectors(Y_AXIS, delta.normalize());
  object.scale.y = length;
}

/** Shared procedural rig. Appearance styles never own input or action state. */
export class LovebirdRig {
  public readonly root = new THREE.Group();
  public readonly bodyPivot = new THREE.Group();
  public readonly headPivot = new THREE.Group();
  public readonly feet: Record<BirdSide, THREE.Group>;
  public readonly wings: Record<BirdSide, THREE.Group>;

  private style: LovebirdStyle = '3d';
  private readonly materials: Record<MaterialRole, THREE.Material>;
  private readonly basicMaterials: Record<MaterialRole, THREE.Material>;
  private readonly realisticMaterials: Record<MaterialRole, THREE.Material>;
  private readonly outlines: THREE.Mesh[] = [];
  private readonly realisticDetails: THREE.Object3D[] = [];
  private readonly legs: Record<BirdSide, THREE.Mesh>;
  private readonly eyes: THREE.Mesh[] = [];
  private readonly upperBeak: THREE.Group;
  private readonly lowerBeak: THREE.Group;
  private readonly headRest = new THREE.Vector3(0, 1.58, 0.10);
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();

  constructor() {
    const makeSet = (kind: 'basic' | 'plush' | 'realistic') => {
      const result = {} as Record<MaterialRole, THREE.Material>;
      for (const role of Object.keys(ROLE_COLORS) as MaterialRole[]) {
        const color = ROLE_COLORS[role];
        result[role] =
          kind === 'basic'
            ? new THREE.MeshBasicMaterial({ color })
            : new THREE.MeshStandardMaterial({
                color,
                roughness: role === 'eye' ? 0.18 : kind === 'realistic' ? 0.58 : 0.88,
                metalness: role === 'eye' ? 0.08 : 0,
              });
      }
      return result;
    };
    this.basicMaterials = makeSet('basic');
    this.materials = makeSet('plush');
    this.realisticMaterials = makeSet('realistic');

    this.root.add(this.bodyPivot);

    const body = ellipsoid('blue', this.materials.blue, [0.48, 0.64, 0.39], [0, 0.96, 0]);
    this.bodyPivot.add(body);
    this.addOutline(body, 1.045);

    const chest = ellipsoid('white', this.materials.white, [0.34, 0.43, 0.075], [0, 1.16, 0.355]);
    this.bodyPivot.add(chest);

    // A short lovebird tail, made of layered blue feathers rather than a cat tail.
    for (const [x, angle, role] of [
      [-0.12, -0.16, 'deepBlue'],
      [0, 0, 'blue'],
      [0.12, 0.16, 'lightBlue'],
    ] as const) {
      const feather = ellipsoid(role, this.materials[role], [0.095, 0.38, 0.055], [x, 0.45, -0.29]);
      feather.rotation.z = angle;
      feather.rotation.x = -0.24;
      this.bodyPivot.add(feather);
    }

    this.headPivot.position.copy(this.headRest);
    this.bodyPivot.add(this.headPivot);
    const head = ellipsoid('white', this.materials.white, [0.43, 0.43, 0.38], [0, 0, 0]);
    this.headPivot.add(head);
    this.addOutline(head, 1.045);

    // Blue cheek transition visible in the supplied side reference.
    for (const side of [-1, 1] as const) {
      const cheek = ellipsoid('lightBlue', this.materials.lightBlue, [0.12, 0.22, 0.045], [
        side * 0.32,
        -0.19,
        0.22,
      ]);
      cheek.rotation.z = side * -0.24;
      this.headPivot.add(cheek);

      const eye = ellipsoid('eye', this.materials.eye, [0.055, 0.068, 0.028], [
        side * 0.175,
        0.075,
        0.355,
      ]);
      this.eyes.push(eye);
      this.headPivot.add(eye);
      const shine = ellipsoid('eyeShine', this.materials.eyeShine, [0.013, 0.017, 0.009], [
        side * 0.162,
        0.098,
        0.381,
      ]);
      this.headPivot.add(shine);
    }

    this.upperBeak = new THREE.Group();
    this.upperBeak.position.set(0, -0.055, 0.35);
    const upper = ellipsoid('beak', this.materials.beak, [0.145, 0.16, 0.19], [0, 0, 0.075]);
    upper.rotation.x = -0.18;
    const hook = mesh(new THREE.ConeGeometry(0.075, 0.16, 20), 'beakTip', this.materials.beakTip);
    hook.position.set(0, -0.105, 0.18);
    hook.rotation.x = Math.PI;
    this.upperBeak.add(upper, hook);
    this.headPivot.add(this.upperBeak);

    this.lowerBeak = new THREE.Group();
    this.lowerBeak.position.set(0, -0.155, 0.365);
    const lower = ellipsoid('beak', this.materials.beak, [0.095, 0.075, 0.12], [0, 0, 0.055]);
    this.lowerBeak.add(lower);
    this.headPivot.add(this.lowerBeak);

    this.wings = {
      L: this.makeWing('L'),
      R: this.makeWing('R'),
    };
    this.root.add(this.wings.L, this.wings.R);

    const makeFoot = (side: BirdSide) => {
      const group = new THREE.Group();
      const palm = ellipsoid('feet', this.materials.feet, [0.085, 0.038, 0.09], [0, 0, 0]);
      group.add(palm);
      // Parrots are zygodactyl: two toes forwards and two backwards.
      for (const [x, z, length] of [
        [-0.048, 0.105, 0.15],
        [0.048, 0.105, 0.15],
        [-0.043, -0.085, 0.12],
        [0.043, -0.085, 0.12],
      ] as const) {
        const toe = mesh(new THREE.CylinderGeometry(0.014, 0.020, 1, 8), 'feet', this.materials.feet);
        setBetween(toe, new THREE.Vector3(x * 0.35, 0, 0), new THREE.Vector3(x, -0.005, z));
        toe.scale.x = toe.scale.z = 1;
        group.add(toe);
        const claw = mesh(new THREE.ConeGeometry(0.015, 0.055, 8), 'beakTip', this.materials.beakTip);
        claw.position.set(x, -0.008, z + Math.sign(z) * length * 0.18);
        claw.rotation.x = z > 0 ? Math.PI / 2 : -Math.PI / 2;
        group.add(claw);
      }
      this.root.add(group);
      return group;
    };
    this.feet = { L: makeFoot('L'), R: makeFoot('R') };

    const makeLeg = () => {
      const leg = mesh(new THREE.CylinderGeometry(0.028, 0.034, 1, 10), 'feet', this.materials.feet);
      this.root.add(leg);
      return leg;
    };
    this.legs = { L: makeLeg(), R: makeLeg() };
    this.setStyle('3d');
  }

  private addOutline(source: THREE.Mesh, scale: number): void {
    const outline = new THREE.Mesh(
      source.geometry,
      new THREE.MeshBasicMaterial({ color: '#23546a', side: THREE.BackSide }),
    );
    outline.position.copy(source.position);
    outline.rotation.copy(source.rotation);
    outline.scale.copy(source.scale).multiplyScalar(scale);
    outline.visible = false;
    source.parent?.add(outline);
    this.outlines.push(outline);
  }

  private makeWing(side: BirdSide): THREE.Group {
    const group = new THREE.Group();
    const base = ellipsoid('blue', this.materials.blue, [0.17, 0.5, 0.085], [0, 0, 0]);
    group.add(base);
    // The layered flight feathers are only shown in the semi-realistic style.
    for (let i = 0; i < 4; i += 1) {
      const feather = ellipsoid(
        i % 2 ? 'deepBlue' : 'lightBlue',
        this.materials[i % 2 ? 'deepBlue' : 'lightBlue'],
        [0.042, 0.32 - i * 0.025, 0.026],
        [(i - 1.5) * 0.055, -0.10 - i * 0.025, 0.073],
      );
      feather.rotation.z = (i - 1.5) * 0.07 * (side === 'L' ? 1 : -1);
      group.add(feather);
      this.realisticDetails.push(feather);
    }
    return group;
  }

  public setStyle(style: LovebirdStyle): void {
    this.style = style;
    const set = style === '2d' ? this.basicMaterials : style === 'realistic3d' ? this.realisticMaterials : this.materials;
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const role = m.userData.role as MaterialRole | undefined;
      if (role) m.material = set[role];
    });
    for (const outline of this.outlines) outline.visible = style === '2d';
    for (const detail of this.realisticDetails) detail.visible = style === 'realistic3d';
  }

  public update(pose: LovebirdPose): void {
    const t = pose.time;
    const idleBob = Math.sin(t * 2.0) * 0.012 * (1 - pose.sleepy * 0.6);
    const breathing = Math.sin(t * 2.7) * 0.012;
    this.bodyPivot.position.set(
      pose.bodyShiftX + Math.sin(t * 1.2) * 0.008,
      idleBob + pose.dragging * 0.22 - pose.peck * 0.12,
      pose.peck * 0.18,
    );
    this.bodyPivot.rotation.set(
      pose.peck * 0.30 + pose.sleepy * 0.08,
      pose.curious * Math.sin(t * 1.9) * 0.18,
      pose.angry * Math.sin(t * 18) * 0.018 + pose.dragging * Math.sin(t * 4) * 0.08,
    );
    this.bodyPivot.scale.set(1 + breathing, 1 - breathing * 0.5, 1 + breathing);

    this.root.updateMatrixWorld(true);
    if (pose.headTarget) {
      this.tmpA.copy(pose.headTarget);
      this.bodyPivot.worldToLocal(this.tmpA);
      this.headPivot.position.copy(this.headRest).lerp(this.tmpA, Math.min(1, pose.peck));
    } else {
      this.headPivot.position.copy(this.headRest);
      this.headPivot.position.y += pose.pet * -0.055 + pose.sleepy * -0.10;
    }
    this.headPivot.rotation.set(
      pose.peck * 0.58 + pose.sleepy * 0.20 - pose.happy * 0.08,
      pose.curious * Math.sin(t * 2.2) * 0.32,
      pose.curious * 0.15 + pose.pet * Math.sin(t * 5) * 0.035,
    );
    this.upperBeak.rotation.x = pose.peck * -0.14;
    this.lowerBeak.rotation.x = pose.peck * 0.22 + pose.happy * 0.06;

    const eyeY = pose.privacy ? 0.025 : Math.max(0.10, 1 - pose.sleepy * 0.92 - pose.happy * 0.42);
    for (const eye of this.eyes) {
      eye.scale.y = 0.068 * eyeY;
      eye.scale.x = 0.055 * (1 + pose.angry * 0.12);
    }

    for (const side of ['L', 'R'] as const) {
      const sign = side === 'L' ? 1 : -1;
      const foot = this.feet[side];
      foot.position.copy(pose.feet[side]);
      foot.rotation.x = pose.footDown[side] ? 0.12 : -0.08;
      foot.scale.y = pose.footDown[side] ? 0.72 : 1;

      this.tmpA.set(sign * 0.19, 0.58, 0.08).applyMatrix4(this.bodyPivot.matrixWorld);
      this.root.worldToLocal(this.tmpA);
      this.tmpB.copy(foot.position);
      setBetween(this.legs[side], this.tmpA, this.tmpB);
    }

    // Anatomical right wing (-X when facing the viewer) exclusively owns the mouse.
    for (const side of ['L', 'R'] as const) {
      const sign = side === 'L' ? 1 : -1;
      const shoulder = this.tmpA.set(sign * 0.38, 1.25, 0.02).applyMatrix4(this.bodyPivot.matrixWorld);
      this.root.worldToLocal(shoulder);
      let target: THREE.Vector3;
      if (side === 'R' && pose.rightWingTarget) {
        target = this.tmpB.copy(pose.rightWingTarget);
        target.y += 0.035;
      } else {
        const flap = pose.happy * Math.sin(t * 12 + (side === 'L' ? 0 : Math.PI)) * 0.22;
        target = this.tmpB.set(
          sign * (0.48 + Math.abs(flap) * 0.45 + pose.angry * 0.12),
          0.60 + Math.abs(flap) + pose.angry * 0.16,
          0.02 + pose.pet * 0.03,
        );
      }
      const wing = this.wings[side];
      const direction = this.tmpC.copy(target).sub(shoulder);
      const length = Math.max(0.20, direction.length());
      wing.position.copy(shoulder).add(target).multiplyScalar(0.5);
      wing.quaternion.setFromUnitVectors(DOWN_AXIS, direction.normalize());
      wing.scale.set(1, length, 1);
    }
  }

  public dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) geometries.add(m.geometry);
      if (Array.isArray(m.material)) for (const mat of m.material) materials.add(mat);
      else if (m.material) materials.add(m.material);
    });
    for (const set of [this.materials, this.basicMaterials, this.realisticMaterials]) {
      for (const mat of Object.values(set)) materials.add(mat);
    }
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }
}
