// Reduced build for environments without the TanStack package. Rows have known heights.
import { useLayoutEffect, useState } from "react"
export function useVirtualizer({ count, getScrollElement, estimateSize, overscan }: {
  count: number, getScrollElement: () => HTMLElement | null, estimateSize: (i: number) => number, overscan: number
}) {
  const [, update] = useState(0)
  useLayoutEffect(() => {
    const el = getScrollElement()
    const scroll = () => update(n => n + 1)
    el?.addEventListener("scroll", scroll)
    return () => el?.removeEventListener("scroll", scroll)
  }, [])
  const el = getScrollElement(), top = el?.scrollTop ?? 0
  let total = 0
  const items: { index: number, start: number }[] = []
  for (let index = 0; index < count; index++) {
    const size = estimateSize(index)
    if (total + size * (1 + overscan) >= top && total <= top + (el?.clientHeight ?? 800) + size * overscan) items.push({ index, start: total })
    total += size
  }
  return { getVirtualItems: () => items, getTotalSize: () => total, measure: () => { } }
}
