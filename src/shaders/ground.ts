/**
 * GROUND(1인칭) 셰이더 — 실제 별(BSC5), 실제 자세의 달 구체, 지평선 산 실루엣.
 * 좌표: 로컬 (x=동, y=위, z=남). 색은 uniform(디자인 토큰)으로만 받는다.
 */

/* ───────── 별 ───────── */
/** position = J2000 단위벡터. modelMatrix = (카메라 위치 이동) × (EQJ→로컬 회전) */
export const bscVert = /* glsl */ `
  attribute float aMag;
  attribute vec3 aColor;
  attribute float aSeed;
  uniform float uPixelRatio;
  uniform float uLimit;   // 한계 등급 (하늘이 밝을수록 낮아짐)
  uniform float uZoom;    // 1 = 기본 시야, 클수록 망원
  uniform float uTime;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 dir = normalize(mat3(modelMatrix) * position);
    float alt = asin(clamp(dir.y, -1.0, 1.0));
    // 밝기 b: 1등급 = 1
    float b = pow(10.0, -0.4 * (aMag - 1.0));
    float vis = smoothstep(uLimit + 0.4, uLimit - 0.6, aMag);
    // 지평선 근처 소광: 공기량 ∝ 1/sin(alt)
    float airmass = 1.0 / max(sin(max(alt, 0.0)) + 0.025, 0.025);
    float ext = exp(-0.12 * (airmass - 1.0));
    float tw = 0.86 + 0.14 * sin(uTime * (1.7 + aSeed * 2.3) + aSeed * 40.0);
    vAlpha = clamp(0.18 + 0.9 * sqrt(b), 0.0, 1.0) * vis * ext * mix(1.0, tw, smoothstep(0.6, 0.05, alt));
    vColor = mix(vec3(1.0), aColor, 0.55);
    vec4 mv = modelViewMatrix * vec4(position * 50000.0, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w * 0.99999;
    float zoomGain = mix(1.0, 1.9, smoothstep(1.0, 12.0, uZoom));
    gl_PointSize = clamp(1.6 + 2.4 * sqrt(b), 1.4, 7.5) * zoomGain * uPixelRatio;
    if (alt < -0.02 || vAlpha < 0.004) gl_PointSize = 0.0;
  }
`

export const bscFrag = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c) * 2.0;
    // 또렷한 코어 + 짧은 빛 번짐
    float core = 1.0 - smoothstep(0.0, 0.55, r);
    float glow = pow(max(1.0 - r, 0.0), 3.0) * 0.6;
    float a = (core + glow) * vAlpha * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor * a, a);
    #include <colorspace_fragment>
  }
`

/* ───────── 달 ───────── */
/**
 * 구체 버텍스: object 좌표 = 셀레노그래픽 몸체 좌표 (x=경도 0°, y=동경 90°, z=북극).
 * modelMatrix의 회전 = moonBodyToLocal → 칭동·자전축 기울기 반영.
 */
export const moonVert = /* glsl */ `
  varying vec3 vBody;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vEast;
  varying vec3 vNorth;
  void main() {
    vBody = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * position);
    // 셀레노그래픽 동·북 접선 (월드) — 실제 지형 경사(LOLA)를 법선에 얹을 때
    vec3 e = vec3(-vBody.y, vBody.x, 0.0);
    e = length(e) > 1e-4 ? normalize(e) : vec3(0.0, 1.0, 0.0);
    vEast = normalize(mat3(modelMatrix) * e);
    vNorth = normalize(mat3(modelMatrix) * cross(vBody, e));
    vView = normalize(cameraPosition - w.xyz);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/**
 * 스타일라이즈드 달 표면 — 실제 바다(mare) 위치(셀레노그래픽 위경도, 반지름°)를 부드러운 얼룩으로,
 * 절차적 크레이터(셀룰러 노이즈)로 터미네이터 근처 요철, 티코·코페르니쿠스 광조.
 * 조명: Lommel–Seeliger(보름달이 가장자리까지 평평하게 밝은 실제 달의 반사) + 지구조.
 */
