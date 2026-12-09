/**
 * MAP / DESCENT 씬 셰이더 — 로컬 미터 좌표 (x=동, y=위, z=남).
 * 평면 레이어(물·녹지·도로)는 깊이 쓰기·검사 없이 순서대로 그리고, 건물만 깊이를 쓴다 → 먼 거리 z-fighting 없음.
 * 안개는 각 셰이더에서 직접 (uFogColor, uFogDensity — 지수제곱).
 */

const FOG = /* glsl */ `
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  vec3 fog(vec3 col, vec3 world) {
    float d = length(world - cameraPosition);
    float f = 1.0 - exp(-pow(uFogDensity * d, 2.0));
    return mix(col, uFogColor, clamp(f, 0.0, 1.0));
  }
`

/** 평면 레이어 공통 버텍스 (position = [x, z] → y 고정) */
export const flatVert = /* glsl */ `
  attribute float aRank;
  uniform float uY;
  varying vec3 vWorld;
  varying float vRank;
  void main() {
    vRank = aRank;
    vec4 w = modelMatrix * vec4(position.x, uY, position.y, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/** 저해상도(z12) 타일은 고해상도 영역 안쪽을 비운다 */
const MASK = /* glsl */ `
  uniform vec4 uInner; // minX, minZ, maxX, maxZ (비활성: min > max)
  void maskInner(vec3 w) {
    if (w.x > uInner.x && w.x < uInner.z && w.z > uInner.y && w.z < uInner.w) discard;
  }
