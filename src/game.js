const canvas = document.querySelector('#view');
const ctx = canvas.getContext('2d', { alpha: false });
const $ = (selector) => document.querySelector(selector);
const ui = {
  intro: $('#intro'), end: $('#end-screen'), start: $('#start-button'), restart: $('#restart-button'),
  toast: $('#toast'), prompt: $('#interact-prompt'), health: $('#health-value'), healthMeter: $('#health-meter'),
  armor: $('#armor-value'), armorMeter: $('#armor-meter'), ammo: $('#ammo-value'), ammoCaption: $('#ammo-caption'),
  roundIcon: $('#round-icon'), timer: $('#timer'), extraction: $('#extract-value'), hint: $('#controls-hint'),
  endTitle: $('#end-title'), endKicker: $('#end-kicker'), endCopy: $('#end-copy'), endStats: $('#end-stats')
};
const MAP = [
  '################', '#..............#', '#..##.....#....#', '#..##..........#',
  '#......#.......#', '#......#..##...#', '#..............#', '###..####......#',
  '#..............#', '#....##...##...#', '#..............#', '#..#........#..#',
  '#..#.....#.....#', '#......#.......#', '#..............#', '################'
];
const exitPoint = { x: 14.25, y: 14.25 };
let width = 1, height = 1, pixelScale = 1, columns = 1, depthBuffer = new Float32Array(1);
let lastFrame = performance.now(), elapsed = 0, toastTimeout = 0, running = false, ended = false, shotFlash = 0;
let lastTouchX = null;
let state;
const held = { forward: false, back: false, left: false, right: false };
const keys = new Set();

function makeState() {
  return {
    player: { x: 1.55, y: 1.55, angle: 0, health: 100, armor: 60, ammo: true },
    bullet: null,
    enemies: [
      { x: 8.5, y: 1.55, alive: true, attack: 1.3, phase: 0.2 },
      { x: 13.4, y: 4.5, alive: true, attack: 2.1, phase: 1.7 },
      { x: 5.5, y: 11.5, alive: true, attack: 2.8, phase: 3.2 },
      { x: 12.5, y: 13.35, alive: true, attack: 1.6, phase: 4.1 }
    ],
    startedAt: performance.now(),
    noticeAt: 0,
    hasFired: false,
    recovered: false,
    kills: 0
  };
}
state = makeState();

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const fit = Math.min(1, 1440 / window.innerWidth, 1000 / window.innerHeight);
  pixelScale = dpr * fit;
  width = Math.max(320, Math.round(window.innerWidth * pixelScale));
  height = Math.max(240, Math.round(window.innerHeight * pixelScale));
  canvas.width = width;
  canvas.height = height;
  columns = Math.ceil(width / 2);
  depthBuffer = new Float32Array(columns);
}
window.addEventListener('resize', resize);
resize();

