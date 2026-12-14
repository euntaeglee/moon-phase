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
    float band = exp(-(((d + 0.05) / 0.05) * ((d + 0.05) / 0.05)));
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
    vBand = exp(-(((d + 0.05) / 0.05) * ((d + 0.05) / 0.05)));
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
    float band = exp(-(((sd + 0.05) / 0.05) * ((sd + 0.05) / 0.05)));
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
    float band = exp(-(((d + 0.04) / 0.12) * ((d + 0.04) / 0.12)));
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
    // 실루엣 안티에일리어싱: 가장자리 1~1.5픽셀을 화면 미분으로 부드럽게 녹임 (모바일 저해상도에서 테두리 계단·깜빡임 방지)
    float ndv = dot(n, v);
    float aa = smoothstep(0.0, max(fwidth(ndv) * 1.6, 1e-4), ndv);
    col += uHalo * limb * 0.12 * aa;
    gl_FragColor = vec4(col, aa);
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
    float lane = exp(-(((bb + 0.025) / 0.05) * ((bb + 0.025) / 0.05))) * smoothstep(0.35, 0.65, fbm(d * 11.0 + 7.0)) * (0.4 + 0.6 * bulge);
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
    float head = exp(-(((1.0 - vUv.x) * 18.0) * ((1.0 - vUv.x) * 18.0))) * 1.6;
    float a = (tail * pow(w, 3.0) + head * pow(w, 6.0)) * uAlpha;
    gl_FragColor = vec4(uColor * a, a);
    #include <colorspace_fragment>
  }
`

/* ───────── 실사 지구 ───────── */

/** 공통 노이즈 + 구름장(cloudField). n = 지구 몸체 단위벡터, t = 시뮬레이션 시각(일) */
const NOISE = /* glsl */ `
  float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm5(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.02 + 1.7; a *= 0.5; } return s; }
  float fbm3(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 3.1; a *= 0.5; } return s; }
`

const CLOUDS = /* glsl */ `
  vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
  /** 위도별 바람(rad/일): 열대는 동풍(무역풍, 서쪽으로), 중위도는 편서풍(동쪽으로) */
  float zonalWind(float alat) { return mix(-0.09, 0.16, smoothstep(0.38, 0.62, alat)) * (1.0 - 0.5 * smoothstep(1.1, 1.4, alat)); }
  /** 위도별 구름양: 적도 수렴대(ITCZ) · 아열대 고압대(맑음) · 중위도 폭풍대 · 극 */
  float coverAt(float lat) {
    float d = lat * 57.29578;
    float itcz = exp(-(((d - 5.0) / 9.0) * ((d - 5.0) / 9.0)));
    float storm = exp(-(((abs(d) - 52.0) / 13.0) * ((abs(d) - 52.0) / 13.0)));
    float subtr = exp(-(((abs(d) - 24.0) / 8.0) * ((abs(d) - 24.0) / 8.0)));
    return 0.35 + 0.22 * itcz + 0.25 * storm - 0.2 * subtr;
  }
  float cloudLayer(vec3 n, float t, float seed) {
    // 소용돌이: 큰 규모 노이즈로 좌표를 비틀어(도메인 워핑) 저기압 나선·전선 띠
    vec3 q = n * 2.2 + seed;
    vec3 w = vec3(fbm3(q + t * 0.11), fbm3(q + 5.2 - t * 0.09), fbm3(q + 9.7 + t * 0.07)) - 0.5;
    // 위도 방향으로 촘촘하게 → 바람 따라 동서로 늘어난 구름 띠
    vec3 p = n * vec3(3.4, 6.5, 3.4) + w * 1.9 + seed * 3.1;
    float c = fbm5(p + vec3(0.0, 0.0, t * 0.05));
    // 가장자리의 가는 결 + 대류 셀(작은 뭉게구름)
    c += (fbm3(n * vec3(22.0, 40.0, 22.0) + w * 3.0 + seed) - 0.5) * 0.2;
    c += (vnoise(n * 70.0 + seed + t * 0.4) - 0.5) * 0.07;
    return c;
  }
  float cloudField(vec3 n, float t) {
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float wind = zonalWind(abs(lat));
    // 흐름 지도 방식: 두 위상을 교대로 써서 시간이 흘러도 무늬가 끝없이 늘어나지 않게
    const float T = 2.5;
    float a = fract(t / T), b = fract(t / T + 0.5);
    float ca = cloudLayer(rotY(n, -wind * a * T), t, floor(t / T) * 1.31);
    float cb = cloudLayer(rotY(n, -wind * b * T), t, floor(t / T + 0.5) * 1.31 + 7.7);
    float c = mix(ca, cb, abs(a - 0.5) * 2.0);
    float cover = coverAt(lat);
    return smoothstep(1.0 - cover - 0.04, 1.0 - cover + 0.3, c);
  }
