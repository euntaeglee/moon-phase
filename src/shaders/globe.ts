/**
 * GLOBE 씬 셰이더 — 지구본은 회전하지 않으므로 오브젝트 좌표 = 월드 좌표 (y=북극).
 * 색은 src/styles/tokens.ts 에서 uniform 으로 받는다 (하드코딩 금지).
 */

/** 경위도 격자 공통: three 좌표 n → (lat, lon) 라디안 */
const LATLON = /* glsl */ `
  float latOf(vec3 n) { return asin(clamp(n.y, -1.0, 1.0)); }
  float lonOf(vec3 n) { return atan(n.x, n.z); }
`

export const oceanVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vView;
  void main() {
    vN = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vView = transpose(mat3(modelMatrix)) * (cameraPosition - w.xyz); // 몸체 좌표 시선 (지구 그룹이 자전각만큼 회전)
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

export const oceanFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uInk0;
  uniform vec3 uInk1;
  uniform vec3 uInk2;
  uniform vec3 uDusk;
  uniform vec3 uCool;
  uniform float uGrid;
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vView;
  ${LATLON}

  float gridLine(float a, float stepRad) {
    float g = abs(fract(a / stepRad + 0.5) - 0.5) * stepRad;
    float w = fwidth(a);
    return 1.0 - smoothstep(0.0, w * 1.2, g);
  }

  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(vView);
    float d = dot(n, uSun);
    float day = smoothstep(-0.10, 0.14, d);

    vec3 night = mix(uInk0, uInk1, 0.55);
    vec3 dayc = mix(uInk2, uCool, 0.018); // 선형 공간 혼합이라 작은 비율로도 충분히 밝아짐
    vec3 col = mix(night, dayc, day);

    // 박명 띠 (터미네이터) — 태양 고도 0 ~ -12° 근처가 살짝 따뜻하게
    float band = exp(-pow((d + 0.05) / 0.05, 2.0));
    col += uDusk * band * 0.045;

    // 낮 바다의 태양 반사
    vec3 h = normalize(uSun + v);
    col += uCool * pow(max(dot(n, h), 0.0), 400.0) * day * 0.08;

    // 경위도 격자 30° (적도는 조금 진하게)
    float lat = latOf(n);
    float lon = lonOf(n);
    float step = radians(30.0);
    float g = max(gridLine(lat, step), gridLine(lon, step));
    float eq = 1.0 - smoothstep(0.0, fwidth(lat) * 1.2, abs(lat));
    col += uCool * (g * 0.07 + eq * 0.08) * uGrid * (0.5 + 0.5 * day);

    // 가장자리 프레넬
    float f = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    col += uCool * f * (0.025 + 0.04 * day);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

export const dotsVert = /* glsl */ `
  attribute float aInland;
  uniform vec3 uSun;
  uniform float uSize;
  uniform float uPixelRatio;
  varying float vDay;
  varying float vBand;
  varying float vFacing;
  varying float vInland;
  void main() {
    vec3 n = normalize(position);
    float d = dot(n, uSun);
    vDay = smoothstep(-0.10, 0.14, d);
    vBand = exp(-pow((d + 0.05) / 0.05, 2.0));
    vec4 w = modelMatrix * vec4(position, 1.0);
    vFacing = dot(n, normalize(transpose(mat3(modelMatrix)) * (cameraPosition - w.xyz)));
    vInland = aInland;
    vec4 mv = viewMatrix * w;
    gl_Position = projectionMatrix * mv;
    // 해안에 가까울수록 작은 도트 (DESIGN: 도트 크기로 해안 근접도)
    float s = uSize * (0.52 + 0.16 * aInland);
    gl_PointSize = s * uPixelRatio / -mv.z;
  }
`

export const dotsFrag = /* glsl */ `
  uniform vec3 uMoon;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  varying float vDay;
  varying float vBand;
  varying float vFacing;
  varying float vInland;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    float a = 1.0 - smoothstep(0.36, 0.5, r);
    if (a <= 0.01) discard;
    vec3 night = uCool * 0.42;
    vec3 day = uMoon * 0.80;
    vec3 col = mix(night, day, vDay);
    col = mix(col, uDusk, vBand * 0.38);
    // 지구본 가장자리에서 부드럽게 사라짐
    a *= smoothstep(0.0, 0.28, vFacing);
    a *= mix(0.6, 1.0, vDay);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

/**
 * 절차적 육지 도트 — 구 표면에서 픽셀마다 '가장 가까운 등면적 격자 도트'를 찾아 육지 마스크로 거른다.
 * 간격 s = 0.8° / 2^level. level은 카메라 높이로 정해지고, 두 단계를 겹쳐 그리며 연속 전환.
 * 격자: 행 수 = 180/s, 행마다 cos(lat)에 비례한 개수, 홀수 행 반 칸 엇갈림 (등면적).
 * 마스크: R = 육지, G = 바다까지 거리(0.1°칸 ×20) → 해안일수록 작은 도트.
 */
export const landVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vView;
  void main() {
    vN = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vView = transpose(mat3(modelMatrix)) * (cameraPosition - w.xyz); // 몸체 좌표 시선 (지구 그룹이 자전각만큼 회전)
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

export const landFrag = /* glsl */ `
  uniform sampler2D uMask;
  uniform vec3 uSun;
  uniform vec3 uMoon;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform float uFill;    // 0 = 도트 격자, 1 = 육지 면 + 해안선 (확대할수록)
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vView;

  const float PI = 3.141592653589793;
  const float DEG = 0.017453292519943295;

  // 한 단계 격자에서 이 픽셀이 속한 도트의 알파 (aa: 픽셀 크기(°))
  float dotsAt(float lat, float lon, float s, float aa) {
    float rows = floor(180.0 / s + 0.5);
    float rowH = 180.0 / rows;
    float i = clamp(floor((lat + 90.0) / rowH), 0.0, rows - 1.0);
    float rowLat = -90.0 + (i + 0.5) * rowH;
    float n = max(1.0, floor(360.0 * cos(rowLat * DEG) / s + 0.5));
    float off = mod(i, 2.0) * 0.5;
    float colW = 360.0 / n;
    float j = floor((lon + 180.0) / colW - off);
    float dotLon = -180.0 + (j + 0.5 + off) * colW;
    float dl = lon - dotLon;
    dl -= 360.0 * floor(dl / 360.0 + 0.5);
    float d = length(vec2(lat - rowLat, dl * cos(lat * DEG)));
    // 도트 중심에서 마스크 샘플 → 도트 단위로 통째로 육지/바다
    vec2 uv = vec2(fract((dotLon + 180.0) / 360.0), (90.0 - rowLat) / 180.0);
    vec2 m = texture2D(uMask, uv).rg;
    float land = step(0.5, m.r);
    float inland = clamp(m.g * 255.0 / 20.0 / 9.0, 0.0, 1.0); // 0 해안 … 1 0.9° 이상 내륙
    float r = s * (0.13 + 0.09 * inland);
    r = max(r, aa * 0.7); // 너무 작아져 사라지지 않게
    return land * (1.0 - smoothstep(r - aa * 0.75, r + aa * 0.75, d));
  }

  void main() {
    vec3 n = normalize(vN);
    float lat = asin(clamp(n.y, -1.0, 1.0)) / DEG;
    float lon = atan(n.x, n.z) / DEG;
    // 픽셀 크기(°): 위도는 극 말고는 연속 → 화면 미분에 안전
    float aa = max(fwidth(lat), 1e-4);

    // 도트(고정 0.8° 격자)는 확대하며 녹아 사라지고, 육지 면 + 해안선이 떠오른다
    float a = uFill < 0.999 ? dotsAt(lat, lon, 0.8, aa) * (1.0 - uFill) : 0.0;
    if (uFill > 0.001) {
      vec2 uv = vec2(fract((lon + 180.0) / 360.0), (90.0 - lat) / 180.0);
      vec2 m = texture2D(uMask, uv).rg;
      float w = max(fwidth(m.r), 1e-3);
      float land = smoothstep(0.5 - w, 0.5 + w, m.r);
      float inland = clamp(m.g * 255.0 / 20.0 / 9.0, 0.0, 1.0);
      float coast = 1.0 - smoothstep(0.0, w * 2.2, abs(m.r - 0.5));
      // 면은 은은하게(내륙일수록 약간 진하게), 해안선은 또렷하게
      float fill = land * (0.2 + 0.14 * inland) + coast * 0.55;
      a = max(a, fill * uFill);
    }
    if (a <= 0.004) discard;

    float sd = dot(n, uSun);
    float day = smoothstep(-0.10, 0.14, sd);
    float band = exp(-pow((sd + 0.05) / 0.05, 2.0));
    vec3 col = mix(uCool * 0.42, uMoon * 0.80, day);
    col = mix(col, uDusk, band * 0.38);
    float facing = dot(n, normalize(vView));
    a *= smoothstep(0.0, 0.28, facing);
    a *= mix(0.6, 1.0, day);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

export const atmosphereVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vNView;
  void main() {
    vN = normalize(position);
    vNView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const atmosphereFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform float uShell;
  varying vec3 vN;
  varying vec3 vNView;
  void main() {
    // 뒷면 구(반지름 uShell) → 지구 가장자리에서 가장 밝고 바깥으로 0
    float inner = sqrt(1.0 - 1.0 / (uShell * uShell));
    float rim = pow(clamp(-dot(vNView, vec3(0.0, 0.0, 1.0)) / inner, 0.0, 1.0), 3.0);
    float d = dot(normalize(vN), uSun);
    float lit = smoothstep(-0.3, 0.5, d);
    float band = exp(-pow((d + 0.04) / 0.12, 2.0));
    vec3 col = mix(uCool, uDusk, band * 0.6);
    float a = rim * (0.06 + 0.5 * lit + 0.18 * band);
    gl_FragColor = vec4(col * a, a);
    #include <colorspace_fragment>
  }
`

export const moonVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vEast;
  varying vec3 vNorth;
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vec3 n = normalize(position);
    // 구 지오메트리: 경도 0° = +X, 동쪽(경도 +) = −Z, 북극 = +Y → 동·북 접선 (LOLA 경사 지도용)
    vec3 e = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-5, 0.0, 0.0));
    vec3 no = cross(n, e);
    mat3 m = mat3(modelMatrix);
    vN = normalize(m * n);
    vEast = normalize(m * e);
    vNorth = normalize(m * no);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/**
 * 지구본의 달 — NASA LROC 색 지도 + LOLA 경사(실제 산맥·크레이터 벽 음영), Lommel–Seeliger 반사
 * (보름달이 가장자리까지 고르게 밝은 실제 달), 터미네이터 근처 요철 강조, 어두운 면의 지구조.
 */
export const moonFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uMoon;
  uniform vec3 uInk1;
  uniform vec3 uEarthshineCol;
  uniform vec3 uHalo;
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform float uMapGain;
  uniform sampler2D uSlope;
  uniform float uHasSlope;
  uniform float uSlopeScale;
  uniform float uEarthshine;
  varying vec3 vN;
  varying vec3 vEast;
  varying vec3 vNorth;
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 alb;
    if (uHasMap > 0.5) {
      vec3 t = texture2D(uMap, vUv).rgb;
      // 지도 밝기 → 토큰 달빛, 바다·고지대 대비를 살짝 키움
      alb = uMoon * pow(t * uMapGain, vec3(1.15));
    } else alb = uMoon * 0.8;
    float mu0 = dot(n, uSun);
    float mu = max(dot(n, v), 0.04);
    float ls = mu0 > 0.0 ? 2.0 * mu0 / (mu0 + mu) : 0.0;
    float lit = clamp(mix(ls, max(mu0, 0.0) * 1.15, 0.3), 0.0, 1.3);
    lit *= smoothstep(-0.02, 0.05, mu0 + 0.015);
    if (uHasSlope > 0.5) {
      vec2 sl = (texture2D(uSlope, vUv).rg - 0.5) * uSlopeScale;
      vec3 nt = normalize(n - (sl.x * normalize(vEast) + sl.y * normalize(vNorth)));
      float rel = dot(nt, uSun) - mu0;
      float grazing = 1.0 - smoothstep(0.02, 0.6, mu0);
      lit *= clamp(1.0 + rel * (0.45 + 3.2 * grazing) / (mu0 + 0.25) * smoothstep(0.05, 0.3, mu), 0.2, 1.45);
      // 터미네이터 너머 산꼭대기가 먼저 햇빛을 받음
      lit += max(dot(nt, uSun), 0.0) * step(mu0, 0.0) * (1.0 - smoothstep(-0.07, 0.0, mu0)) * 0.9;
    }
    vec3 col = alb * lit * 1.08;
    // 지구조 — 그믐·초승 무렵 어두운 면이 푸르스름하게 은은히
    float dark = 1.0 - smoothstep(-0.06, 0.06, mu0);
    col += uEarthshineCol * alb * uEarthshine * dark * (0.55 + 0.45 * mu);
    // 어두운 면도 배경보다 아주 조금 밝게 — 원반 실루엣이 남게
    col = max(col, uInk1 * 0.9);
    // 밝은 면 가장자리에 아주 옅은 따뜻한 빛 번짐
    float limb = pow(1.0 - mu, 3.0) * smoothstep(-0.1, 0.4, mu0);
    col += uHalo * limb * 0.12;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

/** 빌보드 글로우 (달 헤일로·태양 방향 빛) */
export const glowVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const glowFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uFalloff;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float a = pow(clamp(1.0 - r, 0.0, 1.0), uFalloff) * uIntensity;
    gl_FragColor = vec4(uColor * a, a);
    #include <colorspace_fragment>
  }
`

/** 실제 별(BSC5) + 배경 먼지별 — 크기·색은 등급·색온도, 반짝임은 별마다 다른 위상 */
export const starsVert = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  uniform float uPixelRatio;
  uniform float uTime;
  uniform float uTwinkle;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = 1.0 + uTwinkle * (0.22 * sin(uTime * (1.3 + aPhase * 2.1) + aPhase * 40.0) + 0.12 * sin(uTime * (3.7 + aPhase) + aPhase * 13.0));
    float sz = aSize * uPixelRatio;
    // 1.5px 아래로는 크기 대신 밝기로 (픽셀 깜빡임 방지)
    vAlpha = clamp(sz / 1.5, 0.15, 1.0) * tw;
    gl_PointSize = max(sz, 1.5 * uPixelRatio) * (0.9 + 0.1 * tw);
    vColor = aColor;
  }
`

export const starsFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    float core = exp(-r * r * 9.0);
    float halo = exp(-r * 3.2) * 0.35;
    float a = (core + halo) * vAlpha * (1.0 - smoothstep(0.85, 1.0, r));
    gl_FragColor = vec4(vColor * a, a);
    #include <colorspace_fragment>
  }
`

/**
 * 은하수·성운 — 하늘 구(안쪽 면). 은하 좌표(극·중심 방향)를 받아 은하면을 따라 띠,
 * 중심 쪽 팽대부, 먼지띠(암흑대), 띄엄띄엄 색 성운. 모두 아주 옅게 (지구·달이 주인공).
 */
export const milkyWayVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`

export const milkyWayFrag = /* glsl */ `
  uniform vec3 uPole;    // 은하 북극
  uniform vec3 uCenter;  // 은하 중심
  uniform vec3 uMoon;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform vec3 uHalo;
  uniform vec3 uInk2;
  uniform float uStrength;
  varying vec3 vDir;
  float hash31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + 3.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    float b = asin(clamp(dot(d, uPole), -1.0, 1.0));       // 은위
    float l = acos(clamp(dot(normalize(d - uPole * dot(d, uPole)), uCenter), -1.0, 1.0)); // 은경(0~π)
    float warp = (fbm(d * 3.0) - 0.5) * 0.22;
    float bb = b + warp;
    float bulge = exp(-l * l / 0.55);                        // 중심 팽대부
    float width = 0.16 + 0.1 * bulge;
    float band = exp(-bb * bb / (width * width));
    float clouds = fbm(d * 7.0 + 1.7);
    float fine = fbm(d * 22.0);
    float glow = band * (0.35 + 0.65 * bulge) * (0.45 + 0.9 * clouds) * (0.75 + 0.5 * fine);
    // 먼지띠: 은하면 바로 위 어두운 물결
    float lane = exp(-pow((bb + 0.025) / 0.05, 2.0)) * smoothstep(0.35, 0.65, fbm(d * 11.0 + 7.0)) * (0.4 + 0.6 * bulge);
    glow *= 1.0 - 0.75 * lane;
    vec3 col = mix(uCool * 0.9, uMoon, 0.35 + 0.4 * bulge);
    col = mix(col, uDusk, bulge * 0.35 * clouds);
    vec3 c = col * glow * 0.16;
    // 색 성운 — 은하면 근처 여기저기 옅은 얼룩 (붉은 수소·푸른 반사)
    float neb = smoothstep(0.58, 0.85, fbm(d * 4.0 + 11.0)) * (0.35 + 0.65 * band);
    float hue = fbm(d * 2.0 + 5.0);
    c += mix(uDusk, uCool, smoothstep(0.4, 0.6, hue)) * neb * (0.55 + 0.45 * fine) * 0.05;
    // 은하 밖 아주 옅은 성간 안개 (완전한 검정보다 깊이감)
    c += uInk2 * 0.18 * fbm(d * 2.5 + 2.0);
    gl_FragColor = vec4(c * uStrength, 1.0);
    #include <colorspace_fragment>
  }
`

/** 유성 — 늘인 사각형, u: 0 = 꼬리 · 1 = 머리, v: 폭 */
export const meteorVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const meteorFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    float w = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float tail = pow(vUv.x, 2.4);
    float head = exp(-pow((1.0 - vUv.x) * 18.0, 2.0)) * 1.6;
    float a = (tail * pow(w, 3.0) + head * pow(w, 6.0)) * uAlpha;
    gl_FragColor = vec4(uColor * a, a);
    #include <colorspace_fragment>
  }
`