function isWall(x, y) {
  const mx = Math.floor(x), my = Math.floor(y);
  return my < 0 || my >= MAP.length || mx < 0 || mx >= MAP[0].length || MAP[my][mx] === '#';
}
function wrapAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}
function showToast(message, duration = 1700) {
  ui.toast.textContent = message;
  ui.toast.classList.add('visible');
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => ui.toast.classList.remove('visible'), duration);
}
function startGame() {
  if (running && !ended) return;
  state = makeState();
  elapsed = 0;
  ended = false;
  running = true;
  shotFlash = 0;
  ui.intro.hidden = true;
  ui.end.hidden = true;
  ui.extraction.innerHTML = 'LOCKED <i>◈</i>';
  ui.hint.hidden = false;
  updateHud();
  showToast('ONE ROUND. FIND YOUR WAY OUT.', 2400);
}
function endGame(won) {
  if (ended) return;
  ended = true;
  running = false;
  ui.end.hidden = false;
  ui.endKicker.textContent = won ? 'EXTRACTION CONFIRMED' : 'SIGNAL LOST';
  ui.endTitle.innerHTML = won ? 'ROUND<br><em>RECOVERED.</em>' : 'NO WAY<br><em>OUT.</em>';
  ui.endCopy.textContent = won ? 'The round came back. You made it out.' : 'The sector keeps what it takes. Try again.';
  ui.endStats.textContent = `TIME ${formatTime(elapsed)} · ${state.kills} HOSTILES DOWN`;
  ui.hint.hidden = true;
  if (document.pointerLockElement) document.exitPointerLock();
}
function formatTime(seconds) {
  const t = Math.floor(seconds);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
function updateHud() {
  const p = state.player;
  ui.health.textContent = `${String(Math.max(0, Math.ceil(p.health))).padStart(3, '0')}%`;
  ui.healthMeter.style.width = `${Math.max(0, p.health)}%`;
  ui.armor.textContent = `${String(Math.max(0, Math.ceil(p.armor))).padStart(3, '0')}%`;
  ui.armorMeter.style.width = `${Math.max(0, p.armor)}%`;
  ui.ammo.textContent = p.ammo ? '01' : '00';
  ui.ammoCaption.textContent = p.ammo ? 'CHAMBERED' : 'IN THE FIELD';
  ui.roundIcon.classList.toggle('spent', !p.ammo);
  ui.extraction.innerHTML = state.recovered ? 'GO TO EXIT <i>◈</i>' : state.bullet ? 'RETRIEVE <i>◈</i>' : 'LOCKED <i>◈</i>';
  ui.timer.textContent = formatTime(elapsed);
}
ui.start.addEventListener('click', startGame);
ui.restart.addEventListener('click', startGame);

function castRay(originX, originY, rayX, rayY) {
  let mapX = Math.floor(originX), mapY = Math.floor(originY);
  const deltaX = rayX === 0 ? 1e30 : Math.abs(1 / rayX);
  const deltaY = rayY === 0 ? 1e30 : Math.abs(1 / rayY);
  const stepX = rayX < 0 ? -1 : 1;
  const stepY = rayY < 0 ? -1 : 1;
  let sideX = (rayX < 0 ? originX - mapX : mapX + 1 - originX) * deltaX;
  let sideY = (rayY < 0 ? originY - mapY : mapY + 1 - originY) * deltaY;
  let side = 0, loops = 0;
  while (loops++ < 48) {
    if (sideX < sideY) { sideX += deltaX; mapX += stepX; side = 0; }
    else { sideY += deltaY; mapY += stepY; side = 1; }
    if (mapY < 0 || mapY >= MAP.length || mapX < 0 || mapX >= MAP[0].length || MAP[mapY][mapX] === '#') break;
  }
  const distance = Math.max(.001, side === 0 ? sideX - deltaX : sideY - deltaY);
  const hitX = originX + rayX * distance;
  const hitY = originY + rayY * distance;
  const wallX = side === 0 ? hitY - Math.floor(hitY) : hitX - Math.floor(hitX);
  return { distance, side, mapX, mapY, hitX, hitY, wallX, rayX, rayY };
}

function drawWorld() {
  const sky = ctx.createLinearGradient(0, 0, 0, height * .52);
  sky.addColorStop(0, '#11191b'); sky.addColorStop(.55, '#293033'); sky.addColorStop(1, '#514b40');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height * .53);
  const floor = ctx.createLinearGradient(0, height * .49, 0, height);
  floor.addColorStop(0, '#514a3e'); floor.addColorStop(.32, '#292a26'); floor.addColorStop(1, '#101416');
  ctx.fillStyle = floor; ctx.fillRect(0, height * .49, width, height * .51);
  const p = state.player;
  const dirX = Math.cos(p.angle), dirY = Math.sin(p.angle);
  const planeX = -dirY * .66, planeY = dirX * .66;
  const columnWidth = width / columns;
  for (let i = 0; i < columns; i++) {
    const cameraX = 2 * i / columns - 1;
    const rayX = dirX + planeX * cameraX, rayY = dirY + planeY * cameraX;
    const hit = castRay(p.x, p.y, rayX, rayY);
    const dist = Math.max(.12, hit.distance * Math.cos(Math.atan(cameraX * .66)));
    depthBuffer[i] = dist;
    const wallHeight = Math.min(height * 2, height / dist);
    const top = (height - wallHeight) / 2;
    const base = hit.side ? [91, 78, 62] : [119, 104, 82];
    const shade = Math.max(.22, 1 - dist * .055);
    const seam = hit.wallX < .025 || hit.wallX > .975 ? .68 : 1;
    const r = Math.floor(base[0] * shade * seam), g = Math.floor(base[1] * shade * seam), b = Math.floor(base[2] * shade * seam);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(i * columnWidth, top, columnWidth + 1, wallHeight);
    const tex = hit.wallX;
    const mortar = (Math.floor(tex * 6) % 2 === 0) !== (Math.floor((top + wallHeight * .12) / Math.max(10, wallHeight * .12)) % 2 === 0);
    if (mortar && wallHeight > 10) {
      ctx.fillStyle = `rgba(24,22,19,${Math.min(.48, .18 + dist * .015)})`;
      ctx.fillRect(i * columnWidth, top + wallHeight * .31, columnWidth + 1, Math.max(1, wallHeight * .012));
      ctx.fillRect(i * columnWidth, top + wallHeight * .66, columnWidth + 1, Math.max(1, wallHeight * .012));
    }
    const stripe = (Math.floor(tex * 12) % 6 === 0) || (hit.mapX % 4 === 0 && hit.mapY % 3 === 0);
    if (stripe && wallHeight > 24) {
      ctx.fillStyle = `rgba(213,174,111,${Math.max(0, .12 - dist * .004)})`;
      ctx.fillRect(i * columnWidth, top, columnWidth + 1, wallHeight);
    }
    if (dist < 3.2) {
      const lampX = (hit.mapX + .5 - p.x) * dirY - (hit.mapY + .5 - p.y) * dirX;
      if (Math.abs(lampX) < .55 && hit.mapY % 4 === 0) {
        ctx.fillStyle = `rgba(239,91,53,${Math.max(0, .18 - dist * .035)})`;
        ctx.fillRect(i * columnWidth, top + wallHeight * .2, columnWidth + 1, Math.max(1, wallHeight * .18));
      }
    }
  }
  drawFloorDetails(dirX, dirY, planeX, planeY);
  drawSprites(dirX, dirY, planeX, planeY);
  drawWeapon();
  if (shotFlash > 0) {
    const opacity = Math.min(1, shotFlash * 3);
    const glow = ctx.createRadialGradient(width / 2, height * .69, 1, width / 2, height * .69, height * .31);
    glow.addColorStop(0, `rgba(255,199,112,${opacity * .56})`); glow.addColorStop(1, 'rgba(255,95,42,0)');
    ctx.fillStyle = glow; ctx.fillRect(width * .25, height * .35, width * .5, height * .55);
  }
}

