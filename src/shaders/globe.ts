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
  void main() {
    vN = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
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
  ${LATLON}

  float gridLine(float a, float stepRad) {
    float g = abs(fract(a / stepRad + 0.5) - 0.5) * stepRad;
    float w = fwidth(a);
    return 1.0 - smoothstep(0.0, w * 1.2, g);
  }

  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vWorld);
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
    vFacing = dot(n, normalize(cameraPosition - w.xyz));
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
  void main() {
    vN = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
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
    float facing = dot(n, normalize(cameraPosition - vWorld));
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
  varying vec3 vP;
  void main() {
    vN = normalize(mat3(modelMatrix) * normal);
    vP = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const moonFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uMoon;
  uniform vec3 uInk1;
  varying vec3 vN;
  varying vec3 vP;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i), n100 = hash(i + vec3(1,0,0)), n010 = hash(i + vec3(0,1,0)), n110 = hash(i + vec3(1,1,0));
    float n001 = hash(i + vec3(0,0,1)), n101 = hash(i + vec3(1,0,1)), n011 = hash(i + vec3(0,1,1)), n111 = hash(i + vec3(1,1,1));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
  }

  void main() {
    vec3 n = normalize(vN);
    float d = dot(n, uSun);
    float lit = smoothstep(-0.03, 0.08, d) * (0.35 + 0.65 * max(d, 0.0));
    // 바다(maria) 느낌의 저주파 얼룩
    vec3 q = normalize(vP) * 2.2;
    float m = noise(q) * 0.6 + noise(q * 2.3) * 0.4;
    float maria = smoothstep(0.45, 0.72, m);
    vec3 surf = uMoon * (1.0 - maria * 0.28);
    vec3 col = mix(uInk1 * 1.4, surf, lit);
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

export const starsVert = /* glsl */ `
  attribute float aSize;
  attribute float aTint;
  uniform float uPixelRatio;
  varying float vTint;
  varying float vSize;
  void main() {
    vTint = aTint;
    vSize = aSize;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixelRatio;
  }
`

export const starsFrag = /* glsl */ `
  uniform vec3 uMoon;
  uniform vec3 uCool;
  varying float vTint;
  varying float vSize;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = pow(clamp(1.0 - r, 0.0, 1.0), 2.2);
    vec3 col = mix(uMoon, uCool, vTint);
    a *= clamp(vSize / 2.2, 0.25, 0.9);
    gl_FragColor = vec4(col * a, a);
    #include <colorspace_fragment>
  }
`
