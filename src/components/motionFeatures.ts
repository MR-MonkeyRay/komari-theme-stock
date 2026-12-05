// Loaded asynchronously by LazyMotion in main.tsx so animation and layout features stay out of the
// entry chunk. Row reordering and shared-element pills use layout animations, which require domMax.
export { domMax as default } from 'motion/react'
