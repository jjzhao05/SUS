import { STEPS } from '../steps.ts'

export function HowItWorks() {
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title" className="card-title">
        How it works
      </h2>
      <ol>
        {STEPS.map(({ question, detail }, i) => (
          <li key={question}>
            <span className="how-number" aria-hidden="true">
              {i + 1}
            </span>
            <h3>{question}</h3>
            <p>{detail}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