function drawFloorDetails(dirX, dirY, planeX, planeY) {
  const horizon = height * .51;
  for (let y = Math.floor(horizon + 3); y < height; y += Math.max(3, Math.floor((y - horizon) / 10))) {
    const rowDistance = .5 * height / (y - horizon);
    const leftX = state.player.x + rowDistance * (dirX - planeX);
    const leftY = state.player.y + rowDistance * (dirY - planeY);
    const rightX = state.player.x + rowDistance * (dirX + planeX);
    const rightY = state.player.y + rowDistance * (dirY + planeY);
    const alpha = Math.min(.12, .012 + rowDistance * .004);
    ctx.strokeStyle = `rgba(207,184,137,${alpha})`;
    ctx.lineWidth = Math.max(.5, 1 / rowDistance);
    ctx.beginPath();
    ctx.moveTo(0, y); ctx.lineTo(width, y);
    const count = 12;
    for (let i = -count; i <= count; i++) {
      const t = (i + count) / (count * 2);
      const wx = leftX + (rightX - leftX) * t;
      const wy = leftY + (rightY - leftY) * t;
      const forward = (wx - state.player.x) * dirX + (wy - state.player.y) * dirY;
      if (forward < .1) continue;
      const sx = width / 2 + ((wx - state.player.x) * -dirY + (wy - state.player.y) * dirX) / (forward * .66) * width / 2;
      ctx.moveTo(sx, y); ctx.lineTo(sx, Math.min(height, y + Math.max(1, 7 / rowDistance)));
    }
    ctx.stroke();
  }
}