`

/**
 * 실제 구름 지도(Blue Marble Clouds) — 지오메트리 uv로 샘플(이음매 없음).
 * 정지 사진을 옮기면(흐름 지도 교차) 같은 구름이 두 겹으로 겹쳐 보여서, 자리는 지도 그대로 두고
 * 가장자리만 시간 따라 천천히 피었다 짐(큰 규모 문턱 변화 + 잔결). 지도가 없으면 절차적 cloudField.
 */
const REAL_CLOUDS = /* glsl */ `
  uniform sampler2D uCloudMap;
  uniform float uHasCloudMap;
  /** 지오메트리 uv → 등장방형 지도 uv (구 지오메트리 u=0 은 경도 −90°) */
  vec2 mapUv(vec2 g) { return vec2(g.x + 0.25, g.y); }
  float realCloud(vec3 n, vec2 uv, float t) {
    float raw = texture2D(uCloudMap, uv).r;
    // 옅은 안개(지도 하위 40%)는 거의 투명하게 — 대륙·바다가 뿌옇게 덮이지 않게.
    // 문턱을 큰 규모 노이즈로 천천히 흔들어 구름 덩어리가 조금씩 자라고 엷어짐 (자리는 그대로)
    float th = (fbm3(n * 4.0 + vec3(t * 0.12, 0.0, -t * 0.09)) - 0.5) * 0.14;
    float c = pow(smoothstep(0.12 + th, 0.72 + th, raw), 1.35);
    // 잔결: 반투명한 가장자리만 쪼개고(c(1−c)), 시간 따라 천천히 피었다 짐
    float e = fbm3(n * 46.0 + vec3(0.0, 0.0, t * 0.35)) - 0.5;
    e += (vnoise(n * 160.0 + t * 0.6) - 0.5) * 0.5;
    return clamp(c + e * c * (1.0 - c) * 1.4, 0.0, 1.0);
  }
  /** n2 가 n 근처일 때 지도 uv 차이 (경도 랩 처리) */
  vec2 uvDelta(vec3 n, vec3 n2) {
    float dl = atan(n2.x, n2.z) - atan(n.x, n.z);
    dl -= 6.2831853 * floor(dl / 6.2831853 + 0.5);
    return vec2(dl / 6.2831853, (asin(clamp(n2.y, -1.0, 1.0)) - asin(clamp(n.y, -1.0, 1.0))) / 3.14159265);
  }
  float cloudAt(vec3 n, vec2 uv, float t) { return uHasCloudMap > 0.5 ? realCloud(n, uv, t) : cloudField(n, t); }
  float cloudNear(vec3 n, vec3 n2, vec2 uv, float t) { return uHasCloudMap > 0.5 ? realCloud(n2, uv + uvDelta(n, n2), t) : cloudField(n2, t); }