export const moonFrag = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoon;
  uniform vec3 uMare;
  uniform vec3 uEarthshineCol;
  uniform vec3 uDusk;
  uniform float uEarthshine;
  uniform float uRedden;   // 지평선 근처 붉은 기 0~1
  uniform float uOpacity;
  uniform float uDetail;   // 0 = 작게 보임(노이즈 생략), 1 = 망원
  uniform sampler2D uMap;  // NASA LRO 색 지도 (정거원통, 경도 0° 중앙)
  uniform float uHasMap;   // 0 = 지도 없음 → 절차적 표면
  uniform float uMapGain;  // 지도의 고지대 밝기 → --moon 토큰에 맞춤
  uniform sampler2D uSlope; // LOLA 고도에서 만든 동·북 경사 (rg, 0.5 = 평지)
  uniform float uHasSlope;
  uniform float uSlopeScale; // 텍스처 값 → 경사(과장 포함)
  varying vec3 vBody;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vEast;
  varying vec3 vNorth;

  const float D2R = 0.017453292;

  float hash31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 hash33(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return fract(sin(p) * 43758.5453123);
  }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }

  vec3 sel(float lat, float lon) { lat *= D2R; lon *= D2R; return vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat)); }
  /** 구면 위 원형 얼룩: 각거리(°) r 안쪽 1, 가장자리 부드럽게 */
  float blob(vec3 p, float lat, float lon, float r, float soft) {
    float d = acos(clamp(dot(p, sel(lat, lon)), -1.0, 1.0)) / D2R;
    float s = soft + r * 0.22;
    return 1.0 - smoothstep(r - s, r + s * 0.6, d);
  }

  /** 바다(어두운 현무암 평원) 0~1 — 앞면 주요 바다를 여러 겹의 얼룩으로 근사 (셀레노그래픽 위경도°, 반지름°, 진하기) */
  float maria(vec3 p, float edge) {
    float m = 0.0;
    // 폭풍의 대양 (서쪽의 넓고 불규칙한 바다)
    m = m + (blob(p, 42.0, -58.0, 7.0, edge) * 0.85) * (1.0 - m);
    m = m + (blob(p, 31.0, -55.0, 9.5, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, 20.0, -57.0, 10.0, edge)) * (1.0 - m);
    m = m + (blob(p, 10.0, -53.0, 9.0, edge)) * (1.0 - m);
    m = m + (blob(p, 0.0, -50.0, 8.5, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, -9.0, -44.0, 7.0, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, 22.0, -42.0, 6.5, edge) * 0.85) * (1.0 - m);
    m = m + (blob(p, 12.0, -41.0, 6.0, edge) * 0.8) * (1.0 - m);
    m = max(m, blob(p, 54.0, -56.0, 4.5, edge) * 0.75); // 이슬의 만
    // 비의 바다 (아펜니노 산맥이 남동쪽을 날카롭게 막음) · 무지개 만
    m = m + (blob(p, 35.0, -17.0, 13.0, edge)) * (1.0 - m);
    m = m + (blob(p, 40.0, -9.0, 8.5, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, 29.0, -26.0, 8.0, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, 26.0, -9.0, 6.0, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, 44.5, -31.5, 4.5, edge) * 0.9) * (1.0 - m);
    // 맑음 · 꿈의 호수 · 고요 · 위기 · 풍요 · 감로
    m = m + (blob(p, 28.0, 17.5, 9.5, edge) * 0.92) * (1.0 - m);
    m = m + (blob(p, 38.0, 29.0, 5.0, edge) * 0.7) * (1.0 - m);
    m = m + (blob(p, 8.0, 30.0, 8.5, edge)) * (1.0 - m);
    m = m + (blob(p, 3.0, 36.0, 6.5, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, 14.0, 26.0, 5.5, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, 12.0, 37.0, 4.5, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, 17.0, 57.0, 6.5, edge) * 1.05) * (1.0 - m);
    m = m + (blob(p, 16.0, 62.0, 5.0, edge) * 1.05) * (1.0 - m);
    m = m + (blob(p, -4.0, 50.0, 6.5, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, -11.0, 52.0, 5.5, edge) * 0.9) * (1.0 - m);
    m = m + (blob(p, 1.0, 55.0, 4.0, edge) * 0.85) * (1.0 - m);
    m = m + (blob(p, -15.0, 35.0, 4.8, edge) * 0.95) * (1.0 - m);
    // 구름 · 습기 · 지식 · 섬 · 증기 · 중앙만 · 들끓는 만
    m = m + (blob(p, -19.0, -15.0, 7.5, edge) * 0.8) * (1.0 - m);
    m = m + (blob(p, -25.0, -20.0, 5.5, edge) * 0.75) * (1.0 - m);
    m = m + (blob(p, -24.0, -38.5, 5.5, edge) * 0.95) * (1.0 - m);
    m = m + (blob(p, -10.0, -23.0, 4.5, edge) * 0.8) * (1.0 - m);
    m = m + (blob(p, 7.0, -29.0, 5.0, edge) * 0.75) * (1.0 - m);
    m = m + (blob(p, 13.0, 3.5, 3.8, edge) * 0.8) * (1.0 - m);
    m = m + (blob(p, 2.5, 1.5, 2.6, edge) * 0.7) * (1.0 - m);
    m = m + (blob(p, 11.0, -9.0, 3.5, edge) * 0.75) * (1.0 - m);
    // 추위의 바다 (북쪽 가는 띠)
    for (int i = 0; i < 7; i++) m = m + (blob(p, 56.0 + sin(float(i)) * 1.5, -45.0 + float(i) * 14.0, 3.6, edge) * 0.78) * (1.0 - m);
    // 가장자리·뒷면
    m = m + (blob(p, 1.0, 87.0, 4.5, edge) * 0.75) * (1.0 - m);
    m = m + (blob(p, 13.0, 86.0, 3.5, edge) * 0.75) * (1.0 - m);
    m = m + (blob(p, -46.0, 91.0, 6.0, edge) * 0.55) * (1.0 - m);
    m = m + (blob(p, 27.0, 147.0, 3.5, edge) * 0.75) * (1.0 - m);
    m = m + (blob(p, -19.0, -93.0, 3.0, edge) * 0.75) * (1.0 - m);
    m = max(m, blob(p, -5.2, -68.6, 2.4, edge * 0.5) * 0.95); // 그리말디
    m = max(m, blob(p, 51.6, -9.4, 1.4, edge * 0.2) * 0.9);   // 플라톤
    return clamp(m, 0.0, 1.0);
  }

  /** 크레이터 높이장 (셀룰러) — 그릇 + 테두리 */
  float craters(vec3 p, float scale, float density) {
    vec3 q = p * scale;
    vec3 i = floor(q);
    float h = 0.0;
    for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
    for (int z = -1; z <= 1; z++) {
      vec3 c = i + vec3(x, y, z);
      vec3 r = hash33(c);
      if (r.z > density) continue;
      vec3 o = c + 0.5 + (r - 0.5) * 0.7;
      float rad = 0.12 + 0.38 * r.x * r.x * r.x; // 작은 크레이터가 훨씬 많게
      float d = length(q - o) / rad;
      if (d < 1.35) {
        float bowl = (d * d - 1.0) * 0.6;
        float rim = exp(-(((d - 1.0) * 4.0) * ((d - 1.0) * 4.0))) * 0.35;
        h += (d < 1.0 ? bowl : 0.0) + rim;
      }
    }
    return h;
  }

  /** 밝은 광조 크레이터 — 중심에서 방사상으로 뻗는 줄무늬 */
  float rays(vec3 p, vec3 c, float len, float seed) {
    float d = acos(clamp(dot(p, c), -1.0, 1.0)) / D2R;
    if (d > len) return 0.0;
    vec3 t = normalize(cross(c, vec3(0.0, 0.0, 1.0)));
    vec3 b = cross(c, t);
    vec3 v = p - c * dot(p, c);
    float a = atan(dot(v, b), dot(v, t));
    float s = pow(noise(vec3(a * 6.0, seed, 0.0)), 3.0) * 1.6 + pow(noise(vec3(a * 23.0, seed + 7.0, 1.0)), 5.0);
    return s * pow(1.0 - d / len, 1.6);
  }

  void main() {
    vec3 p = normalize(vBody);
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    // 지평선 아래는 땅에 가려짐 (평평한 지면 레이어는 깊이를 안 쓰므로 여기서 직접 자름)
    float elev = -v.y; // 카메라에서 본 이 조각의 고도 성분 (+ = 지평선 위)
    float aaH = fwidth(elev) * 1.5;
    float horizonCut = smoothstep(-aaH, aaH, elev);
    if (horizonCut <= 0.0) discard;

    // 크레이터 높이장 (망원일 때만) — 알베도(밝은 테두리·어두운 바닥)와 요철 둘 다에 씀
    float h = 0.0;
    if (uDetail > 0.01) h = craters(p, 22.0, 0.55) * 0.7 + craters(p, 48.0, 0.35) * 0.3;

    vec3 alb;
    float m = 0.0;
    float lon = atan(p.y, p.x);
    float lat = asin(clamp(p.z, -1.0, 1.0));
    vec2 uv = vec2(0.5 + lon / 6.2831853, 0.5 + lat / 3.14159265);
    if (uHasMap > 0.5) {
      // 실제 달 지도: 셀레노그래픽 경도(동+)·위도 → UV
      vec3 t = texture2D(uMap, uv).rgb;
      alb = t * uMoon * uMapGain;
      // 요철은 지도에 이미 있는 크레이터와 겹치므로 바다에서 약하게: 어두운 곳 ≈ 바다
      m = 1.0 - smoothstep(0.25, 0.42, dot(t, vec3(0.333)));
    } else {
      // 알베도
      // 해안선을 불규칙하게: 위치를 두 크기의 노이즈로 비틀고, 가장자리 폭도 흔든다 (둥근 얼룩 티가 안 나게)
      vec3 wp = p + (vec3(fbm(p * 3.0 + 3.0), fbm(p * 3.0 + 17.0), fbm(p * 3.0 + 29.0)) - 0.5) * 0.2;
      wp += (vec3(noise(p * 14.0 + 1.0), noise(p * 14.0 + 9.0), noise(p * 14.0 + 21.0)) - 0.5) * 0.04;
      m = maria(normalize(wp), 3.0 + (fbm(p * 9.0) - 0.5) * 2.4);
      float mott = fbm(p * 11.0 + 5.0);
      m *= 0.66 + 0.46 * mott; // 바다 안의 농담 (용암류마다 다른 현무암)
      float hv = fbm(p * 5.0 + 11.0);
      float tex = fbm(p * 22.0) - 0.5;
      float fine = noise(p * 90.0) - 0.5;
      vec3 high = uMoon * (0.82 + 0.16 * hv + tex * 0.2 + fine * 0.06);
      vec3 mare = uMare * (0.9 + tex * 0.16 + (mott - 0.5) * 0.22);
      alb = mix(high, mare, smoothstep(0.02, 1.0, m) * 0.92);
      // 작은 신선한 크레이터 반점 (고지대에 많고 바다엔 드물게)
      float spots = smoothstep(0.74, 0.95, noise(p * 60.0)) * 0.13 + smoothstep(0.8, 0.97, noise(p * 150.0 + 4.0)) * 0.1;
      alb += uMoon * spots * (1.0 - 0.6 * m);
      alb *= 1.0 + clamp(h, -0.6, 0.4) * 0.16 * uDetail;
      // 광조와 밝은 크레이터
      float ry = rays(p, sel(-43.3, -11.2), 38.0, 1.0) * 0.55 + rays(p, sel(9.6, -20.1), 16.0, 3.0) * 0.35 + rays(p, sel(8.1, -38.0), 9.0, 5.0) * 0.25;
      alb += uMoon * ry * 0.22;
      alb += uMoon * (blob(p, -43.3, -11.2, 1.2, 0.4) * 0.35 + blob(p, 9.6, -20.1, 1.3, 0.4) * 0.22 + blob(p, 23.7, -47.4, 0.6, 0.3) * 0.5);

    }

    // Lommel–Seeliger: mu0/(mu0+mu) — 보름달이 원반 끝까지 고르게 밝음 (기하 법선 기준)
    vec3 ng = n;
    float mu0 = dot(ng, uSunDir);
    float mu = max(dot(ng, v), 0.05);
    float ls = mu0 > 0.0 ? 2.0 * mu0 / (mu0 + mu) : 0.0;
    float lit = clamp(mix(ls, max(mu0, 0.0) * 1.15, 0.25), 0.0, 1.25);
    lit *= smoothstep(-0.015, 0.04, mu0 + 0.02);
    // 크레이터 요철: 화면 공간 미분 범프 → 기하 조명에 곱하는 명암 (터미네이터 근처에서 가장 도드라짐)
    // 실제 지형(LOLA): 경사로 기운 법선 → 터미네이터 근처 산맥·크레이터 벽의 그림자
    if (uHasSlope > 0.5) {
      vec2 sl = (texture2D(uSlope, uv).rg - 0.5) * uSlopeScale;
      vec3 nt = normalize(ng - (sl.x * normalize(vEast) + sl.y * normalize(vNorth)));
      float rel = dot(nt, uSunDir) - mu0;
      float grazingT = 1.0 - smoothstep(0.02, 0.6, mu0);
      float w = smoothstep(0.0, 0.4, uDetail + 0.15);
      lit *= clamp(1.0 + rel * (0.5 + 3.0 * grazingT) / (mu0 + 0.25) * w * smoothstep(0.05, 0.3, mu), 0.25, 1.4);
      // 산꼭대기가 밤 쪽에서도 먼저 햇빛을 받음 (터미네이터 너머 밝은 점)
      lit += max(dot(nt, uSunDir), 0.0) * (1.0 - smoothstep(-0.06, 0.02, mu0)) * step(mu0, 0.0) * 0.8 * w;
      h *= 0.35; // 절차적 크레이터는 실제 지형 위 잔디테일로만
    }
    if (uDetail > 0.01) {
      h *= mix(1.0, 0.4, m);
      vec3 dpx = dFdx(vNormal), dpy = dFdy(vNormal);
      float dhx = dFdx(h), dhy = dFdy(h);
      vec3 r1 = cross(dpy, ng), r2 = cross(ng, dpx);
      float det = dot(dpx, r1);
      vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
      vec3 nb = normalize(abs(det) * ng - grad * 0.007);
      float relief = dot(nb, uSunDir) - mu0;
      // 해가 낮게 비추는 곳(터미네이터)에서만 요철이 살아나고, 정면광(보름)에선 거의 사라짐
      float grazing = 1.0 - smoothstep(0.05, 0.55, mu0);
      lit *= clamp(1.0 + relief * (0.35 + 2.6 * grazing) / (mu0 + 0.3) * uDetail * smoothstep(0.1, 0.35, mu), 0.5, 1.3);
    }
    vec3 col = alb * lit;
    // 지구조: 어두운 면에 지구에서 반사된 빛 (그믐·초승 무렵 가장 셈)
    float es = uEarthshine * (1.0 - smoothstep(-0.05, 0.08, mu0));
    col += uEarthshineCol * alb * es * (0.6 + 0.4 * mu);
    // 지평선 근처: 붉고 어둡게
    col = mix(col, col * uDusk * 1.25, uRedden);
    // 원반 가장자리 안티에일리어싱
    float rim = smoothstep(0.0, 0.1, dot(normalize(vNormal), v));
    gl_FragColor = vec4(col, uOpacity * rim * horizonCut);
    #include <colorspace_fragment>
  }