function projectSprite(x, y, dirX, dirY, planeX, planeY) {
  const relX = x - state.player.x, relY = y - state.player.y;
  const det = 1 / (planeX * dirY - dirX * planeY);
  const cameraX = det * (dirY * relX - dirX * relY);
  const depth = det * (-planeY * relX + planeX * relY);
  if (depth <= .12) return null;
  return { x: (width / 2) * (1 + cameraX / depth), y: depth, scale: height / depth };
}

function drawSprites(dirX, dirY, planeX, planeY) {
  const sprites = [];
  for (const enemy of state.enemies) if (enemy.alive) sprites.push({ kind: 'enemy', obj: enemy, dist: Math.hypot(enemy.x - state.player.x, enemy.y - state.player.y) });
  if (state.bullet) sprites.push({ kind: 'bullet', obj: state.bullet, dist: Math.hypot(state.bullet.x - state.player.x, state.bullet.y - state.player.y) });
  sprites.push({ kind: 'exit', obj: exitPoint, dist: Math.hypot(exitPoint.x - state.player.x, exitPoint.y - state.player.y) });
  sprites.sort((a, b) => b.dist - a.dist);
  for (const sprite of sprites) {
    const point = projectSprite(sprite.obj.x, sprite.obj.y, dirX, dirY, planeX, planeY);
    if (!point) continue;
    const centerX = point.x, floorY = height / 2 + point.scale * .48;
    const col = Math.floor(centerX / (width / columns));
    if (col < 0 || col >= columns || point.y > depthBuffer[col] + .18) continue;
    if (sprite.kind === 'enemy') drawEnemy(centerX, floorY, point.scale, sprite.obj);
    else if (sprite.kind === 'bullet') drawBullet(centerX, floorY, point.scale);
    else drawExit(centerX, floorY, point.scale, state.player.ammo === false);
  }
}