`

export const earthVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vView;
  varying vec2 vUv;
  void main() {
    vN = normalize(position);
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vView = transpose(mat3(modelMatrix)) * (cameraPosition - w.xyz);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/**
 * 지구 표면 — 실제 지도(NASA Blue Marble NG 12월 · Black Marble 2016 도시 불빛 · Blue Marble Clouds)가 있으면 그것으로,
 * 없으면(레이어별) 절차적으로: 육지 마스크(Natural Earth, R=육지 G=해안 거리)에서 위도·건조도로 생물군계(열대림·초원·사막·타이가·툰드라·빙상),
 * 대륙붕 얕은 바다, 바다의 햇빛 반사, 구름 그림자, 대기 산란, 밤 쪽 도시 불빛(해안·온대에 몰리게).
 */
export const earthFrag = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uHasMask;
  uniform vec3 uSun;
  uniform float uTime;
  uniform vec3 uDeep, uShallow, uForest, uSteppe, uDesert, uTundra, uIce, uAtmo, uCity, uDusk, uHalo, uInk0;
  uniform sampler2D uDay;
  uniform float uHasDay;
  uniform float uDayGain;
  uniform sampler2D uNight;
  uniform float uHasNight;
  varying vec3 vN;
  varying vec3 vView;
  varying vec2 vUv;
  const float DEG = 0.017453292519943295;
  ${NOISE}
  ${CLOUDS}
  ${REAL_CLOUDS}
  vec2 uvOf(float lat, float lon) { return vec2(fract((lon + 180.0) / 360.0), (90.0 - lat) / 180.0); }
  vec3 dirOf(float lat, float lon) { lat *= DEG; lon *= DEG; return vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon)); }
  /** 각거리 r°짜리 부드러운 얼룩 */
  float blob(vec3 n, float lat, float lon, float r) { float d = acos(clamp(dot(n, dirOf(lat, lon)), -1.0, 1.0)) / DEG; return 1.0 - smoothstep(r * 0.25, r * 1.45, d); }
  /** 실제 건조 지대(위경도°, 반지름°) — 사하라·아라비아·이란·타르·타클라마칸·고비·호주·칼라하리·나미브·북미 남서부·아타카마·파타고니아 */
  float drylands(vec3 n) {
    float a = 0.0;
    a = max(a, blob(n, 22.0, 2.0, 16.0));
    a = max(a, blob(n, 21.0, 22.0, 13.0));
    a = max(a, blob(n, 23.0, 46.0, 10.0));
    a = max(a, blob(n, 31.0, 60.0, 8.0) * 0.85);
    a = max(a, blob(n, 27.0, 71.0, 4.5) * 0.8);
    a = max(a, blob(n, 39.0, 84.0, 7.5));
    a = max(a, blob(n, 43.0, 104.0, 8.0) * 0.85);
    a = max(a, blob(n, 45.0, 60.0, 7.0) * 0.6);
    a = max(a, blob(n, -25.0, 131.0, 13.0));
    a = max(a, blob(n, -24.0, 20.0, 8.0) * 0.8);
    a = max(a, blob(n, -22.0, 15.0, 4.0));
    a = max(a, blob(n, 32.0, -112.0, 7.0) * 0.85);
    a = max(a, blob(n, -23.0, -69.5, 4.0));
    a = max(a, blob(n, -44.0, -68.0, 5.0) * 0.6);
    return a;
  }
  /** 도시 불빛: 셀마다 크기가 다른 도시 하나 + 주변 교외 점들 */
  float cityLights(vec3 n) {
    float s = 0.0;
    for (int k = 0; k < 2; k++) {
      float sc = k == 0 ? 38.0 : 110.0;
      vec3 p = n * sc;
      vec3 i = floor(p), f = fract(p);
      float best = 0.0;
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
        vec3 g = vec3(float(x), float(y), float(z));
        vec3 o = vec3(h31(i + g), h31(i + g + 7.1), h31(i + g + 13.7));
        float size = pow(h31(i + g + 3.3), 3.0);
        float d = length(g + o - f);
        best = max(best, size * exp(-d * d / (0.02 + 0.12 * size)));
      }
      s += best * (k == 0 ? 1.0 : 0.45);
    }
    return s;
  }
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(vView);
    float lat = asin(clamp(n.y, -1.0, 1.0)) / DEG;
    float lon = atan(n.x, n.z) / DEG;
    float alat = abs(lat);
    vec2 uv = uvOf(lat, lon);
    vec2 tuv = mapUv(vUv); // 실제 지도용(이음매 없는 지오메트리 uv)
    vec2 m = uHasMask > 0.5 ? texture2D(uMask, uv).rg : vec2(0.0);
    float land = smoothstep(0.35, 0.65, m.r);
    float inland = clamp(m.g * 255.0 / 20.0 / 9.0, 0.0, 1.0);
    float nz = fbm5(n * 7.0);
    vec3 alb;
    float ice = 0.0;
    float arid = 0.0;
    if (uHasDay > 0.5) {
      // NASA Blue Marble NG 12월 (지형·해저 음영 포함). 마스크가 없으면 색으로 바다 판정
      vec3 t = texture2D(uDay, tuv).rgb;
      if (uHasMask < 0.5) land = 1.0 - smoothstep(0.004, 0.03, t.b - max(t.r, t.g) * 0.9);
      // 바다는 토큰 심해색 쪽으로 살짝 — 사진 그대로보다 사이트 팔레트와 어울리게
      t = mix(t, t * 0.6 + uDeep * 0.55, (1.0 - land) * 0.35);
      alb = t * uDayGain;
    } else {
      // ── 절차적 표면 (지도를 못 불러왔을 때) ──
      // 대륙붕: 주변 0.7° 안에 육지가 얼마나 있나
      float shelf = 0.0;
      if (uHasMask > 0.5) {
        float k = 0.7 / 360.0;
        float kc = k / max(cos(lat * DEG), 0.2);
        shelf += texture2D(uMask, uv + vec2(kc, 0.0)).r + texture2D(uMask, uv - vec2(kc, 0.0)).r;
        shelf += texture2D(uMask, uv + vec2(0.0, k * 2.0)).r + texture2D(uMask, uv - vec2(0.0, k * 2.0)).r;
        shelf += texture2D(uMask, uv + vec2(kc, k * 2.0) * 0.7).r + texture2D(uMask, uv - vec2(kc, k * 2.0) * 0.7).r;
        shelf /= 6.0;
      }
      float nz2 = vnoise(n * 60.0);
      vec3 ocean = mix(uDeep, uShallow, smoothstep(0.0, 0.6, shelf) * 0.55);
      ocean *= 0.85 + 0.25 * fbm3(n * 9.0);
      // 경계를 두 크기의 노이즈로 비틀어 둥근 얼룩 티가 안 나게
      vec3 wn = normalize(n + (vec3(fbm3(n * 3.0 + 1.0), fbm3(n * 3.0 + 8.0), fbm3(n * 3.0 + 15.0)) - 0.5) * 0.32
                            + (vec3(vnoise(n * 14.0), vnoise(n * 14.0 + 4.0), vnoise(n * 14.0 + 9.0)) - 0.5) * 0.05);
      arid = drylands(wn) * (0.75 + 0.55 * inland) + (nz - 0.5) * 0.45;
      arid = clamp(arid, 0.0, 1.0);
      float mott = fbm3(n * 24.0);
      vec3 lc = mix(uForest, uSteppe, smoothstep(0.1, 0.55, arid + (mott - 0.5) * 0.35));
      lc = mix(lc, uDesert, smoothstep(0.42, 0.85, arid + (mott - 0.5) * 0.15));
      lc = mix(lc, uForest * 0.8, smoothstep(48.0, 56.0, alat) * (1.0 - smoothstep(63.0, 68.0, alat))); // 타이가
      lc = mix(lc, uTundra, smoothstep(62.0, 70.0, alat + (nz - 0.5) * 8.0));
      ice = smoothstep(73.0, 78.0, alat + (nz - 0.5) * 10.0);
      ice = max(ice, step(lat, -60.0));
      ice = max(ice, step(59.5, lat) * step(-74.0, lon) * step(lon, -11.0) * smoothstep(0.1, 0.35, inland)); // 그린란드
      lc = mix(lc, uIce, ice);
      lc *= 0.72 + 0.45 * nz + 0.18 * (mott - 0.5) + 0.1 * (nz2 - 0.5);
      alb = mix(ocean, lc, land);
    }

    // 조명
    float d = dot(n, uSun);
    float dayK = smoothstep(-0.1, 0.12, d);
    float cl = cloudAt(n, tuv, uTime);
    float shadow = cloudNear(n, normalize(n + uSun * 0.012), tuv, uTime);
    float diff = clamp(d * 1.05 + 0.03, 0.0, 1.0) * (1.0 - 0.5 * shadow);
    vec3 col = alb * diff * 1.35;
    // 바다 햇빛 반사 (구름이 덮으면 사라짐)
    vec3 h = normalize(uSun + v);
    float nh = max(dot(n, h), 0.0);
    col += uHalo * (pow(nh, 160.0) * 0.9 + pow(nh, 18.0) * 0.06) * (1.0 - land) * dayK * (1.0 - cl);
    // 대기 산란: 낮 쪽 가장자리가 푸르게, 해질녘 띠는 따뜻하게
    float mu = max(dot(n, v), 0.0);
    float fres = pow(1.0 - mu, 2.2);
    col = mix(col, uAtmo * (0.25 + 0.75 * dayK), fres * 0.6 * smoothstep(-0.25, 0.3, d));
    // 해질녘 띠: 절차적 표면에선 또렷하게, 실제 지도에선 아주 옅게(우주에서 본 명암 경계엔 빛나는 띠가 없음 — 붉은빛은 구름·대기 림 몫)
    col += uDusk * exp(-(((d + 0.01) / (uHasDay > 0.5 ? 0.035 : 0.07)) * ((d + 0.01) / (uHasDay > 0.5 ? 0.035 : 0.07)))) * (uHasDay > 0.5 ? 0.006 : 0.09);
    // 밤: 도시 불빛 — 해가 지평선 아래로 내려가며(시민 박명 → 밤) 차례로 켜짐
    float night = 1.0 - smoothstep(-0.12, 0.03, d);
    float lights;
    if (uHasNight > 0.5) {
      // NASA Black Marble 2016 (불빛 밝기만 추출) — 밝은 도심은 흰빛, 변두리는 토큰 나트륨등 색
      float L = texture2D(uNight, tuv).r;
      lights = L * L * 1.1;
      vec3 lc = mix(uCity, uHalo, smoothstep(0.35, 0.95, L));
      // 구름 아래 불빛은 흐려지고 구름이 은은히 비침
      col += lc * lights * night * (1.0 - 0.7 * cl) * 2.6;
    } else {
      // 절차적 불빛: 사람이 사는 곳(얼음·깊은 사막·극지 제외, 해안일수록 많이)
      float habit = land * (1.0 - ice) * (1.0 - 0.95 * smoothstep(0.35, 0.7, arid)) * (1.0 - smoothstep(52.0, 62.0, alat));
      habit *= mix(1.5, 0.3, smoothstep(0.0, 0.9, inland)) * smoothstep(0.3, 0.58, fbm3(n * 4.0 + 2.0) + 0.1 * (1.0 - inland));
      lights = cityLights(n) * habit;
      col += uCity * lights * night * (1.0 - 0.75 * cl) * 3.4;
    }
    // 밤 쪽: 대륙 윤곽이 은은히 읽히게 (대기광·별빛) + 바탕은 잉크색
    col += uAtmo * land * night * 0.012;
    col = max(col, uInk0 * 0.6);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

/** 구름 층 — 표면보다 살짝 위 구. 햇빛 받는 쪽 흰색, 터미네이터에서 붉게 물들고 밤엔 거의 안 보임 */
export const cloudVert = earthVert

export const cloudFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform float uTime;
  uniform vec3 uCloud, uDusk, uInk1, uCity;
  uniform sampler2D uNight;
  uniform float uHasNight;
  varying vec3 vN;
  varying vec3 vView;
  varying vec2 vUv;
  ${NOISE}
  ${CLOUDS}
  ${REAL_CLOUDS}
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(vView);
    vec2 tuv = mapUv(vUv);
    float c = cloudAt(n, tuv, uTime);
    if (c < 0.01) discard;
    float d = dot(n, uSun);
    // 해 쪽으로 살짝 옮긴 지점과 비교 → 구름 뭉치의 해 반대편이 어두움 (입체감)
    float c2 = cloudNear(n, normalize(n + uSun * 0.008), tuv, uTime);
    float self = 1.0 - 0.4 * clamp(c2 - c + 0.15, 0.0, 1.0);
    float lit = smoothstep(-0.12, 0.35, d);
    vec3 col = uCloud * lit * self * 1.15;
    // 해질녘 구름은 더하는 대신 물들임 (탁한 갈색 띠 없이 밝은 구름만 분홍·주황빛)
    col *= mix(vec3(1.0), uDusk * 1.35, exp(-(((d - 0.03) / 0.08) * ((d - 0.03) / 0.08))) * 0.7);
    float dayC = smoothstep(-0.2, 0.05, d);
    col = mix(uInk1 * 0.5, col, dayC);
    // 밤: 아래 도시 불빛이 구름 밑면을 은은히 물들임
    if (uHasNight > 0.5) {
      float L = texture2D(uNight, tuv, 2.5).r;
      col += uCity * L * L * (1.0 - smoothstep(-0.12, 0.03, d)) * 0.35;
    }
    float mu = max(dot(n, v), 0.0);
    float a = c * (0.88 - 0.25 * pow(1.0 - mu, 4.0));
    // 밤 쪽 구름은 엷게 — 아래 도시 불빛을 검은 얼룩으로 가리지 않게 (흐림은 표면 셰이더에서 불빛을 줄여 표현)
    a *= mix(0.3, 1.0, dayC);
    gl_FragColor = vec4(col * a, a);
    #include <colorspace_fragment>
  }
`