`

/* ───────── 지평선 산 실루엣 ───────── */
/** position = (방위 rad, 위/아래 0|1, 0). aAngle = 그 방위의 능선 앙각(rad). 카메라를 따라다니는 원통 띠 */
export const ridgeVert = /* glsl */ `
  attribute float aAngle;
  uniform float uBottom;
  uniform float uRadius;
  varying float vTop;
  varying float vAz;
  varying float vAngle;
  varying float vRidge;
  void main() {
    float az = position.x;
    vRidge = aAngle;
    float e = position.y > 0.5 ? max(aAngle, uBottom) : uBottom;
    vTop = position.y;
    vAz = az;
    vAngle = e;
    vec3 d = vec3(sin(az) * cos(e), sin(e), -cos(az) * cos(e)) * uRadius;
    vec4 w = modelMatrix * vec4(d, 1.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

export const ridgeFrag = /* glsl */ `
  uniform vec3 uNear;
  uniform vec3 uFar;
  uniform vec3 uLine;
  uniform vec3 uHalo;
  uniform float uK;        // 0 = 가까운 층, 1 = 가장 먼 층
  uniform float uMoonAz;   // rad
  uniform float uMoonLight;
  uniform float uOpacity;
  uniform float uDay;
  varying float vTop;
  varying float vAz;
  varying float vAngle;
  varying float vRidge;
  float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
  float h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float n2(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    // 가까운 층일수록 나무가 크게 보임 → 질감 주파수 낮게
    float freq = mix(2600.0, 9000.0, uK);
    // 능선의 나무 실루엣: 능선 바로 아래 띠에서 수관 크기 잡음만큼 깎는다
    float below = vRidge - vAngle;
    float crowns = n1(vAz * freq) * 0.6 + n1(vAz * freq * 2.7) * 0.4;
    float treeH = mix(0.0016, 0.0004, uK) * (1.0 - 0.5 * uK);
    float cut = (1.0 - crowns) * treeH;
    float aa = fwidth(below) * 1.2;
    float alpha = smoothstep(cut - aa, cut + aa, below);
    if (alpha < 0.01) discard;
    vec3 col = mix(uNear, uFar, uK);
    // 숲 질감: 수관 얼룩 (낮에 강하고, 먼 층은 대기에 묻힘)
    vec2 q = vec2(vAz * freq, vAngle * freq * 1.3);
    float canopy = n2(q) * 0.55 + n2(q * 2.3) * 0.3 + n2(q * 5.1) * 0.15;
    col *= 1.0 + (canopy - 0.5) * mix(0.55, 0.12, uK) * (0.25 + 0.75 * uDay);
    // 골짜기(능선 아래쪽 깊은 곳)는 안개가 끼어 밝게 — 대기 원근
    col = mix(col, uFar, clamp(below * 18.0, 0.0, 0.35) * (1.0 - uK) * uDay);
    col = mix(col, uFar, vTop * 0.12 * (0.4 + uK));
    // 능선 윤곽선 (헤어라인) — 밤에만 또렷하게
    float line = 1.0 - smoothstep(0.0, aa * 1.6, below - cut);
    float dAz = abs(mod(vAz - uMoonAz + 3.14159265, 6.2831853) - 3.14159265);
    float moonRim = exp(-dAz * dAz * 18.0) * uMoonLight;
    col = mix(col, uLine, line * (0.28 + 0.2 * (1.0 - uK)) * (1.0 - 0.8 * uDay));
    col += uHalo * line * moonRim * 0.5;
    gl_FragColor = vec4(col, uOpacity * alpha);
    #include <colorspace_fragment>
  }
`

/**
 * 유성 — 하늘 구(반지름 50 km, 별과 같은 먼 깊이) 위에 그린 띠. CPU가 꼬리→머리 호를 따라 꼭짓점 방향을 만든다.
 * uv.x: 0 = 꼬리 · 1 = 머리, uv.y: −1~1 폭. uTrain = 1이면 지나간 자리에 남는 옅은 흔적(유성흔)만.
 */
export const meteorSkyVert = /* glsl */ `
  varying vec2 vUv;
  varying float vAlt;
  void main() {
    vUv = uv;
    vec3 dir = normalize(position);
    vAlt = dir.y;
    vec4 mv = modelViewMatrix * vec4(dir * 50000.0, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w * 0.99999;
  }
`

export const meteorSkyFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uHead;   // 머리 밝기 (밝은 유성일수록 큼, 1 넘으면 블룸)
  uniform float uTrain;
  varying vec2 vUv;
  varying float vAlt;
  void main() {
    float v = abs(vUv.y);
    float u = vUv.x;
    // 꼬리: 머리 쪽으로 갈수록 밝고, 가운데 가는 심
    float tail = pow(u, 2.2) * exp(-v * v * 9.0);
    float head = exp(-pow((1.0 - u) * 14.0, 2.0)) * exp(-v * v * 3.0) * uHead;
    float train = (1.0 - abs(u * 2.0 - 1.0)) * exp(-v * v * 2.0) * 0.35;
    float a = mix(tail + head, train, uTrain) * uAlpha;
    // 지평선 근처는 공기에 묻힘
    a *= smoothstep(0.0, 0.06, vAlt);
    gl_FragColor = vec4(uColor * a, 1.0);
    #include <colorspace_fragment>
  }
`
