import { useEffect, useRef } from 'react'

interface SubjectPhotoProps {
  readonly id: string
  readonly url: string | undefined
  readonly onVisible: (id: string) => void
}

/** The enrolled photo, asked for once it scrolls into view. */
export function SubjectPhoto({ id, url, onVisible }: SubjectPhotoProps) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && onVisible(id))
    observer.observe(el)
    return () => observer.disconnect()
  }, [id, onVisible, url])
  return url ? <img src={url} alt="" /> : <span ref={ref} className="picture-empty" />
}