/**
 * 달 궤도 — 화면에서 일정한 굵기의 띠(리본). 아주 가는 헤어라인 위에 2°(약 3.6시간)마다 둥근 점.
 * 점은 시간에 고정(삭망월 창이 바뀌어도 제자리) · 달이 지나온 자리는 밝게 남았다가 사라지는 자국, 앞길은 옅게.
 * aT = 궤도 창 안의 시간 비율(0~1), uMoonT = 지금 달의 비율.
 */
export const orbitVert = /* glsl */ `
  attribute vec3 aPrev;
  attribute vec3 aNext;
  attribute float aSide;
  attribute float aT;
  uniform vec2 uRes;    // 그리기 버퍼 픽셀
  uniform float uHalf;  // 띠 반폭(px)
  varying float vAcross;
  varying float vT;
  void main() {
    mat4 mvp = projectionMatrix * modelViewMatrix;
    vec4 c = mvp * vec4(position, 1.0);
    vec4 a = mvp * vec4(aPrev, 1.0);
    vec4 b = mvp * vec4(aNext, 1.0);
    vec2 sa = a.xy / a.w * uRes, sb = b.xy / b.w * uRes;
    vec2 dir = sb - sa;
    dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    c.xy += nrm * aSide * uHalf / uRes * c.w;
    vAcross = aSide * uHalf;
    vT = aT;
    gl_Position = c;
  }
`

