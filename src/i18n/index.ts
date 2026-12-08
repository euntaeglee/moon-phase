import { useApp, type Lang } from '../store/app'
import en from './en'
import ko, { type Dict } from './ko'

export const DICTS: Record<Lang, Dict> = { ko, en }
export type { Dict }

/** 현재 언어 사전 */
export function useT(): Dict {
  return DICTS[useApp((s) => s.lang)]
}
