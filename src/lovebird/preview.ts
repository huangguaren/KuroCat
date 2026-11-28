import { LovebirdEngine } from './LovebirdEngine';
import type { LovebirdStyle } from './actionRouter';

const canvas = document.getElementById('pet') as HTMLCanvasElement;
const bird = new LovebirdEngine(canvas);
bird.start();

window.setTimeout(() => {
  const bounds = bird.getKeyboardClientBounds();
  const hit = bird.hitTestKeyAtClientPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  const diagnostics = document.getElementById('diagnostics');
  if (diagnostics) {
    diagnostics.textContent = hit
      ? `三维键盘命中测试通过：中心键 ${hit.id}`
      : '三维键盘命中测试失败：中心未识别到按键';
  }
}, 650);
bird.setRenderStyle('3d');

let typingTimer: number | null = null;
let mouseTimer: number | null = null;
let step = 0;
const keys = [0x41, 0x53, 0x44, 0x46, 0x4a, 0x4b, 0x4c];

function stopDemo(): void {
  if (typingTimer !== null) window.clearInterval(typingTimer);
  if (mouseTimer !== null) window.clearInterval(mouseTimer);
  typingTimer = null;
  mouseTimer = null;
  bird.onMouseUp('left');
  bird.onMouseUp('right');
}

document.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('[data-style]').forEach((b) => b.classList.remove('active'));
    button.classList.add('active');
    bird.setRenderStyle(button.dataset.style as LovebirdStyle);
  });
});

document.getElementById('typing')?.addEventListener('click', () => {
  stopDemo();
  typingTimer = window.setInterval(() => {
    const vk = keys[step++ % keys.length];
    bird.onKeyDown(vk);
    window.setTimeout(() => bird.onKeyUp(vk), 100);
  }, 180);
});

document.getElementById('mouse')?.addEventListener('click', () => {
  stopDemo();
  mouseTimer = window.setInterval(() => {
    const a = step++ / 16;
    bird.onGlobalMouseMove(0.5 + Math.cos(a) * 0.42, 0.5 + Math.sin(a) * 0.36);
    bird.onMouseDown('left');
  }, 50);
});

document.getElementById('peck')?.addEventListener('click', () => bird.triggerBeakPeckDemo());
document.getElementById('stop')?.addEventListener('click', () => {
  stopDemo();
  bird.onMouseUp('left');
  bird.triggerWakeDemo();
});

Object.assign(window, { bird });
