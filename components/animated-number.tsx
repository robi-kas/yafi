"use client"

import { useEffect, useRef } from "react"
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion"

/**
 * Counts up to `value` (from 0 on mount, then from the current number when it
 * changes). Screen readers get only the final formatted value; users who
 * prefer reduced motion see it immediately.
 */
export function AnimatedNumber({
  value,
  format,
  duration = 0.9,
}: {
  value: number
  format: (n: number) => string
  duration?: number
}) {
  const reduceMotion = useReducedMotion()
  const formatRef = useRef(format)
  formatRef.current = format
  const mv = useMotionValue(0)
  const text = useTransform(mv, v => formatRef.current(v))

  useEffect(() => {
    if (reduceMotion || !Number.isFinite(value)) {
      mv.set(value)
      return
    }
    const controls = animate(mv, value, { duration, ease: [0.16, 1, 0.3, 1] })
    return () => controls.stop()
  }, [value, duration, reduceMotion, mv])

  return (
    <>
      <span className="sr-only select-none">{format(value)}</span>
      <motion.span aria-hidden>{text}</motion.span>
    </>
  )
}