function drawEnemy(x, floorY, scale, enemy) {
  const w = Math.max(7, Math.min(width * .3, scale * .46));
  const h = Math.max(12, Math.min(height * .75, scale * .86));
  const bob = Math.sin(elapsed * 4 + enemy.phase) * Math.min(3, scale * .018);
  const top = floorY - h + bob;
  ctx.save();
  ctx.translate(x, top);
  ctx.fillStyle = 'rgba(0,0,0,.36)';
  ctx.beginPath(); ctx.ellipse(0, h * .98, w * .65, Math.max(2, h * .09), 0, 0, Math.PI * 2); ctx.fill();
  // Ragged shoulders and plated torso.
  ctx.fillStyle = '#25292a';
  ctx.beginPath(); ctx.moveTo(-w * .28, h * .22); ctx.lineTo(-w * .63, h * .3); ctx.lineTo(-w * .72, h * .57); ctx.lineTo(-w * .48, h * .59); ctx.lineTo(-w * .43, h * .86); ctx.lineTo(w * .43, h * .86); ctx.lineTo(w * .48, h * .59); ctx.lineTo(w * .72, h * .57); ctx.lineTo(w * .61, h * .3); ctx.lineTo(w * .27, h * .2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#4e4a3e'; ctx.fillRect(-w * .34, h * .29, w * .68, h * .49);
  ctx.fillStyle = '#77705b'; ctx.fillRect(-w * .3, h * .33, w * .13, h * .35);
  ctx.fillStyle = '#302f2a'; ctx.fillRect(w * .14, h * .34, w * .13, h * .4);
  ctx.fillStyle = '#1a1c1b'; ctx.fillRect(-w * .33, h * .8, w * .25, h * .17); ctx.fillRect(w * .08, h * .8, w * .25, h * .17);
  ctx.fillStyle = '#a69a7b'; ctx.fillRect(-w * .12, h * .27, w * .24, h * .09);
  // Head, respirator, and eyes.
  ctx.fillStyle = '#77705c'; ctx.fillRect(-w * .25, h * .04, w * .5, h * .25);
  ctx.fillStyle = '#282a27'; ctx.fillRect(-w * .29, h * .19, w * .58, h * .13);
  ctx.fillStyle = '#f16b45'; ctx.fillRect(-w * .19, h * .13, w * .105, h * .035); ctx.fillRect(w * .085, h * .13, w * .105, h * .035);
  ctx.fillStyle = '#d5b782'; ctx.fillRect(-w * .075, h * .21, w * .15, h * .045);
  // Weapon arm.
  ctx.fillStyle = '#3a3931'; ctx.fillRect(w * .37, h * .36, w * .18, h * .27);
  ctx.fillStyle = '#171a19'; ctx.fillRect(w * .48, h * .52, w * .1, h * .2);
  ctx.restore();
}

function drawBullet(x, floorY, scale) {
  const size = Math.max(5, Math.min(19, scale * .16));
  ctx.save(); ctx.translate(x, floorY - size * .35); ctx.rotate(-.42);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.ellipse(0, size * .8, size * .65, size * .24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#a65a27'; ctx.fillRect(-size * .23, -size * .45, size * .46, size * 1.08);
  ctx.fillStyle = '#edbd70'; ctx.beginPath(); ctx.moveTo(-size * .23, -size * .42); ctx.quadraticCurveTo(0, -size * 1.05, size * .23, -size * .42); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f8d598'; ctx.fillRect(-size * .2, size * .48, size * .4, size * .15); ctx.restore();
}

function drawExit(x, floorY, scale, unlocked) {
  const w = Math.max(12, Math.min(width * .22, scale * .58));
  const h = Math.max(20, Math.min(height * .8, scale * 1.25));
  const top = floorY - h;
  ctx.fillStyle = 'rgba(0,0,0,.38)'; ctx.fillRect(x - w * .6, top, w * 1.2, h);
  ctx.fillStyle = unlocked ? '#778674' : '#45443a';
  ctx.fillRect(x - w * .48, top + h * .08, w * .96, h * .92);
  ctx.fillStyle = '#171b19'; ctx.fillRect(x - w * .36, top + h * .18, w * .72, h * .82);
  ctx.fillStyle = unlocked ? '#b5cf9a' : '#d18a4e';
  ctx.fillRect(x - w * .12, top + h * .33, w * .24, h * .04);
  ctx.fillRect(x - w * .12, top + h * .42, w * .24, h * .04);
  ctx.fillRect(x - w * .12, top + h * .51, w * .24, h * .04);
  if (scale > 80) {
    ctx.fillStyle = unlocked ? '#d2e9aa' : '#efa05b';
    ctx.font = `bold ${Math.max(8, Math.min(14, scale * .1))}px monospace`;
    ctx.textAlign = 'center'; ctx.fillText(unlocked ? 'EXIT' : 'LOCKED', x, top - 5);
  }
}

function drawWeapon() {
  const scale = Math.min(width / 1000, height / 650);
  const cx = width * .5 + (held.left || held.right ? Math.sin(elapsed * 8) * 2 * scale : 0);
  const baseY = height * 1.04;
  const recoil = shotFlash > 0 ? shotFlash * 18 * scale : 0;
  ctx.save(); ctx.translate(cx, baseY + recoil);
  // Forearms and dark service-pistol silhouette.
  ctx.fillStyle = '#322d28';
  ctx.beginPath(); ctx.moveTo(-width * .16, 0); ctx.lineTo(-width * .1, -height * .18); ctx.lineTo(-width * .045, -height * .2); ctx.lineTo(-width * .015, -height * .12); ctx.lineTo(-width * .08, 0); ctx.fill();
  ctx.beginPath(); ctx.moveTo(width * .16, 0); ctx.lineTo(width * .1, -height * .18); ctx.lineTo(width * .045, -height * .2); ctx.lineTo(width * .015, -height * .12); ctx.lineTo(width * .08, 0); ctx.fill();
  ctx.fillStyle = '#171a1a';
  ctx.beginPath(); ctx.moveTo(-width * .065, -height * .105); ctx.lineTo(-width * .06, -height * .22); ctx.lineTo(-width * .042, -height * .245); ctx.lineTo(width * .042, -height * .245); ctx.lineTo(width * .06, -height * .22); ctx.lineTo(width * .065, -height * .105); ctx.lineTo(width * .035, -height * .045); ctx.lineTo(-width * .035, -height * .045); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#55564e'; ctx.fillRect(-width * .049, -height * .225, width * .098, height * .025);
  ctx.fillStyle = '#292b29'; ctx.fillRect(-width * .037, -height * .2, width * .074, height * .092);
  ctx.fillStyle = '#77715e'; ctx.fillRect(-width * .012, -height * .231, width * .024, height * .009);
  ctx.fillStyle = '#9d7043'; ctx.fillRect(-width * .047, -height * .125, width * .094, height * .012);
  ctx.fillStyle = '#30312d'; ctx.beginPath(); ctx.moveTo(-width * .03, -height * .12); ctx.lineTo(width * .03, -height * .12); ctx.lineTo(width * .025, -height * .036); ctx.lineTo(-width * .025, -height * .036); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function lineOfSight(x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const distance = Math.hypot(dx, dy);
  const steps = Math.ceil(distance * 12);
  for (let i = 1; i < steps; i++) if (isWall(x1 + dx * i / steps, y1 + dy * i / steps)) return false;
  return true;
}

function fire() {
  if (!running || ended || !state.player.ammo) {
    if (running && !state.player.ammo) showToast(state.bullet ? 'ROUND IS STILL OUT THERE.' : 'NO ROUND IN THE CHAMBER.', 1100);
    return;
  }
  const p = state.player;
  const wall = castRay(p.x, p.y, Math.cos(p.angle), Math.sin(p.angle));
  let impact = wall.distance, target = null;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const dx = enemy.x - p.x, dy = enemy.y - p.y;
    const along = dx * Math.cos(p.angle) + dy * Math.sin(p.angle);
    const across = Math.abs(dx * -Math.sin(p.angle) + dy * Math.cos(p.angle));
    if (along > .25 && along < impact && across < .36 && lineOfSight(p.x, p.y, enemy.x, enemy.y)) {
      impact = along; target = enemy;
    }
  }
  const bx = p.x + Math.cos(p.angle) * Math.max(.25, impact - .1);
  const by = p.y + Math.sin(p.angle) * Math.max(.25, impact - .1);
  state.bullet = { x: bx, y: by };
  p.ammo = false;
  state.hasFired = true;
  shotFlash = .24;
  if (target) {
    target.alive = false; state.kills++;
    showToast('HOSTILE DOWN. ROUND ON THE FLOOR.', 2100);
  } else showToast('SHOT FIRED. RETRIEVE YOUR ROUND.', 1900);
  updateHud();
}

function retrieve() {
  if (!running || ended) return;
  const p = state.player;
  if (state.bullet && Math.hypot(state.bullet.x - p.x, state.bullet.y - p.y) < 1.25) {
    state.bullet = null; p.ammo = true; state.recovered = true;
    showToast('ROUND RECOVERED. REACH THE EXIT.', 2200);
    updateHud();
    return;
  }
  if (!p.ammo && state.bullet) { showToast('MOVE CLOSER TO THE ROUND.', 1000); return; }
  if (Math.hypot(exitPoint.x - p.x, exitPoint.y - p.y) < 1.35) {
    if (p.ammo) endGame(true);
    else showToast('EXIT SEALED. RECOVER YOUR ROUND.', 1500);
  } else if (p.ammo) showToast('THE EXIT IS STILL LOCKED.', 1100);
}

function damage(amount) {
  const absorbed = Math.min(state.player.armor, amount * .65);
  state.player.armor -= absorbed;
  state.player.health -= amount - absorbed;
  const game = document.querySelector('#game');
  game.classList.remove('damage-flash');
  void game.offsetWidth;
  game.classList.add('damage-flash');
  updateHud();
  if (state.player.health <= 0) endGame(false);
}

function update(dt) {
  if (!running || ended) return;
  elapsed += dt;
  const p = state.player;
  const turn = (keys.has('ArrowLeft') || held.left ? -1 : 0) + (keys.has('ArrowRight') || held.right ? 1 : 0);
  p.angle = wrapAngle(p.angle + turn * dt * 2.15);
  let forward = (keys.has('KeyW') || keys.has('ArrowUp') || held.forward ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') || held.back ? 1 : 0);
  let strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const magnitude = Math.hypot(forward, strafe) || 1;
  forward /= magnitude; strafe /= magnitude;
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3.5 : 2.5) * dt;
  const vx = (Math.cos(p.angle) * forward - Math.sin(p.angle) * strafe) * speed;
  const vy = (Math.sin(p.angle) * forward + Math.cos(p.angle) * strafe) * speed;
  if (Math.abs(vx) > 0 && !isWall(p.x + vx + Math.sign(vx) * .18, p.y)) p.x += vx;
  if (Math.abs(vy) > 0 && !isWall(p.x, p.y + vy + Math.sign(vy) * .18)) p.y += vy;
  let prompt = false;
  if (state.bullet && Math.hypot(state.bullet.x - p.x, state.bullet.y - p.y) < 1.45) prompt = true;
  if (Math.hypot(exitPoint.x - p.x, exitPoint.y - p.y) < 1.5) prompt = true;
  ui.prompt.hidden = !prompt;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const dx = p.x - enemy.x, dy = p.y - enemy.y, distance = Math.hypot(dx, dy);
    enemy.attack -= dt;
    if (distance > 1.3 && distance < 8 && lineOfSight(enemy.x, enemy.y, p.x, p.y)) {
      const step = Math.min(dt * .48, (distance - 1.05) * .2);
      const nx = enemy.x + dx / distance * step, ny = enemy.y + dy / distance * step;
      if (!isWall(nx, enemy.y)) enemy.x = nx;
      if (!isWall(enemy.x, ny)) enemy.y = ny;
    }
    if (distance < 1.7 && enemy.attack <= 0) { enemy.attack = 1.4 + Math.random() * .8; damage(9); }
  }
  if (state.recovered && p.ammo && Math.hypot(exitPoint.x - p.x, exitPoint.y - p.y) < 1.2) endGame(true);
  updateHud();
}

function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (running) update(dt);
  shotFlash = Math.max(0, shotFlash - dt);
  drawWorld();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.repeat) return;
  if (event.code === 'KeyE' || event.code === 'Space') retrieve();
  if (event.code === 'Escape' && running && !ended) showToast('MISSION PAUSED — PRESS ESC TO RESUME', 1500);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => { keys.clear(); for (const key of Object.keys(held)) held[key] = false; });
