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
    float f = 1.0 - exp(-((uFogDensity * d) * (uFogDensity * d)));
    vec3 o = mix(col, uFogColor, clamp(f, 0.0, 1.0));
    // 안전망: 어떤 계산이든 NaN·Inf가 나오면 블룸이 화면 전체로 번져 하얗게 깜빡임 → 안개색으로
    o = (any(isnan(o)) || any(isinf(o))) ? uFogColor : o;
    return min(max(o, vec3(0.0)), vec3(16.0)); // isnan이 최적화로 빠지는 GPU도 있어 min/max로 한 번 더 (대부분 NaN → 0)
  }
`

/**
 * 눈높이 '겹 실루엣' 톤 (일러스트 하늘 화면) — 질감 대신 거리에 따라 단색 겹: 가까울수록 짙은 잉크, 멀수록 지평선 하늘색에 녹음.
 * 6단 계단 + 부드러운 경계 → 판화·일러스트 같은 원근. 밤엔 잉크, 낮엔 하늘빛 슬레이트, 해질녘엔 노을빛이 먼 겹부터 물듦.
 */
const SIL = /* glsl */ `
  float silK(float dist) {
    float k = clamp(log2(max(dist, 1.0) / 18.0) / 7.8, 0.0, 1.0); // 18m … 4km
    float q = floor(k * 6.0);
    float f = fract(k * 6.0);
    return (q + smoothstep(0.3, 0.7, f)) / 6.0;
  }
  uniform vec3 uSilNear;
  vec3 silTone(float dist, vec3 ink0, vec3 ink1, float day) {
    float k = silK(dist);
    // 가까운 겹 = 태양 고도별 색(낮 슬레이트·박명 자두빛·밤 잉크, SIL_KEYS) → 멀수록 지평선 하늘색
    vec3 nearC = uSilNear;
    // 가장 먼 겹도 하늘과 구분되게 가까운 색을 조금 남김 (먼 산·스카이라인이 하늘에 녹아 사라지지 않게)
    vec3 farC = mix(uFogColor * mix(1.0, 0.94, day), nearC, 0.3);
    return mix(nearC, farC, pow(k, 1.6));
  }
