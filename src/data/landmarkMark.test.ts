import { describe, expect, it } from 'vitest'
import { markLandmarks } from './landmarkMark'

describe('markLandmarks', () => {
  it('앵커 근처 탑 본체만 고르고 낮은 부속 건물은 뺀다 (빅벤처럼)', () => {
    const items = [
      { cx: 0, cz: 0, h: 96, known: true, area: 100 }, // 탑 꼭대기 조각
      { cx: 3, cz: 2, h: 60, known: true, area: 100 }, // 탑 중간
      { cx: 30, cz: 10, h: 28, known: true, area: 100 }, // 옆 의사당 본관
      { cx: 10, cz: 0, h: 70, known: false, area: 100 }, // 추정 높이는 제외
    ]
    const { mark, groups } = markLandmarks(items, [{ x: 2, z: 2 }])
    expect([...mark]).toEqual([1, 1, 0, 0])
    expect(groups).toEqual([{ anchor: 0, top: 96, x: 0, z: 0 }])
  })
  it('200 m 넘는 구조물은 다리·기단 조각까지 포함 (에펠탑처럼)', () => {
    const items = [
      { cx: 0, cz: 0, h: 330, known: true, area: 100 },
      { cx: 40, cz: 40, h: 57, known: true, area: 100 },
      { cx: 60, cz: 0, h: 20, known: true, area: 100 },
    ]
    expect([...markLandmarks(items, [{ x: 0, z: 0 }]).mark]).toEqual([1, 1, 0])
  })
  it('같은 탑을 가리키는 앵커 둘은 무리 하나', () => {
    const items = [{ cx: 0, cz: 0, h: 90, known: true, area: 100 }]
    expect(markLandmarks(items, [{ x: 1, z: 0 }, { x: -2, z: 1 }]).groups).toHaveLength(1)
  })
  it('이름 없어도 200 m 넘는 건물은 표시, 낮은 앵커 주변은 무시', () => {
    const items = [
      { cx: 500, cz: 0, h: 250, known: true, area: 100 },
      { cx: 0, cz: 0, h: 12, known: true, area: 100 },
    ]
    const { mark, groups } = markLandmarks(items, [{ x: 0, z: 0 }])
    expect([...mark]).toEqual([1, 0])
    expect(groups).toEqual([{ anchor: -1, top: 250, x: 500, z: 0 }])
  })
})