export const orbitFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uMoonT;
  uniform float uDots;     // 궤도 한 바퀴의 점 개수
  uniform float uPx;       // 기기 픽셀 비
  uniform float uOpacity;
  varying float vAcross;
  varying float vT;
  void main() {
    // 달 뒤(지나온 길)·앞(갈 길)까지의 비율
    float behind = fract(uMoonT - vT);
    float ahead = fract(vT - uMoonT);
    float wake = exp(-behind * 5.5);           // 지나온 자국: 달 바로 뒤가 가장 밝고 반 바퀴쯤에서 사라짐
    float lead = 0.07 * (1.0 - smoothstep(0.0, 0.25, ahead)) + 0.025; // 갈 길은 거의 안 보이게 (연출: 지나온 길만 남김)
    float k = max(wake, lead);
    // 달 자리 바로 근처는 비움 (원반과 겹치지 않게)
    k *= smoothstep(0.004, 0.012, min(behind, ahead));
    // 헤어라인 (0.5px, 매끈한 가장자리)
    float px = abs(vAcross);
    float hair = 1.0 - smoothstep(0.35 * uPx, 0.9 * uPx, px);
    // 점: 시간 격자 위 둥근 점 — 길이 방향 거리를 픽셀로 바꿔 원으로
    float u = vT * uDots;
    float du = max(fwidth(u), 1e-5);
    float along = abs(fract(u) - 0.5) / du;   // 점 중심까지 픽셀
    float rr = length(vec2(along, px));
    float r = (0.95 + 0.45 * wake) * uPx;
    float dotA = 1.0 - smoothstep(r - 0.7 * uPx, r + 0.7 * uPx, rr);
    // 점이 화면에서 너무 촘촘해지면(멀리) 점 대신 선으로
    float dense = smoothstep(3.0, 1.5, 1.0 / du / uPx);
    float a = max(hair * (0.22 + 0.25 * wake), mix(dotA, hair * 0.6, dense) * (0.55 + 0.45 * wake)) * k * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor * a, a);
    #include <colorspace_fragment>
  }
`