`

export const groundFrag = /* glsl */ `
  uniform vec3 uInk1;
  uniform vec3 uCool;
  uniform float uDay;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  float grid(vec2 p, float step) {
    vec2 g = abs(fract(p / step - 0.5) - 0.5) * step;
    vec2 w = fwidth(p) * 1.0;
    vec2 l = 1.0 - smoothstep(vec2(0.0), w, g);
    return max(l.x, l.y);
  }
  void main() {
    vec3 col = uInk1 * (1.0 + uDay * 0.9);
    float d = length(vWorld.xz);
    float g = grid(vWorld.xz, 100.0) * 0.035 + grid(vWorld.xz, 1000.0) * 0.07;
    col += uCool * g * smoothstep(9000.0, 1500.0, d);
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }
`

export const waterFrag = /* glsl */ `
  uniform vec3 uInk0;
  uniform vec3 uInk2;
  uniform vec3 uHalo;
  uniform vec3 uMoonDir;
  uniform float uMoonLight; // 달 밝기 × 지평선 위
  uniform float uTime;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  ${MASK}
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    maskInner(vWorld);
    vec3 col = mix(uInk0, uInk2, 0.42);
    // 잔물결로 흔들린 법선 → 달빛 반사 (물비늘)
    vec2 p = vWorld.xz * 0.06;
    float n1 = noise(p + vec2(uTime * 0.05, 0.0));
    float n2 = noise(p * 2.7 - vec2(0.0, uTime * 0.07));
    vec3 nrm = normalize(vec3((n1 - 0.5) * 0.35, 1.0, (n2 - 0.5) * 0.35));
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 r = reflect(-v, nrm);
    float spec = pow(max(dot(r, uMoonDir), 0.0), 180.0) * uMoonLight;
    col += uHalo * spec * 1.6;
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }
`

export const greenFrag = /* glsl */ `
  uniform vec3 uCool;
  uniform float uDay;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  ${MASK}
  void main() {
    maskInner(vWorld);
    // 도트 해치 (DESIGN §4: 도트가 공통 모티프) — 행마다 반 칸 엇갈림
    float s = 16.0;
    vec2 q = vWorld.xz / s;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 c = (fract(q) - 0.5) * s;
    float r = length(c);
    float aa = fwidth(r);
    float dotA = 1.0 - smoothstep(2.0 - aa, 2.0 + aa, r);
    // 너무 멀면(도트가 픽셀보다 작으면) 옅은 면으로
    float far = smoothstep(0.6, 1.6, fwidth(vWorld.x));
    float a = mix(dotA * 0.55, 0.12, far) + 0.05;
    vec3 col = uCool * (0.55 + 0.3 * uDay);
    col = fog(col, vWorld);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

export const roadFrag = /* glsl */ `
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform vec3 uMoon;
  uniform float uDay;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  ${MASK}
  void main() {
    maskInner(vWorld);
    vec3 col;
    float a;
    if (vRank < 0.0) {
      // 수로
      col = uCool * 0.55;
      a = 0.5;
    } else {
      col = mix(uCool, uMoon, vRank * 0.45);
      a = 0.16 + 0.6 * vRank;
    }
    col *= 0.72 + 0.18 * uDay;
    // 눈높이에선 바로 앞 길이 화면을 덮으니 차분하게
    float low = smoothstep(15.0, 500.0, cameraPosition.y);
    col *= mix(0.35, 1.0, low);
    a *= mix(0.28, 1.0, low);
    // 밤: 가로등 웅덩이 (따뜻한 나트륨빛) — 28m 격자마다 하나, 위치는 흔들어서
    if (vRank >= 0.0) {
      float night = 1.0 - smoothstep(0.0, 0.5, uDay);
      vec2 cell = floor(vWorld.xz / 28.0);
      vec2 lamp = (cell + 0.5 + (vec2(fract(sin(dot(cell, vec2(12.9, 78.2))) * 43758.5), fract(sin(dot(cell, vec2(39.3, 11.1))) * 24634.6)) - 0.5) * 0.5) * 28.0;
      float r = length(vWorld.xz - lamp);
      float pool = exp(-r * r / 90.0) * night * (0.4 + 0.6 * vRank);
      col += uDusk * pool * mix(0.9, 0.35, low);
      a = max(a, pool * 0.75 * mix(1.0, 0.5, low));
    }
    gl_FragColor = vec4(fog(col, vWorld), a);
    #include <colorspace_fragment>
  }
`

export const buildingVert = /* glsl */ `
  attribute vec2 aHeight; // min, height
  attribute vec2 aCenter; // 건물 중심 [x, z]
  uniform float uGrow;    // 0 = 평면 footprint, 1 = 실제 높이
  uniform float uSpread;  // 거리 스태거(m)
  uniform vec2 uPin;      // 눈 위치(하강 중) 또는 핀 [x, z]
  uniform vec2 uLookH;    // 하강 끝 시선의 수평 방향 (단위)
  uniform float uSightTan; // tan(시선 고도 - 여유) — 이 선 아래로 건물을 눌러 달이 보이게
  uniform float uClear;   // 시야 비우기 정도 0~1 (하강 후반에 켜짐)
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTop;
  varying float vH;
  varying vec2 vCenter;
  varying float vBase;
  void main() {
    vCenter = aCenter;
    vec2 d = aCenter - uPin;
    float dist = length(d);
    // 눈에서 가까운 건물부터 솟아오름 (안쪽 → 바깥 물결)
    float g = clamp(uGrow * (1.0 + uSpread / 2500.0) - dist / 2500.0, 0.0, 1.0);
    g = g * g * (3.0 - 2.0 * g);
    float h = aHeight.y;
    // 시야 비우기: 시선 방향 ±25° 안의 건물은 시선 아래로 낮춤, 발밑 건물은 평평하게
    float along = dot(d, uLookH);
    float side = abs(d.x * uLookH.y - d.y * uLookH.x);
    // 중심만 보면 큰 건물(중심은 원뿔 밖, 몸체는 시선 위)이 달을 가린다 → 건물 반폭 여유(약 40m)를 둔다
    float cone = smoothstep(-25.0, 5.0, along) * (1.0 - smoothstep(0.5, 0.64, max(side - 40.0, 0.0) / max(along + 40.0, 1.0)));
    // 가까운 건물(≲350m)은 아예 눕히고, 먼 스카이라인만 시선 아래로 낮춘다 (가까운 건물을 낮추면 낮은 벽처럼 보임)
    float sight = max(1.7 + along * uSightTan, 0.6);
    float target = mix(0.6, min(h, sight), smoothstep(300.0, 420.0, along));
    h = mix(h, target, cone * uClear);
    h = mix(h, 0.6, (1.0 - smoothstep(30.0, 48.0, dist)) * uClear);
    float top = mix(0.6, max(h, 0.6), g);
    float base = min(aHeight.x * g, top);
    float y = mix(base, top, position.y);
    vTop = position.y;
    vH = top;
    vBase = base;
    vec4 w = modelMatrix * vec4(position.x, y, position.z, 1.0);
    vWorld = w.xyz;
    vNormal = normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

export const buildingFrag = /* glsl */ `
  uniform vec3 uInk1;
  uniform vec3 uInk2;
  uniform vec3 uHalo;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform float uMoonLight;
  uniform float uDay;
  uniform float uGrow;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTop;
  varying float vH;
  varying vec2 vCenter;
  varying float vBase;
  ${FOG}
  // sin 없는 해시 (보간된 varying의 미세 오차가 증폭되지 않게 정수 격자로만 호출)
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  /** 창문 불빛 (밤 도시) — 벽 좌표(u = 벽을 따라, y = 높이)에 층·칸 격자, 칸마다 켜짐/꺼짐·색 */
  vec3 windows(vec3 n, float night) {
    vec2 t = normalize(vec2(-n.z, n.x));
    float u = dot(vWorld.xz, t);
    float y = vWorld.y - vBase;
    vec2 cellSize = vec2(3.1, 3.5);
    vec2 g = vec2(u, y) / cellSize;
    vec2 id = floor(g);
    vec2 f = fract(g);
    vec2 bid = floor(vCenter + 0.5);
    float seed = hash(bid * 0.37 + id * vec2(1.7, 9.3));
    float bseed = hash(bid * 0.11);
    // 건물마다 불 켜진 비율이 다름 (사무실·주거), 밤이 깊을수록 조금 줄어듦
    float lit = step(seed, mix(0.12, 0.55, bseed) * night);
    // 창 모양: 칸 안의 직사각형 (가장자리 부드럽게)
    vec2 aa = fwidth(g) * 1.2;
    vec2 lo = vec2(0.22, 0.28), hi = vec2(0.78, 0.8);
    vec2 inside = smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
    float win = inside.x * inside.y;
    // 멀어서 창이 픽셀보다 작아지면 평균 밝기로 (모아레 방지)
    float far = smoothstep(0.35, 0.9, max(aa.x, aa.y));
    float avg = mix(0.12, 0.55, bseed) * night * 0.3;
    float k = mix(win * lit, avg, far);
    // 1층·지붕 근처 제외, 낮은 건물(창고 등)은 적게
    k *= step(2.5, y) * step(y, vH - vBase - 1.2) * smoothstep(5.0, 9.0, vH - vBase);
    // 따뜻한 백열(대부분) · 차가운 형광/모니터(일부) · 밝기 편차
    vec3 warm = mix(uDusk, uHalo, 0.55);
    vec3 col = mix(warm, uCool * 1.3, step(0.78, hash(id + bid)));
    return col * k * (0.55 + 0.6 * hash(id.yx * 3.1 + bid * 1.3));
  }

  void main() {
    vec3 n = normalize(vNormal);
    bool roof = n.y > 0.5;
    float night = 1.0 - smoothstep(0.0, 0.6, uDay);
    // 밤: 잉크 실루엣 + 달 쪽 면 림라이트 / 낮: 하늘빛 확산
    vec3 base = roof ? uInk2 * 1.25 : uInk1 * 1.35;
    float sky = 0.5 + 0.5 * n.y;
    vec3 col = base * (0.8 + 0.4 * sky);
    float moonFace = max(dot(n, uMoonDir), 0.0);
    // 눈높이 가까이선 벽이 화면을 크게 덮으니 달빛을 줄여 실루엣 위주로 (멀수록 원래 세기)
    float near = smoothstep(40.0, 400.0, length(vWorld - cameraPosition)) * 0.75 + 0.25;
    col += uHalo * moonFace * uMoonLight * (roof ? 0.12 : 0.28) * mix(near, 1.0, smoothstep(30.0, 300.0, cameraPosition.y));
    float sunFace = max(dot(n, uSunDir), 0.0);
    vec3 dayCol = uCool * (0.22 + 0.38 * sunFace) + uInk2 * 0.5;
    col = mix(col, dayCol, uDay * uDay * 0.8);
    if (!roof) {
      // 꼭대기로 갈수록 하늘(안개)색이 비침 — 대기감 · 벽 아래쪽은 어둡게 (접지감)
      col = mix(col, uFogColor, 0.14 * vTop * smoothstep(8.0, 60.0, vH));
      col *= mix(0.55, 1.0, smoothstep(0.0, min(vH, 30.0), vWorld.y));
      // 창문 불빛 (건물이 다 솟은 뒤에)
      col += windows(n, night) * smoothstep(0.6, 1.0, uGrow) * 1.15;
      // 스카이라인: 옥상 모서리에 달빛 헤어라인
      float edge = smoothstep(0.985, 1.0, vTop) * smoothstep(8.0, 30.0, vH);
      col += uHalo * edge * (0.08 + 0.25 * uMoonLight) * night;
    }
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }
`

export const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // 항상 가장 먼 깊이
  }
`

export const skyFrag = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uDusk;
  uniform vec3 uSunDir;
  uniform float uSunAlt; // 라디안
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
    // 해 쪽 지평선이 따뜻하게 (박명일 때)
    float toward = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
    float tw = smoothstep(-0.32, -0.02, uSunAlt) * smoothstep(0.25, -0.05, uSunAlt);
    col += uDusk * pow(toward, 6.0) * exp(-h * 9.0) * tw * 0.35;
    // 밤: 도시 불빛이 지평선 쪽 하늘을 따뜻하게 물들임 (광공해)
    float night = smoothstep(-0.05, -0.2, uSunAlt);
    col += uDusk * exp(-h * 14.0) * night * 0.07;
    // 지평선 아래는 지평선 색에서 살짝 어둡게
    if (d.y < 0.0) col = uHorizon * 0.8;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

/** 하늘의 달 — 빌보드 원판에 구면 법선을 복원해 실제 태양 방향으로 조명 (위상·기울기 자동) */
export const moonDiscVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vRight;
  varying vec3 vUp;
  varying vec3 vFwd;
  void main() {
    vUv = uv * 2.0 - 1.0;
    // 카메라를 향하는 빌보드 기저 (월드)
    vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vFwd = normalize(cameraPosition - center);
    vRight = normalize(cross(vec3(0.0, 1.0, 0.0), vFwd));
    vUp = cross(vFwd, vRight);
    float s = length(modelMatrix[0].xyz);
    vec3 w = center + (vRight * position.x + vUp * position.y) * s;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }
`

export const moonDiscFrag = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoon;
  uniform vec3 uInk1;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vRight;
  varying vec3 vUp;
  varying vec3 vFwd;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y);
    float b = mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y);
    return mix(a, b, f.z);
  }
  void main() {
    float r2 = dot(vUv, vUv);
    float aa = fwidth(r2) * 1.5;
    float edge = 1.0 - smoothstep(1.0 - aa, 1.0, r2);
    if (edge <= 0.0) discard;
    vec3 nl = vec3(vUv, sqrt(max(0.0, 1.0 - r2)));
    vec3 n = normalize(vRight * nl.x + vUp * nl.y + vFwd * nl.z);
    float d = dot(n, uSunDir);
    float lit = smoothstep(-0.02, 0.06, d) * (0.55 + 0.45 * max(d, 0.0));
    float m = noise(nl * 2.6) * 0.6 + noise(nl * 6.0) * 0.4;
    vec3 surf = uMoon * (1.0 - smoothstep(0.42, 0.75, m) * 0.3);
    vec3 col = mix(uInk1 * 1.6, surf, lit); // 어두운 면: 아주 옅은 지구조
    gl_FragColor = vec4(col, edge * uOpacity);
    #include <colorspace_fragment>
  }
`

/** 달 주변 빛무리 (빌보드, moonDiscVert 공용) — 눈높이에서도 달이 먼저 보이게 */
export const moonGlowFrag = /* glsl */ `
  uniform vec3 uHalo;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    float a = exp(-r * 5.5) * 0.55 + exp(-r * 16.0) * 0.6;
    a *= 1.0 - smoothstep(0.7, 1.0, r);
    // AdditiveBlending = SrcAlpha·src + dst → 색은 그대로, 세기는 알파로
    gl_FragColor = vec4(uHalo, a * uOpacity);
    #include <colorspace_fragment>
  }
`

/** 방위선(빛줄기): position.x = 0..1(길이), position.y = -0.5..0.5(폭) */
export const beamVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = vec2(position.x, position.y + 0.5);
    vec4 w = modelMatrix * vec4(position.x, 0.0, position.y, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

export const beamFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uDashed;
  uniform float uLength;
  varying vec2 vUv;
  varying vec3 vWorld;
  ${FOG}
  void main() {
    float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float core = smoothstep(0.55, 1.0, across);
    float glow = pow(across, 2.0);
    float along = pow(1.0 - vUv.x, 1.4) * smoothstep(0.0, 0.01, vUv.x);
    float a = (glow * 0.5 + core * 1.1) * along * uOpacity;
    if (uDashed > 0.5) a *= step(0.5, fract(vUv.x * uLength / 60.0));
    gl_FragColor = vec4(fog(uColor, vWorld) * a, a);
    #include <colorspace_fragment>
  }
`

export const starsVert = /* glsl */ `
  attribute float aSize;
  uniform float uPixelRatio;
  varying float vSize;
  void main() {
    vSize = aSize;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w * 0.99999;
    gl_PointSize = aSize * uPixelRatio;
  }
`

export const starsFrag = /* glsl */ `
  uniform vec3 uMoon;
  uniform float uOpacity;
  varying float vSize;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = pow(clamp(1.0 - r, 0.0, 1.0), 2.0) * uOpacity * clamp(vSize / 2.4, 0.25, 0.95);
    gl_FragColor = vec4(uMoon * a, a);
    #include <colorspace_fragment>
  }
`

/**
 * 구름층 (실제 날씨 운량) — 하늘 돔 앞, 달·별 위에 그린다.
 * 방향을 구름 높이의 평면에 투영해 fbm, 바람에 천천히 흐름.
 * 밤: 아래는 도시 불빛, 달 쪽 가장자리는 은빛 / 낮: 흰 윗면·회색 밑면.
 */
export const cloudFrag = /* glsl */ `
  uniform float uCover;
  uniform float uLow;
  uniform float uDay;
  uniform float uTime;
  uniform float uMoonLight;
  uniform float uFlash;
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform vec3 uInk1;
  uniform vec3 uHalo;
  uniform vec3 uDusk;
  uniform vec3 uCool;
  varying vec3 vDir;
  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; }
    return s;
  }
  void main() {
    vec3 d = normalize(vDir);
    if (d.y <= 0.0 || uCover < 0.01) discard;
    // 구름 평면 투영 (지평선 쪽은 압축돼 멀리 깔림)
    vec2 p = d.xz / (d.y + 0.08) * 1.3;
    vec2 wind = vec2(uTime * 0.006, uTime * 0.0021);
    float n = fbm(p + wind) * 0.72 + fbm(p * 3.3 - wind * 1.6) * 0.28;
    float c = uCover;
    float dens = smoothstep(1.0 - c * 0.92 - 0.12, 1.0 - c * 0.92 + 0.22 + 0.2 * uLow, n + c * 0.08);
    dens = max(dens, smoothstep(0.85, 1.0, c) * 0.9); // 흐림: 거의 한 장
    float thick = smoothstep(0.25, 1.0, dens) * (0.55 + 0.45 * uLow);
    float night = 1.0 - smoothstep(0.0, 0.6, uDay);

    // 낮: 지평선색을 밝힌 윗면 · 두꺼운 곳 회색 밑면
    vec3 dayC = mix(min(uFogColor * 1.35 + 0.08, vec3(1.0)), uFogColor * 0.62, thick);
    float sunSide = pow(max(dot(d, uSunDir), 0.0), 6.0);
    dayC += uDusk * sunSide * 0.25 * (1.0 - thick);
    // 밤: 잉크 + 도시 불빛이 밑면을 물들임 + 달빛
    vec3 nightC = uInk1 * (0.75 + 0.55 * (1.0 - thick));
    nightC += uDusk * 0.05 * (0.3 + 0.7 * thick) * (1.0 - 0.7 * d.y);
    nightC += uHalo * uMoonLight * 0.1 * (1.0 - thick);
    // 달 주변: 얇은 가장자리는 은빛, 얇은 구름 뒤 달은 코로나
    float m = max(dot(d, uMoonDir), 0.0);
    float edge = dens * (1.0 - thick);
    nightC += uHalo * uMoonLight * (pow(m, 60.0) * 1.6 * edge + pow(m, 900.0) * 1.4 * (1.0 - thick));
    vec3 col = mix(nightC, dayC, 1.0 - night);
    // 번개: 구름 전체가 잠깐 밝아짐
    col += uCool * uFlash * (0.4 + 0.6 * thick);
    // 지평선 쪽은 대기에 녹아듦
    float hz = smoothstep(0.0, 0.22, d.y);
    col = mix(uFogColor, col, hz);
    float a = dens * mix(0.72, 0.96, thick) * mix(0.55, 1.0, hz);
    // 달 원반 근처: 얇은 구름은 비쳐 보이게 (달을 보러 온 화면이니까)
    a *= 1.0 - 0.6 * smoothstep(0.9994, 0.99985, m) * (1.0 - 0.7 * thick);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

/**
 * 비·눈 입자 — 카메라 둘레 상자 안에서 무한히 반복(래핑).
 * 비는 세로로 긴 줄, 눈은 부드러운 점이 흔들리며 내림.
 */
export const precipVert = /* glsl */ `
  uniform float uTime;
  uniform float uSnow;
  uniform float uBox;
  uniform float uPx;
  varying float vA;
  varying float vSnow;
  void main() {
    vec3 seed = position;
    float speed = mix(11.0, 1.1, uSnow) * (0.8 + 0.4 * seed.x);
    vec3 drift = vec3(sin(uTime * 0.7 + seed.z * 30.0) * 0.4, 0.0, cos(uTime * 0.6 + seed.x * 30.0) * 0.4) * uSnow;
    vec3 rel = seed * uBox - vec3(0.0, uTime * speed, 0.0) + drift;
    vec3 w = cameraPosition + (fract((rel - cameraPosition) / uBox) - 0.5) * uBox;
    vec4 mv = viewMatrix * vec4(w, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = max(-mv.z, 0.3);
    gl_PointSize = clamp(uPx * mix(0.5, 0.06, uSnow) / dist, 1.5, mix(56.0, 24.0, uSnow));
    vA = smoothstep(uBox * 0.5, uBox * 0.2, dist) * smoothstep(0.3, 1.5, dist);
    vSnow = uSnow;
  }
`

export const precipFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAmount;
  varying float vA;
  varying float vSnow;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    // 비: 가는 세로 줄 (위아래로 흐려짐) / 눈: 둥근 점
    float rain = (1.0 - smoothstep(0.004, 0.022, abs(q.x))) * (1.0 - smoothstep(0.05, 0.5, abs(q.y)));
    float snow = 1.0 - smoothstep(0.15, 0.5, length(q));
    float a = mix(rain * 0.3, snow * 0.85, vSnow) * vA * uAmount;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`
