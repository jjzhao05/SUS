import { useEffect, useRef } from 'react'
import { drawThumbnail, THUMB_HEIGHT, THUMB_WIDTH } from '../lib/thumbnails.ts'
import { READY } from '../steps.ts'

function Thumbnail({ step }: { step: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const context = ref.current?.getContext('2d')
    if (!context) return
    const image = context.createImageData(THUMB_WIDTH, THUMB_HEIGHT)
    image.data.set(drawThumbnail(step))
    context.putImageData(image, 0, 0)
  }, [step])
  return <canvas ref={ref} width={THUMB_WIDTH} height={THUMB_HEIGHT} aria-hidden="true" />
}

export function HowItWorks() {
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title" className="section-title">
        How it works
      </h2>
      <ol>
        {READY.map(({ question, detail, art }, i) => (
          <li key={question} className="card">
            <Thumbnail step={art} />
            <div>
              <p className="how-step">
                <span className="how-number">{i + 1}</span>
              </p>
              <h3>{question}</h3>
              <p>{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