`

/** 평면 레이어 공통 버텍스 (position = [x, z] → y 고정) */
export const flatVert = /* glsl */ `
  attribute float aRank;
  attribute vec2 aUV;
  uniform float uY;
  varying vec3 vWorld;
  varying float vRank;
  varying vec2 vUV;
  void main() {
    vRank = aRank;
    vUV = aUV;
    vec4 w = modelMatrix * vec4(position.x, uY, position.y, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/**
 * 상세도 층(z14 ⊂ z13 ⊂ z12) 사이를 띠(uFeather m)로 크로스페이드 — 경계가 사각형으로 끊겨 보이지 않게.
 * uOwn = 이 층이 덮는 사각형(밖으로 갈수록 사라짐), uInner = 더 상세한 층의 사각형(안으로 갈수록 사라짐).
 * 사각형 비활성: min > max.
 */
const MASK = /* glsl */ `
  uniform vec4 uInner; // minX, minZ, maxX, maxZ
  uniform vec4 uOwn;
  uniform float uFeather;
  float rectIn(vec4 r, vec2 p) { return min(min(p.x - r.x, r.z - p.x), min(p.y - r.y, r.w - p.y)); }
  float layerMask(vec3 w) {
    float k = 1.0;
    if (uOwn.x < uOwn.z) k *= smoothstep(0.0, uFeather, rectIn(uOwn, w.xz));
    if (uInner.x < uInner.z) k *= 1.0 - smoothstep(0.0, uFeather, rectIn(uInner, w.xz));
    if (k <= 0.002) discard;
    return k;
  }
`

/** 눈높이 재질 공통 — 카메라가 낮을수록(eye→1) 지도 표현에서 실제 재질(아스팔트·풀·숲·포장)로 */

/** 해 그림자: 빛 방향 직교 카메라로 건물·나무의 "해 쪽 거리"(dot(p, dir)+1e4)를 그려 둔 맵과 비교. 3×3 PCF */
const SHADOW = /* glsl */ `
  uniform sampler2D uShadowMap;
  uniform mat4 uShadowMat;
  uniform vec3 uShadowDir;
  uniform float uShadowOn;
  float sunShadow(vec3 wp, vec3 n) {
    if (uShadowOn < 0.01) return 1.0;
    vec3 p = wp + n * 0.25;
    vec4 c = uShadowMat * vec4(p, 1.0);
    vec2 uv = c.xy * 0.5 + 0.5;
    vec2 edge = min(uv, 1.0 - uv);
    float fadeOut = smoothstep(0.0, 0.08, min(edge.x, edge.y));
    if (fadeOut <= 0.0) return 1.0;
    float me = dot(p, uShadowDir) + 10000.0;
    vec2 sz = vec2(textureSize(uShadowMap, 0));
    // 쌍선형 PCF: 4×4 텍셀 비교 결과를 소수 위치로 보간 → 계단 없는 부드러운 가장자리
    vec2 st = uv * sz - 0.5;
    vec2 b = floor(st);
    vec2 f = fract(st);
    float lit = 0.0;
    float row[4];
    for (int j = 0; j < 4; j++) {
      float c[4];
      for (int i = 0; i < 4; i++) {
        float occ = texture2D(uShadowMap, (b + vec2(float(i) - 1.0, float(j) - 1.0) + 0.5) / sz).r;
        c[i] = (occ < 1.0 || occ <= me + 0.5) ? 1.0 : 0.0;
      }
      row[j] = (c[0] * (1.0 - f.x) + c[1] + c[2] + c[3] * f.x) / 3.0;
    }
    lit = (row[0] * (1.0 - f.y) + row[1] + row[2] + row[3] * f.y) / 3.0;
    return mix(1.0, lit, fadeOut * uShadowOn);
  }
  /** 지면용: 그늘은 어둡고 하늘빛(푸른) — 해가 낮을수록 약하게 */
  vec3 shadeTint(vec3 wp) {
    float sh = sunShadow(wp, vec3(0.0, 1.0, 0.0));
    float k = smoothstep(0.0, 0.15, uShadowDir.y);
    return mix(vec3(1.0), vec3(0.5, 0.56, 0.68), (1.0 - sh) * k);
  }
`

/** 그림자 패스 — 색 = 해 쪽 거리 */
export const shadowBuildingFrag = /* glsl */ `
  uniform vec3 uShadowDir;
  varying vec3 vWorld;
  varying float vOwn;
  void main() {
    if (vOwn < 0.01) discard;
    gl_FragColor = vec4(dot(vWorld, uShadowDir) + 10000.0, 0.0, 0.0, 1.0);
  }
`
/** 잎 카드 무늬 — 카드(uv 0~1) 안에 엇갈린 3×3 칸마다 길쭉한 잎 하나, 카드 가장자리는 둥글게. far → 둥근 덩어리로 (멀리서 지글거림 방지) */
const LEAF = /* glsl */ `
  vec2 leafH2(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }
  float leafMask(vec2 uv, float r, float far) {
    vec2 c = uv - 0.5;
    float disc = 1.0 - smoothstep(0.34, 0.5, length(c));
    if (far > 0.99) return disc * 1.15; // 먼 나무는 잎 무늬 계산 생략 (성능)
    vec2 g = uv * 4.2 + r * 23.0;
    vec2 b = floor(g);
    float aa = max(fwidth(g.x), fwidth(g.y)) * 0.9 + 0.02;
    float m = 0.0;
    for (int j = -1; j <= 1; j++)
      for (int i = -1; i <= 1; i++) {
        vec2 id = b + vec2(float(i), float(j));
        vec2 h = leafH2(id);
        vec2 d = g - (id + 0.2 + 0.6 * h);
        float a = h.x * 6.2832;
        d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
        float e = length(d * vec2(1.0, 1.7));
        m = max(m, 1.0 - smoothstep(0.64 - aa, 0.64 + aa, e));
      }
    return mix(m * disc, disc * 1.15, far);
  }
`

export const shadowTreeFrag = /* glsl */ `
  uniform vec3 uShadowDir;
  varying vec3 vWorld;
  varying float vPart;
  varying vec4 vLeaf;
  ${LEAF}
  void main() {
    // 잎 사이로 빛이 새는 얼룩 그림자
    if (vPart > 0.5 && leafMask(vLeaf.xy, vLeaf.z, 0.35) < 0.5) discard;
    gl_FragColor = vec4(dot(vWorld, uShadowDir) + 10000.0, 0.0, 0.0, 1.0);
  }
`

/** 지면 차폐(AO) 패스 — 위에서 내려다본 건물(1)·나무 수관(0.55)·줄기(1) 점유 맵. 지면이 이걸 흐리게 읽어 벽 밑·나무 밑을 어둡게 */
export const aoBuildingFrag = /* glsl */ `
  varying float vOwn;
  void main() {
    if (vOwn < 0.01) discard;
    gl_FragColor = vec4(1.0);
  }
`
export const aoTreeFrag = /* glsl */ `
  varying float vPart;
  varying vec4 vLeaf;
  ${LEAF}
  void main() {
    if (vPart > 0.5 && leafMask(vLeaf.xy, vLeaf.z, 1.0) < 0.5) discard;
    gl_FragColor = vec4(vPart > 0.5 ? 0.5 : 1.0);
  }
`

const EYE = /* glsl */ `
  ${SHADOW}
  uniform sampler2D uAoMap;
  uniform mat4 uAoMat;
  uniform float uAoOn;
  /** 지면 차폐: 점유 맵을 반경 약 1.2·3m 두 고리로 읽어 평균 → 벽 밑·나무 밑이 부드럽게 어두워짐 */
  float groundAO(vec3 wp) {
    if (uAoOn < 0.01) return 1.0;
    vec4 c = uAoMat * vec4(wp, 1.0);
    vec2 uv = c.xy * 0.5 + 0.5;
    vec2 edge = min(uv, 1.0 - uv);
    float fade = smoothstep(0.0, 0.12, min(edge.x, edge.y));
    if (fade <= 0.0) return 1.0;
    vec2 tx = 1.0 / vec2(textureSize(uAoMap, 0));
    float o = texture2D(uAoMap, uv).r * 0.2;
    o += (texture2D(uAoMap, uv + vec2(2.0, 0.0) * tx).r + texture2D(uAoMap, uv - vec2(2.0, 0.0) * tx).r
        + texture2D(uAoMap, uv + vec2(0.0, 2.0) * tx).r + texture2D(uAoMap, uv - vec2(0.0, 2.0) * tx).r) * 0.1;
    o += (texture2D(uAoMap, uv + vec2(3.5, 3.5) * tx).r + texture2D(uAoMap, uv - vec2(3.5, 3.5) * tx).r
        + texture2D(uAoMap, uv + vec2(3.5, -3.5) * tx).r + texture2D(uAoMap, uv - vec2(3.5, -3.5) * tx).r) * 0.1;
    return 1.0 - 0.5 * clamp(o, 0.0, 1.0) * fade * uAoOn;
  }
  float eyeK() { return 1.0 - smoothstep(25.0, 700.0, cameraPosition.y); }
  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  // 지면 밝기: 낮은 하늘빛, 밤은 달빛 + 도시 잔광
  float groundLight(float day, float moonL) { return mix(0.09 + 0.2 * moonL, 0.95, day); }
  // 멀어지면 무늬를 평균으로 (모아레 방지)
  float detailFade(vec2 p, float scale) { return 1.0 - smoothstep(0.25, 0.8, length(fwidth(p * scale))); }
`

export const groundFrag = /* glsl */ `
  uniform vec3 uInk0;
  uniform vec3 uInk1;
  uniform vec3 uCool;
  uniform vec3 uPaving;
  uniform float uDay;
  uniform float uMoonLight;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  ${SIL}
  ${EYE}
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
    // 눈높이: 따뜻한 회색 포장·흙 (블록 단위 얼룩 + 잔무늬)
    float e = eyeK();
    if (e > 0.001) {
      vec2 p = vWorld.xz;
      float blot = vn(p * 0.02) * 0.6 + vn(p * 0.11) * 0.4;
      float fine = mix(0.5, vn(p * 1.7) * 0.6 + vn(p * 6.3) * 0.4, detailFade(p, 6.3));
      // 보도블록: 30×60cm 엇갈림 쌓기 — 줄눈은 어둡고, 블록마다 색이 조금씩 다름
      vec2 bq = p / vec2(0.6, 0.3);
      bq.x += 0.5 * mod(floor(bq.y), 2.0);
      vec2 bf = abs(fract(bq) - 0.5);
      vec2 bw = fwidth(bq) * 1.2 + 0.03;
      float joint = max(smoothstep(0.5 - bw.x - 0.03, 0.5 - bw.x * 0.2, bf.x), smoothstep(0.5 - bw.y - 0.06, 0.5 - bw.y * 0.2, bf.y));
      float brick = h21(floor(bq));
      float bk = detailFade(p, 3.3);
      vec3 pav = uPaving * (0.78 + 0.2 * blot + 0.12 * (fine - 0.5));
      pav *= mix(1.0, (0.9 + 0.16 * brick) * (1.0 - 0.32 * joint), bk);
      // 눈높이: 질감 대신 겹 실루엣 땅 (가까이는 짙고 멀리 지평선 쪽으로 밝아짐) + 은은한 그늘
      float gd = length(vWorld.xz - cameraPosition.xz);
      vec3 sil = silTone(gd, uInk0, uInk1, uDay) * 0.78 * mix(vec3(1.0), shadeTint(vWorld), 0.5) * mix(1.0, groundAO(vWorld), 0.6);
      col = mix(col, sil, e);
    }
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }
`

export const waterFrag = /* glsl */ `
  uniform vec3 uInk0;
  uniform vec3 uInk2;
  uniform vec3 uCool;
  uniform vec3 uHalo;
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform float uMoonLight; // 달 밝기 × 지평선 위
  uniform float uDay;
  uniform float uTime;
  varying vec3 vWorld;
  varying float vRank;
  ${FOG}
  ${MASK}
  ${EYE}
  void main() {
    float lm = layerMask(vWorld);
    vec3 col = mix(uInk0, uInk2, 0.42);
    // 잔물결로 흔들린 법선 → 달빛 반사 (물비늘)
    vec2 p = vWorld.xz * 0.06;
    float n1 = vn(p + vec2(uTime * 0.05, 0.0));
    float n2 = vn(p * 2.7 - vec2(0.0, uTime * 0.07));
    vec3 nrm = normalize(vec3((n1 - 0.5) * 0.35, 1.0, (n2 - 0.5) * 0.35));
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 r = reflect(-v, nrm);
    // 낮: 하늘을 비추는 푸른 물 (비스듬할수록 밝게, 프레넬)
    float fres = pow(1.0 - max(v.y, 0.0), 3.0);
    vec3 dayWater = mix(uInk2 * 1.6, uCool * 0.95, 0.35 + 0.5 * fres);
    col = mix(col, dayWater, uDay * mix(0.5, 1.0, eyeK()));
    float spec = pow(max(dot(r, uMoonDir), 0.0), 180.0) * uMoonLight;
    col += uHalo * spec * 1.6;
    col += uHalo * pow(max(dot(r, uSunDir), 0.0), 220.0) * uDay * 2.0;
    gl_FragColor = vec4(fog(col, vWorld), lm);
    #include <colorspace_fragment>
  }
`

export const greenFrag = /* glsl */ `
  uniform vec3 uInk0;
  uniform vec3 uInk1;
  uniform vec3 uCool;
  uniform vec3 uGrass;
  uniform vec3 uForest;
  uniform vec3 uField;
  uniform float uDay;
  uniform float uMoonLight;
  varying vec3 vWorld;
  varying float vRank; // 0 풀·공원 · 1 숲 · 2 밭 · 3 습지
  ${FOG}
  ${SIL}
  ${MASK}
  ${EYE}
  void main() {
    float lm = layerMask(vWorld);
    // 지도: 도트 해치 (DESIGN §4: 도트가 공통 모티프) — 행마다 반 칸 엇갈림, 숲은 촘촘히
    float s = vRank > 0.5 && vRank < 1.5 ? 11.0 : 16.0;
    vec2 q = vWorld.xz / s;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 c = (fract(q) - 0.5) * s;
    float r = length(c);
    float aa = fwidth(r);
    float dotA = 1.0 - smoothstep(2.0 - aa, 2.0 + aa, r);
    float far = smoothstep(0.6, 1.6, fwidth(vWorld.x));
    float a = mix(dotA * 0.55, 0.12, far) + 0.05;
    // 지도에서도 종류별로 살짝 다른 색 (풀 = 연두빛, 숲 = 짙은 녹색, 밭 = 올리브)
    vec3 kindCol = vRank < 0.5 ? uGrass : vRank < 1.5 ? uForest : vRank < 2.5 ? uField : mix(uGrass, uCool, 0.5);
    vec3 col = mix(uCool, kindCol, 0.45) * (0.6 + 0.3 * uDay);
    // 눈높이: 실제 재질 (불투명) — 풀은 결, 숲은 덩어리진 수관 그늘, 밭은 이랑
    float e = eyeK();
    if (e > 0.001) {
      vec2 p = vWorld.xz;
      float big = vn(p * 0.05);
      float tex;
      if (vRank > 0.5 && vRank < 1.5) {
        tex = vn(p * 0.35) * 0.6 + vn(p * 1.3) * 0.4; // 수관
        tex = mix(0.5, tex, detailFade(p, 1.3));
        tex = 0.55 + 0.6 * (tex - 0.5) * 2.0 * 0.5;
      } else if (vRank > 1.5 && vRank < 2.5) {
        tex = 0.85 + 0.15 * sin(p.x * 1.6 + vn(p * 0.02) * 6.0) * detailFade(p, 1.6); // 이랑
      } else {
        // 잔디결: 여러 크기 결 + 마른 자리(누렇게)·짙은 자리
        float g1 = mix(0.5, vn(p * 2.4), detailFade(p, 2.4));
        float g2 = mix(0.5, h21(floor(p * 14.0)), detailFade(p, 14.0));
        tex = 0.76 + 0.22 * g1 + 0.14 * (g2 - 0.5);
        float dry = smoothstep(0.55, 0.8, vn(p * 0.09 + 3.0));
        kindCol = mix(kindCol, uField * 1.05, dry * 0.55);
      }
      vec3 mat = kindCol * (0.82 + 0.25 * big) * tex;
      // 눈높이: 땅과 같은 겹 실루엣 (풀밭은 아주 살짝 녹빛)
      float gd = length(vWorld.xz - cameraPosition.xz);
      vec3 sil = silTone(gd, uInk0, uInk1, uDay) * 0.76 * mix(vec3(1.0), uGrass * 2.2, 0.08 * uDay) * mix(vec3(1.0), shadeTint(vWorld), 0.5) * mix(1.0, groundAO(vWorld), 0.6);
      col = mix(col, sil, e);
      a = mix(a, 1.0, e);
    }
    gl_FragColor = vec4(fog(col, vWorld), a * lm);
    #include <colorspace_fragment>
  }
`

export const roadFrag = /* glsl */ `
  uniform vec3 uInk0;
  uniform vec3 uInk1;
  uniform vec3 uCool;
  uniform vec3 uDusk;
  uniform vec3 uMoon;
  uniform vec3 uAsphalt;
  uniform vec3 uInk2;
  uniform float uDay;
  uniform float uMoonLight;
  varying vec3 vWorld;
  varying float vRank;
  varying vec2 vUV; // 가로 −1~1, 길이 방향(m)
  ${FOG}
  ${SIL}
  ${MASK}
  ${EYE}
  void main() {
    float lm = layerMask(vWorld);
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
    float e = eyeK();
    // 눈높이: 아스팔트 + 차선 (큰길은 가장자리 실선·가운데 점선)
    if (vRank >= 0.0 && e > 0.001) {
      float L = groundLight(uDay, uMoonLight);
      vec2 rp = vWorld.xz;
      // 아스팔트: 큰 얼룩(보수 자국) + 골재 알갱이 + 가는 균열 + 바퀴 자국(차로 가운데 조금 밝게 닳음)
      float patchA = smoothstep(0.62, 0.7, vn(rp * 0.045 + 7.0));
      float grain = mix(0.5, h21(floor(rp * 22.0)) * 0.5 + vn(rp * 5.0) * 0.5, detailFade(rp, 22.0));
      float crack = (1.0 - smoothstep(0.0, 0.025 + fwidth(rp.x) * 2.0, abs(vn(rp * 0.6) - 0.5))) * detailFade(rp, 0.6) * smoothstep(0.4, 0.7, vn(rp * 0.08));
      float wheel = exp(-(((fract(abs(vUV.x) * 2.0) - 0.5) / 0.18) * ((fract(abs(vUV.x) * 2.0) - 0.5) / 0.18))) * step(0.45, vRank);
      vec3 asph = uAsphalt * (0.86 + 0.2 * vn(rp * 0.3) + 0.16 * (grain - 0.5) + 0.08 * wheel) * mix(1.0, 1.6, uDay);
      asph *= mix(1.0, 0.8, patchA) * (1.0 - 0.35 * crack);
      // 연석: 도로 양 끝 화강암 띠 (밝은 회색, 해 쪽 윗면)
      float curb = smoothstep(0.955, 0.975, abs(vUV.x)) * detailFade(vUV, 1.0) * step(0.2, vRank);
      float u = abs(vUV.x);
      float fu = fwidth(vUV.x) * 1.2;
      float fv = fwidth(vUV.y) * 1.2;
      float paint = 0.0;
      if (vRank > 0.45) {
        float edge = smoothstep(0.86 - fu, 0.86 + fu, u) * (1.0 - smoothstep(0.92 - fu, 0.92 + fu, u));
        float dash = smoothstep(0.5 - fv / 6.0, 0.5 + fv / 6.0, fract(vUV.y / 6.0)) ;
        float center = (1.0 - smoothstep(0.035 - fu, 0.035 + fu, u)) * (vRank > 0.75 ? 1.0 : dash);
        paint = max(edge, center) * detailFade(vUV, 1.0);
      }
      vec3 lane = mix(uMoon, uDusk, vRank > 0.75 ? 0.55 : 0.0); // 큰길 중앙선은 노란빛
      paint *= 0.72 + 0.28 * vn(rp * 2.3); // 닳은 도색
      vec3 road = mix(asph, lane * 0.85, paint);
      road = mix(road, uMoon * 0.62, curb);
      // 눈높이: 길은 땅보다 한 톤 밝은 겹 (하늘빛이 비친 포장) + 차선은 아주 옅게
      float gd = length(vWorld.xz - cameraPosition.xz);
      vec3 sil = silTone(gd, uInk0, uInk1, uDay) * 0.86 * mix(vec3(1.0), shadeTint(vWorld), 0.5) * mix(1.0, groundAO(vWorld), 0.6);
      sil = mix(sil, sil * 1.5 + uFogColor * 0.05, paint * 0.35 * (1.0 - silK(gd)));
      road = sil;
      col = mix(col, road, e);
      a = mix(a, 1.0, e);
    } else if (vRank < 0.0 && e > 0.001) {
      col = mix(col, mix(uInk2 * 1.4, uCool * 0.8, uDay * 0.6) * mix(0.4, 1.0, uDay), e);
      a = mix(a, 1.0, e);
    }
    // 밤: 가로등 웅덩이 (따뜻한 나트륨빛) — 28m 격자마다 하나, 위치는 흔들어서
    if (vRank >= 0.0) {
      float night = 1.0 - smoothstep(0.0, 0.5, uDay);
      vec2 cell = floor(vWorld.xz / 28.0);
      vec2 lamp = (cell + 0.5 + (vec2(h21(cell), h21(cell + 17.0)) - 0.5) * 0.5) * 28.0;
      float r = length(vWorld.xz - lamp);
      float pool = exp(-r * r / 90.0) * night * (0.4 + 0.6 * vRank);
      col += uDusk * pool * mix(0.35, 0.9, e);
      a = max(a, pool * 0.75);
    }
    gl_FragColor = vec4(fog(col, vWorld), a * lm);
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
  uniform vec4 uOwn;      // 상세 타일 사각형 — 가장자리 띠에선 건물이 낮아지며 사라짐
  uniform float uFeather;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTop;
  varying float vH;
  varying vec2 vCenter;
  varying float vBase;
  varying float vOwn;
  void main() {
    vCenter = aCenter;
    vec2 oc = aCenter;
    float own = uOwn.x < uOwn.z ? smoothstep(0.0, uFeather, min(min(oc.x - uOwn.x, uOwn.z - oc.x), min(oc.y - uOwn.y, uOwn.w - oc.y))) : 1.0;
    vOwn = own;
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
    float top = mix(0.6, max(h, 0.6), g * own);
    // 시야 비우기로 납작해진 건물은 회색 판으로 남기지 말고 아예 숨김 (바닥이 보이게)
    vOwn = own * (1.0 - step(h, 2.0) * step(3.0, aHeight.y) * step(0.5, uClear));
    float base = min(aHeight.x * g, top);
    float y = mix(base, top, position.y);
    vTop = position.y;
    vH = top;
    vBase = base;
    vec4 w = modelMatrix * vec4(position.x, y, position.z, 1.0);
    vWorld = w.xyz;
    vNormal = normal;
    gl_Position = projectionMatrix * viewMatrix * w;
    // OSM은 건물 외곽과 건물 부분이 같은 자리에 겹치는 경우가 많음 → z-fighting 방지.
    // 벽을 실제로 밀면 붙은 건물 사이에 틈·턱이 보이므로, 형태는 그대로 두고 깊이만 건물마다 아주 살짝 당긴다
    vec2 bidV = floor(aCenter + 0.5);
    float jit = fract(sin(dot(bidV, vec2(12.9898, 78.233))) * 43758.5453);
    gl_Position.z -= (0.3 + jit) * 2e-6 * gl_Position.w;
  }
`

export const buildingFrag = /* glsl */ `
  uniform vec3 uInk0;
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
  varying float vOwn;
  uniform vec3 uFacade0;
  uniform vec3 uFacade1;
  uniform vec3 uFacade2;
  uniform vec3 uFacade3;
  uniform vec3 uFacade4;
  ${FOG}
  ${SIL}
  ${SHADOW}
  float eyeK() { return 1.0 - smoothstep(25.0, 700.0, cameraPosition.y); }
  // sin 없는 해시 (보간된 varying의 미세 오차가 증폭되지 않게 정수 격자로만 호출)
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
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

  /** 낮의 입면 — 층 띠·창 격자, 유리는 하늘을 비추고(프레넬) 해 쪽으론 반짝임. 멀면 평균으로 */
  vec3 dayFacade(vec3 n, vec3 alb, bool glass, vec3 lit, float sh) {
    vec2 t = normalize(vec2(-n.z, n.x));
    float u = dot(vWorld.xz, t);
    float y = vWorld.y - vBase;
    vec2 cellSize = glass ? vec2(1.5, 3.6) : vec2(3.1, 3.5);
    vec2 g = vec2(u, y) / cellSize;
    vec2 f = fract(g);
    vec2 id = floor(g);
    vec2 aa = fwidth(g) * 1.2;
    vec2 lo = glass ? vec2(0.04, 0.06) : vec2(0.2, 0.3);
    vec2 hi = glass ? vec2(0.96, 0.94) : vec2(0.8, 0.82);
    vec2 inside = smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
    float win = inside.x * inside.y;
    float far = smoothstep(0.3, 0.8, max(aa.x, aa.y));
    float cover = glass ? 0.8 : 0.36;
    // 1층(상가)은 통유리, 지붕 바로 아래 · 낮은 창고는 창 적게
    float body = step(y, vH - vBase - 0.9) * smoothstep(3.5, 7.0, vH - vBase);
    float shop = (1.0 - step(4.2, y)) * step(0.6, y) * step(0.12, f.x) * step(f.x, 0.88);
    win = max(win * body, shop * 0.9);
    vec2 bid = floor(vCenter + 0.5);
    float pr = hash(id + bid);
    // 유리: 반사 방향의 하늘(위)·땅과 건물(아래)을 비춤 — 판마다 미세하게 기울어 반사가 조금씩 어긋남
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 pn = normalize(n + vec3(hash(id * 1.7 + bid) - 0.5, 0.0, hash(id * 2.3 + bid) - 0.5) * 0.06);
    vec3 r = reflect(-v, pn);
    float fres = 0.08 + 0.92 * pow(1.0 - max(dot(v, pn), 0.0), 4.0);
    vec3 skyR = mix(uFogColor * 1.05, uCool * 1.5 + 0.08, smoothstep(0.0, 0.5, r.y));
    vec3 groundR = mix(uInk1 * 2.2, uFogColor * 0.55, smoothstep(-0.3, 0.0, r.y));
    vec3 refl = mix(groundR, skyR, smoothstep(-0.02, 0.03, r.y));
    // 실내: 칸마다 밝기·블라인드(위쪽 일부 가림)·천장 조명 띠
    float blind = step(0.55, pr) * smoothstep(0.6 - 0.4 * hash(id + bid * 3.1), 0.62 - 0.4 * hash(id + bid * 3.1), f.y);
    vec3 interior = uInk1 * (1.2 + 1.8 * pr);
    interior = mix(interior, uFacade4 * 0.55, blind * 0.8);
    vec3 pane = mix(interior, refl, clamp(fres + (glass ? 0.35 : 0.15), 0.0, 1.0));
    vec3 h = normalize(uSunDir + v);
    pane += vec3(1.0, 0.96, 0.88) * pow(max(dot(pn, h), 0.0), 160.0) * 3.0 * uDay * sh;
    // 창틀(밝은 알루미늄)과 창 안쪽 그늘(벽 두께), 창 아래 턱
    vec2 inLo = smoothstep(lo - aa, lo + aa + 0.035, f) * (1.0 - smoothstep(hi - aa - 0.035, hi + aa, f));
    float frame = clamp(win - inLo.x * inLo.y, 0.0, 1.0) * step(far, 0.5);
    float mull = glass ? 0.0 : (1.0 - smoothstep(0.0, aa.x + 0.012, abs(f.x - 0.5))) * win;
    pane = mix(pane, uFacade4 * 0.7 * (0.6 + 0.4 * sh), max(frame * 0.85, mull * 0.8));
    pane *= mix(0.72, 1.0, smoothstep(hi.y - 0.12, hi.y, f.y) * 0.0 + smoothstep(lo.y, lo.y + 0.14, f.y));
    vec3 wall = lit;
    // 벽: 패널 이음매(칸 경계) + 빗물 얼룩(세로로 흐름) + 큰 얼룩
    if (!glass) {
      float seam = (1.0 - smoothstep(0.0, aa.x * 1.5 + 0.01, min(f.x, 1.0 - f.x))) * step(far, 0.6);
      float streak = vn(vec2(u * 0.8, y * 0.04 + hash(bid) * 9.0));
      float big = vn(vec2(u, y) * 0.07 + hash(bid) * 5.0);
      wall *= (1.0 - 0.07 * seam) * (0.9 + 0.1 * big) * (1.0 - 0.1 * smoothstep(0.55, 0.85, streak) * (1.0 - far));
      // 창 아래 턱(그늘)
      float sill = (1.0 - smoothstep(0.0, aa.y + 0.03, abs(f.y - lo.y + 0.05))) * inside.x * body * (1.0 - far);
      wall *= 1.0 - 0.25 * sill;
    }
    // 층 슬래브 띠 (비유리 건물에만 살짝)
    if (!glass) {
      float slab = 1.0 - smoothstep(0.0, aa.y * 1.5, abs(f.y - 0.95) - 0.03);
      wall *= 1.0 - 0.08 * slab * step(2.0, y);
    }
    vec3 near = mix(wall, pane, win);
    vec3 avg = mix(wall, pane, cover * body * 0.9);
    return mix(near, avg, far);
  }

  /** 건물마다 외장재 — 높은 건물일수록 유리, 낮은 건물은 콘크리트·사암·벽돌·흰 도장 */
  vec3 facade(vec2 bid, float height) {
    float r = hash(bid * 0.73 + 5.1);
    float glassP = smoothstep(25.0, 80.0, height) * 0.75;
    if (r < glassP) return uFacade3;
    float k = hash(bid * 1.91 + 2.3);
    vec3 c = k < 0.34 ? uFacade0 : k < 0.58 ? uFacade1 : k < 0.78 ? uFacade4 : uFacade2;
    return c * (0.88 + 0.2 * hash(bid * 3.7));
  }

  void main() {
    if (vOwn < 0.01) discard;
    vec3 n = normalize(vNormal);
    bool roof = n.y > 0.5;
    float night = 1.0 - smoothstep(0.0, 0.6, uDay);
    vec2 bidF = floor(vCenter + 0.5);
    vec3 alb = facade(bidF, vH);
    // 밤: 잉크 실루엣 + 달 쪽 면 림라이트 / 낮: 하늘빛 확산
    vec3 base = roof ? uInk2 * 1.25 : uInk1 * 1.35;
    float sky = 0.5 + 0.5 * n.y;
    vec3 col = base * (0.8 + 0.4 * sky);
    float moonFace = max(dot(n, uMoonDir), 0.0);
    // 눈높이 가까이선 벽이 화면을 크게 덮으니 달빛을 줄여 실루엣 위주로 (멀수록 원래 세기)
    float near = smoothstep(40.0, 400.0, length(vWorld - cameraPosition)) * 0.75 + 0.25;
    col += uHalo * moonFace * uMoonLight * (roof ? 0.12 : 0.28) * mix(near, 1.0, smoothstep(30.0, 300.0, cameraPosition.y));
    // 밤에도 재질 차이가 아주 살짝 남게
    col *= mix(vec3(1.0), alb * 1.25, 0.18);
    float sunFace = max(dot(n, uSunDir), 0.0);
    float sh = sunShadow(vWorld, n);
    sunFace *= sh;
    // 낮: 외장재 × (하늘 확산 + 햇빛 면) — 지붕은 어둡고 고른 회색
    vec3 a2 = roof ? mix(uInk2 * 2.2, alb, 0.35) : alb;
    vec3 dayCol = a2 * (0.42 + 0.22 * sky + 0.55 * sunFace) + uCool * 0.04;
    if (!roof) {
      bool glass = distance(alb, uFacade3) < 0.08;
      dayCol = dayFacade(n, alb, glass, dayCol, sh);
      // 지면 접지 그늘(앰비언트 오클루전) — 벽 아래 2~3m가 어두움
      dayCol *= mix(0.62, 1.0, smoothstep(0.0, 3.0, vWorld.y - vBase));
    }
    col = mix(col, dayCol, uDay * uDay * 0.9);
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
    // 눈높이: 겹 실루엣 — 건물 하나가 한 톤(건물 중심까지 거리로), 질감 없이 빛만:
    // 해 쪽 면은 따뜻하게 한 톤 밝게, 달 쪽 면·옥상 모서리는 은빛 테, 밤엔 창 불빛이 점점이
    float ek = eyeK();
    if (ek > 0.001) {
      float bd = length(vCenter - cameraPosition.xz);
      vec3 sil = silTone(bd, uInk0, uInk1, uDay);
      float k = silK(bd);
      float sunF = roof ? 0.0 : max(dot(n, uSunDir), 0.0) * sunShadow(vWorld, n);
      float moonF = max(dot(n, uMoonDir), 0.0);
      sil *= 1.0 + sunF * 0.28 * uDay * (1.0 - 0.6 * k);
      sil = mix(sil, sil + uDusk * 0.06, sunF * smoothstep(0.35, 0.05, uSunDir.y) * uDay);
      sil += uHalo * moonF * uMoonLight * 0.035 * night * (1.0 - k);
      float rim = smoothstep(0.975, 1.0, vTop) * smoothstep(6.0, 20.0, vH) * (1.0 - k);
      sil += mix(uHalo * (0.03 + 0.1 * uMoonLight), uFogColor * 0.12, uDay) * rim;
      // 낮엔 커다란 유리 건물만 하늘빛이 살짝 비침
      if (!roof && distance(alb, uFacade3) < 0.08) sil = mix(sil, uFogColor * 0.85, 0.18 * uDay * (1.0 - k));
      // 창 불빛: 바로 옆 건물은 창이 화면만큼 커지니 생략, 멀수록 점점이
      if (!roof) sil += windows(n, night) * smoothstep(0.6, 1.0, uGrow) * 0.9 * (1.0 - 0.5 * k) * smoothstep(35.0, 90.0, length(vWorld - cameraPosition));
      col = mix(col, sil, ek);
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
    // 깊이는 클립 범위 한가운데(z=0.5w)에 두고 깊이 테스트는 끈다 — xyww(z=w)는 역방향 깊이 버퍼에서 클립 경계라
    // 실제 GPU에선 일부 방향이 잘려 나가 하늘에 구멍(흰 배경)이 뚫림. 하늘은 renderOrder로 맨 먼저 그림
    gl_Position = vec4(p.xy, p.w * 0.5, p.w);
  }
`

export const skyFrag = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uDusk;
  uniform vec3 uSunDir;
  uniform float uSunAlt; // 라디안
  uniform float uCover;  // 구름양 0~1
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
    // 해 쪽 지평선이 따뜻하게 (박명일 때)
    vec2 dh = d.xz / max(length(d.xz), 1e-4), sh2 = uSunDir.xz / max(length(uSunDir.xz), 1e-4); // 천정·해가 머리 위일 때 0벡터 정규화 방지
    float toward = max(dot(dh, sh2), 0.0);
    float tw = smoothstep(-0.32, -0.02, uSunAlt) * smoothstep(0.25, -0.05, uSunAlt);
    col += uDusk * pow(toward, 6.0) * exp(-h * 9.0) * tw * 0.35;
    // 낮: 해 둘레 미 산란(넓은 흰 번짐) + 해 원반, 해 쪽 지평선 안개가 밝게
    float day = smoothstep(-0.03, 0.12, uSunAlt) * (1.0 - smoothstep(0.35, 0.85, uCover));
    float cs = max(dot(d, uSunDir), 0.0);
    vec3 sunC = mix(uDusk * 1.15, vec3(1.0, 0.97, 0.9), smoothstep(0.02, 0.35, uSunAlt));
    col += sunC * (pow(cs, 6.0) * 0.07 + pow(cs, 80.0) * 0.12 + pow(cs, 1500.0) * 0.5) * day;
    col += sunC * smoothstep(0.99986, 0.99993, cs) * 2.2 * day;
    col = mix(col, col + uHorizon * 0.18, exp(-h * 7.0) * ((toward) * (toward)) * day);
    // 밤: 도시 불빛이 지평선 쪽 하늘을 따뜻하게 물들임 (광공해)
    float night = smoothstep(-0.05, -0.2, uSunAlt);
    col += uDusk * exp(-h * 14.0) * night * 0.07;
    // 지평선 아래는 지평선 색에서 살짝 어둡게
    if (d.y < 0.0) col = uHorizon * 0.8;
    if (any(isnan(col)) || any(isinf(col))) col = uHorizon;
    col = min(max(col, vec3(0.0)), vec3(16.0));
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
  uniform float uFlow;   // >0: 빛 알갱이가 달 쪽으로 흘러감 (눈높이 길)
  uniform float uDash;   // 점선 간격(m)
  varying vec2 vUv;
  varying vec3 vWorld;
  ${FOG}
  void main() {
    float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float core = smoothstep(0.55, 1.0, across);
    float glow = ((across) * (across));
    float along = pow(1.0 - vUv.x, 1.4) * smoothstep(0.0, 0.01, vUv.x);
    float a = (glow * 0.5 + core * 1.1) * along * uOpacity;
    if (uDashed > 0.5) a *= step(0.5, fract(vUv.x * uLength / uDash));
    if (uFlow > 0.0) {
      float w = 0.5 + 0.5 * sin(vUv.x * uLength * 0.25 - uFlow * 2.2);
      a *= 0.45 + 1.1 * w * w * w * w;
      a *= 0.25 + 0.75 * smoothstep(0.0, 0.05, vUv.x); // 발밑은 은은하게 — 멀리 갈수록 또렷
    }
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
    float a = ((clamp(1.0 - r, 0.0, 1.0)) * (clamp(1.0 - r, 0.0, 1.0))) * uOpacity * clamp(vSize / 2.4, 0.25, 0.95);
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
    if (any(isnan(col)) || any(isinf(col)) || isnan(a)) discard; // 실기기 NaN → 블룸이 번지게 하지 않게
    gl_FragColor = vec4(min(max(col, vec3(0.0)), vec3(4.0)), clamp(a, 0.0, 1.0));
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

/* ───────── 나무 (인스턴스: [x, z, 크기, 시드]) ─────────
 * 줄기·가지 + 잎 카드. 잎은 수관 중심 기준 구면 법선(부드러운 덩어리 음영) + 카드 법선을 섞고,
 * 해를 등진 잎은 빛이 비쳐 밝게(투과), 수관 안쪽·아래는 어둡게(자체 차폐). 바람에 수관이 천천히 흔들림.
 */
export const treeVert = /* glsl */ `
  attribute vec4 aTree;
  attribute float aPart; // 0 줄기·가지 · 1 잎
  attribute vec4 aLeaf;  // u, v, 카드 난수, 수관 중심에서 상대 거리
  uniform float uGrow;
  uniform float uSpread;
  uniform vec2 uPin;
  uniform vec2 uLookH;
  uniform float uSightTan;
  uniform float uClear;
  uniform vec4 uOwn;
  uniform float uFeather;
  uniform vec3 uEyePos;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vPart;
  varying float vSeed;
  varying float vY;
  varying vec4 vLeaf;
  varying float vFar;
  varying float vTreeD;
  void main() {
    vec2 c = aTree.xy;
    float s = aTree.z;
    float seed = aTree.w;
    vPart = aPart;
    vSeed = seed;
    vY = position.y;
    vLeaf = aLeaf;
    float own = uOwn.x < uOwn.z ? smoothstep(0.0, uFeather, min(min(c.x - uOwn.x, uOwn.z - c.x), min(c.y - uOwn.y, uOwn.w - c.y))) : 1.0;
    vec2 d = c - uPin;
    float dist = length(d);
    float g = clamp(uGrow * (1.0 + uSpread / 2500.0) - dist / 2500.0, 0.0, 1.0);
    g = g * g * (3.0 - 2.0 * g);
    // 시선 방향(달 쪽) 나무는 시선 아래로 — 건물과 같은 규칙
    float along = dot(d, uLookH);
    float side = abs(d.x * uLookH.y - d.y * uLookH.x);
    float cone = smoothstep(-6.0, 4.0, along) * (1.0 - smoothstep(0.5, 0.64, max(side - 6.0, 0.0) / max(along + 6.0, 1.0)));
    float sight = max(1.7 + along * uSightTan, 0.0);
    float fit = clamp(sight / (9.0 * s), 0.0, 1.0);
    float camD = length(vec3(c.x, 0.0, c.y) - uEyePos);
    vTreeD = length(c - cameraPosition.xz);
    float k = s * g * own * mix(1.0, fit, cone * uClear) * (1.0 - smoothstep(2200.0, 2600.0, camD));
    float a = seed * 6.2832;
    mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
    vec3 p = position;
    vec3 ctr = vec3(0.0, 5.7, 0.0);
    // 수관 모양 편차 (넓적·길쭉)
    float wide = 0.8 + 0.45 * fract(seed * 7.13);
    float tall = 0.85 + 0.35 * fract(seed * 3.71);
    if (aPart > 0.5 || p.y > 3.0) {
      p.xz *= wide;
      p.y = 2.4 + (p.y - 2.4) * tall;
    }
    ctr.y = 2.4 + (ctr.y - 2.4) * tall;
    // 바람: 높을수록 크게, 나무마다 위상 다르게 + 잎 떨림
    float sway = max(p.y - 2.5, 0.0) / 6.0;
    p.x += sin(uTime * 0.9 + seed * 40.0) * 0.12 * sway;
    p.z += sin(uTime * 0.7 + seed * 23.0) * 0.08 * sway;
    if (aPart > 0.5) p += normal * sin(uTime * 3.1 + aLeaf.z * 40.0) * 0.04;
    p.xz = r * p.xz;
    ctr.xz = r * ctr.xz;
    vec3 n = normal;
    n.xz = r * n.xz;
    if (aPart > 0.5) {
      // 잎: 수관 중심 기준 구면 법선 위주
      vec3 sph = (p - ctr) * vec3(1.0, 1.25, 1.0);
      sph = dot(sph, sph) > 1e-6 ? normalize(sph) : vec3(0.0, 1.0, 0.0); // 수관 중심과 겹친 꼭짓점: 0벡터 정규화 → NaN 방지
      n = normalize(mix(sph, n, 0.3));
    }
    vec4 w = modelMatrix * vec4(c.x + p.x * k, p.y * k, c.y + p.z * k, 1.0);
    vWorld = w.xyz;
    vNormal = n;
    vFar = smoothstep(70.0, 260.0, length(w.xyz - cameraPosition));
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
export const treeFrag = /* glsl */ `
  uniform vec3 uInk1;
  uniform vec3 uInk2;
  uniform vec3 uHalo;
  uniform vec3 uCool;
  uniform vec3 uGrass;
  uniform vec3 uForest;
  uniform vec3 uField;
  uniform vec3 uFacade2;
  uniform vec3 uPaving;
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform float uMoonLight;
  uniform float uDay;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vPart;
  varying float vSeed;
  varying float vY;
  varying vec4 vLeaf;
  varying float vFar;
  varying float vTreeD;
  uniform vec3 uInk0;
  uniform vec3 uDusk;
  ${FOG}
  ${SIL}
  ${SHADOW}
  ${LEAF}
  float eyeK() { return 1.0 - smoothstep(25.0, 700.0, cameraPosition.y); }
  void main() {
    vec3 n = normalize(vNormal);
    bool crown = vPart > 0.5;
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 col;
    if (crown) {
      if (leafMask(vLeaf.xy, vLeaf.z, vFar) < 0.5) discard;
      // 잎 색: 나무마다(종) · 카드마다(빛 받은 잎/묵은 잎) 편차, 일부는 단풍 기운
      vec3 base = mix(uForest, uGrass, 0.25 + 0.45 * vSeed);
      base = mix(base, uField, step(0.86, vSeed) * 0.5);
      vec3 alb = base * (0.7 + 0.55 * vLeaf.z);
      alb = mix(alb, alb * vec3(1.08, 1.02, 0.8), step(0.7, vLeaf.z) * 0.6);
      // 자체 차폐: 수관 안쪽·아래쪽 어둡게
      float ao = mix(0.32, 1.0, smoothstep(0.15, 0.95, vLeaf.w)) * mix(0.55, 1.0, smoothstep(3.0, 7.5, vY));
      float sky = 0.55 + 0.45 * n.y;
      float sh = mix(0.3, 1.0, sunShadow(vWorld, n));
      float wrapD = max(dot(n, uSunDir) * 0.6 + 0.4, 0.0) * sh;
      // 투과: 해를 등진 잎이 연둣빛으로 비침
      float trans = pow(max(dot(-v, uSunDir), 0.0), 3.0) * (0.35 + 0.65 * (1.0 - vLeaf.w)) * sh;
      vec3 day = alb * ao * (0.26 + 0.3 * sky + 0.85 * wrapD) + uGrass * vec3(1.15, 1.2, 0.6) * trans * 0.3 + uCool * 0.015;
      // 밤: 거의 실루엣, 달 쪽 가장자리만 살짝
      vec3 night = mix(uInk1, uInk2, 0.45) * (0.55 + 0.35 * sky) * ao + uHalo * max(dot(n, uMoonDir), 0.0) * uMoonLight * 0.1 * vLeaf.w;
      col = mix(night, day, uDay * uDay * 0.95);
    } else {
      // 줄기·가지: 짙은 갈회색 + 세로 껍질 결
      float bark = 0.8 + 0.25 * fract(sin(dot(floor(vWorld.xz * 9.0 + vWorld.y * 1.3), vec2(12.9, 78.2))) * 43758.5);
      vec3 alb = mix(mix(uInk1, uPaving, 0.42), uFacade2, 0.18) * bark;
      float sky = 0.5 + 0.5 * n.y;
      float sh = sunShadow(vWorld, n);
      vec3 day = alb * (0.35 + 0.25 * sky + 0.6 * max(dot(n, uSunDir), 0.0) * sh) * mix(0.6, 1.0, smoothstep(0.0, 1.2, vY));
      vec3 night = uInk1 * 0.9 * (0.8 + 0.3 * sky);
      col = mix(night, day, uDay * uDay * 0.95);
    }
    // 눈높이: 나무도 겹 실루엣 — 건물보다 반 톤 짙게(앞 겹), 잎 모양 실루엣이 주인공. 해를 등지면 잎 가장자리가 비침
    float ek = eyeK();
    if (ek > 0.001) {
      vec3 sil = silTone(vTreeD, uInk0, uInk1, uDay) * 0.82;
      if (crown) {
        sil *= 0.94 + 0.12 * vLeaf.z;
        // 역광: 수관 가장자리(시선과 비스듬한 잎)만 가늘게 빛남
        float edgeL = pow(1.0 - abs(dot(n, v)), 3.0) * vLeaf.w;
        float back = pow(max(dot(-v, uSunDir), 0.0), 4.0) * edgeL;
        // 역광 테는 하늘빛으로만 (노을색을 쓰면 흐린 날·모바일에서 붉은 얼룩처럼 보임)
        sil += uFogColor * back * 0.14 * uDay * (1.0 - silK(vTreeD));
        sil += uHalo * max(dot(n, uMoonDir), 0.0) * uMoonLight * 0.03 * vLeaf.w * (1.0 - uDay);
      }
      col = mix(col, sil, ek);
    }
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }
`

/* ───────── 포인트 클라우드 하늘 화면 (기본, ?style=sil 이면 겹 실루엣) ─────────
 * 밤: 달빛을 받은 은빛 점(가까울수록 밝고 크게, 달 쪽 면이 더 밝음), 나무는 옅은 녹빛, 길은 한 톤 밝게, 먼 산은 푸른 먼지.
 * 낮: 하늘 위 먹점(겹 실루엣 색 → 멀수록 하늘빛). 점마다 아주 약하게 반짝임.
 */
export const pointCloudVert = /* glsl */ `
  attribute vec2 aInfo; // 종류, 난수
  uniform float uPx;    // 화면 높이(px) / (2·tan(fov/2)) — 거리 → 픽셀 환산
  uniform float uTime;
  uniform float uDpr;
  uniform float uNearD; // 눈에서 가장 가까운 건물·나무 거리(m)
  varying float vKind;
  varying float vRand;
  varying float vDist;
  varying float vNearK;
  varying vec3 vN;
  varying vec3 vWorld;
  varying float vSize;
  void main() {
    vKind = aInfo.x;
    vRand = aInfo.y;
    vN = normal;
    vec3 p = position;
    float r = vRand;
    // 일렁임: 점마다 제 면을 따라 아주 조금 천천히 떠다님 (멈춰 있지 않게)
    if (vKind < 1.5 || vKind > 9.5) {
      float t = uTime * (0.35 + 0.3 * fract(r * 13.7));
      p += vec3(sin(t + r * 40.0), sin(t * 1.3 + r * 23.0) * 0.6, cos(t * 0.8 + r * 31.0)) * 0.06;
    }
    // 잎: 바람에 살랑 (높을수록)
    if (vKind > 5.5 && vKind < 6.5) {
      float sway = smoothstep(2.0, 9.0, p.y);
      p.x += sin(uTime * 0.9 + p.y * 0.4 + r * 6.0) * 0.12 * sway;
      p.z += cos(uTime * 0.7 + p.x * 0.05 + r * 9.0) * 0.08 * sway;
    }
    vec4 w = modelMatrix * vec4(p, 1.0);
    vWorld = w.xyz;
    vec4 mv = viewMatrix * w;
    vDist = length(w.xyz - cameraPosition);
    gl_Position = projectionMatrix * mv;
    // '가장 가까운 겹'을 15 m 앞에 있는 것처럼: 가까운 것이 멀어도 크고 밝게 (최대 6배)
    // 하강·지도(위에서)일 땐 카메라 높이가 곧 '가장 가까운 거리'
    float nearD = max(uNearD, cameraPosition.y);
    float boost = clamp(nearD / 15.0, 1.0, 6.0);
    float rel = vDist / max(nearD, 1.0);             // 1 = 가장 가까운 겹
    vNearK = boost * exp(-(rel - 1.0) * 0.9);
    vNearK = max(vNearK, 1.0);
    bool isFlat = vKind > 1.5 && vKind < 5.5; // (flat은 GLSL 예약어)
    float worldSize = vKind > 9.5 ? 0.12 : vKind > 7.5 ? 12.0 : vKind > 5.5 ? 0.13 : isFlat ? 0.06 : 0.1;
    float px = worldSize * uPx / max(-mv.z, 0.1) * (isFlat || vKind > 7.5 ? 1.0 : vNearK);
    float sparkle = step(0.97, vRand);
    float cap = isFlat ? 4.0 : 10.0;
    vSize = clamp(px, 1.6 * uDpr, cap * uDpr) * (0.6 + 0.8 * fract(vRand * 7.31)) * (1.0 + 1.4 * sparkle);
    // 랜드마크 꼭대기 표시등: 거리와 상관없이 또렷한 빛망울
    if (vKind > 12.5) vSize = 9.0 * uDpr;
    gl_PointSize = vSize;
  }
`
export const pointCloudFrag = /* glsl */ `
  uniform vec3 uMoon;
  uniform vec3 uHalo;
  uniform vec3 uCool;
  uniform vec3 uForest;
  uniform vec3 uGrass;
  uniform vec3 uDusk;
  uniform vec3 uInk2;
  uniform vec3 uMoonDir;
  uniform float uMoonLight;
  uniform float uTime;
  uniform float uDpr;
  varying float vKind;
  varying float vRand;
  varying float vDist;
  varying float vNearK;
  varying vec3 vN;
  varying vec3 vWorld;
  varying float vSize;
  void main() {
    // 둥근 점 + 가운데가 밝은 부드러운 빛 (큰 점일수록 번짐)
    vec2 q = gl_PointCoord - 0.5;
    float r = length(q) * 2.0;
    float core = 1.0 - smoothstep(0.35, 1.0, r);
    float glow = exp(-r * r * 3.0);
    float shape = mix(core, glow, smoothstep(3.0, 8.0, vSize / uDpr));
    if (shape < 0.02) discard;
    float kind = vKind;
    // 가까움: 실제 거리 + '가장 가까운 겹' 보정 (근처에 아무것도 없어도 가장 가까운 것은 밝게)
    float near = max(exp(-max(vDist - cameraPosition.y, 0.0) / 380.0), clamp((vNearK - 1.0) / 2.0, 0.0, 0.9));
    float mid = exp(-vDist / 1600.0);
    float hasN = step(0.5, length(vN));
    float moonF = max(dot(normalize(vN + 1e-4), uMoonDir), 0.0) * hasN;
    // ── 색 (종류별 팔레트)
    vec3 col;
    float b;
    if (kind < 0.5) {                       // 벽: 푸른 은빛, 달 쪽 면은 따뜻하게
      col = mix(mix(uCool, uMoon, 0.45), uHalo, moonF * 0.8);
      b = 0.06 + 0.94 * near;
      b *= 0.7 + 0.6 * moonF * (0.5 + 0.5 * uMoonLight);
      // 높을수록 살짝 차갑게 (하늘에 녹아듦)
      col = mix(col, uCool, smoothstep(30.0, 200.0, vWorld.y) * 0.4);
    } else if (kind < 1.5) {                // 지붕: 달빛
      col = uMoon;
      b = 0.15 + 0.6 * near;
    } else if (kind < 2.5) {                // 바탕 땅: 아주 은은한 회청
      col = mix(uCool, uMoon, 0.3);
      b = 0.05 + 0.25 * near;
    } else if (kind < 3.5) {                // 길: 가로등 호박빛, 가까이 밝게
      col = mix(uDusk, uHalo, 0.35 + 0.3 * fract(vRand * 3.7));
      b = 0.1 + 0.8 * near;
    } else if (kind < 4.5) {                // 녹지
      col = mix(uGrass, uForest, 0.4) * 2.2;
      b = 0.08 + 0.45 * near;
    } else if (kind < 5.5) {                // 물: 청빛 + 달빛 반짝임
      col = mix(uCool * 1.3, uMoon, step(0.9, vRand) * 0.6);
      b = 0.1 + 0.6 * near;
    } else if (kind < 6.5) {                // 잎: 청록 ~ 연두, 달 쪽은 은빛
      col = mix(uGrass * 2.4, uForest * 3.2, fract(vRand * 5.3));
      col = mix(col, uMoon, moonF * 0.35);
      b = 0.15 + 0.85 * near;
    } else if (kind < 7.5) {                // 줄기
      col = mix(uDusk, uMoon, 0.4) * 0.7;
      b = 0.12 + 0.5 * near;
    } else if (kind > 12.5) {               // 랜드마크 표시등: 노을빛, 천천히 숨쉬듯 깜빡 (멀어도 보임)
      col = mix(uDusk, uHalo, 0.15);
      b = 0.25 + 2.2 * pow(0.5 + 0.5 * sin(uTime * 1.8 + vRand * 6.0), 6.0);
    } else if (kind > 11.5) {               // 랜드마크 윤곽: 따뜻한 금빛, 멀어도 또렷
      col = mix(uHalo, uDusk, 0.18 + 0.2 * moonF);
      b = 0.3 + 0.8 * near + 0.25 * mid;
    } else if (kind > 10.5) {               // 랜드마크 면: 금빛이 은은히 도는 벽
      col = mix(mix(uHalo, uDusk, 0.3), uMoon, moonF * 0.4);
      b = (0.05 + 0.45 * near + 0.1 * mid) * (0.8 + 0.5 * moonF);
    } else if (kind > 9.5) {                // 건물 윤곽(모서리·옥상 테): 또렷한 은빛
      col = mix(uMoon, uHalo, moonF * 0.6);
      b = 0.3 + 1.1 * near;
    } else {                                // 먼 산: 남보라 먼지
      col = mix(uCool, uInk2 * 4.0, 0.55);
      b = 0.025 + 0.05 * mid;   // 많은 점이 겹쳐 더해지므로 아주 옅게 (지평선이 하얀 띠가 되지 않게)
    }
    // 반짝이 점은 더 밝게 + 천천히 깜빡
    float sparkle = step(0.97, vRand);
    if (kind < 12.5) b *= 1.0 + 1.6 * sparkle * (0.6 + 0.4 * sin(uTime * (1.2 + vRand * 2.0) + vRand * 80.0));
    // ── 빛의 움직임 (점들이 멈춰 있지 않게)
    // ① 숨쉬기: 점마다 다른 박자로 천천히 밝아졌다 어두워짐
    if (kind < 12.5) b *= 0.62 + 0.38 * (0.5 + 0.5 * sin(uTime * (0.6 + vRand * 1.4) + vRand * 60.0));
    // ② 스캔: 눈 자리에서 빛의 고리가 바깥으로 퍼져 나감 — 고리 3개가 시차를 두고 이어져 늘 은은하게 흐름
    //    (한 번 번쩍이고 20초 비는 대신, 약한 고리 + 지나간 자리의 잔광이 끊이지 않게)
    float scan = 0.0;
    for (int i = 0; i < 3; i++) {
      float front = mod(uTime * 55.0 + float(i) * 400.0, 1200.0);
      float x = (vDist - front) / 34.0;
      float tail = exp(-max(front - vDist, 0.0) / 110.0) * step(vDist, front);
      scan += (exp(-x * x) + 0.3 * tail) * (1.0 - smoothstep(650.0, 1200.0, front));
    }
    if (kind < 7.5 || (kind > 9.5 && kind < 12.5)) b *= 1.0 + 0.7 * scan;
    // ③ 차오르는 빛: 벽·윤곽·나무를 따라 빛의 띠가 천천히 위로 올라감
    if (kind < 1.5 || (kind > 9.5 && kind < 12.5) || (kind > 5.5 && kind < 7.5)) {
      float band = 0.5 + 0.5 * sin(vWorld.y * 0.12 - uTime * 0.9 + (vWorld.x + vWorld.z) * 0.004);
      b *= 0.8 + 0.5 * pow(band, 6.0);
    }
    // 먼 점이 지평선 몇 픽셀에 몰려 더해지면 하얀 선이 됨 → 눈높이(앙각 0) 근처의 먼 점은 덜 밝게
    float elev = abs(vWorld.y - cameraPosition.y) / max(vDist, 1.0);
    b *= mix(1.0, smoothstep(0.0, 0.02, elev), smoothstep(60.0, 600.0, vDist));
    // 땅·길·녹지·물 점은 멀수록 빠르게 사라짐 — 먼 평면 점이 지평선 한 줄에 몰려 더해지면 하얀 선이 됨
    if (kind > 1.5 && kind < 5.5) b *= exp(-vDist / 500.0);
    // 지도(높은 곳)에선 점이 한꺼번에 겹쳐 더해지므로 덜 밝게 — 지도 선이 읽히게
    b *= mix(1.0, 0.28, smoothstep(80.0, 1500.0, cameraPosition.y));
    // 발밑은 덜 밝게 (화면 아래가 하얗게 뭉치지 않게)
    b *= mix(0.4, 1.0, smoothstep(2.0, 35.0, vDist));
    vec3 c = col * b * shape;
    c = min(max(c, vec3(0.0)), vec3(6.0));
    // 더하기 합성(겹친 곳이 은은히 밝아짐) — three의 AdditiveBlending은 색×알파를 더하므로 알파 1
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`