canvas.addEventListener('click', () => {
  if (!running || ended) return;
  fire();
  if (canvas.requestPointerLock && !matchMedia('(pointer: coarse)').matches && !document.pointerLockElement) canvas.requestPointerLock();
});
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement === canvas && running && !ended) state.player.angle = wrapAngle(state.player.angle + event.movementX * .0025);
});
canvas.addEventListener('touchstart', (event) => {
  if (!running || ended || !event.touches.length) return;
  lastTouchX = event.touches[0].clientX;
}, { passive: true });
canvas.addEventListener('touchmove', (event) => {
  if (!running || ended || lastTouchX === null || !event.touches.length) return;
  const x = event.touches[0].clientX;
  state.player.angle = wrapAngle(state.player.angle + (x - lastTouchX) * .009);
  lastTouchX = x;
}, { passive: true });
canvas.addEventListener('touchend', () => { lastTouchX = null; }, { passive: true });

for (const button of document.querySelectorAll('[data-hold]')) {
  const direction = button.dataset.hold;
  button.addEventListener('pointerdown', (event) => { event.preventDefault(); held[direction] = true; button.setPointerCapture?.(event.pointerId); });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(name, () => { held[direction] = false; });
}
$('#touch-fire').addEventListener('pointerdown', (event) => { event.preventDefault(); fire(); });
$('#touch-use').addEventListener('pointerdown', (event) => { event.preventDefault(); retrieve(); });
ui.prompt.addEventListener('click', retrieve);
