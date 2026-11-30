"use client"

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { DisplayAmount, Terms } from './shared'

const steps = [
  { title: 'Sample withdrawal', payment: 'Estimated WETH from the sample bid', next: 'See example review' },
  { title: 'Review the example', payment: 'Minimum WETH in this example', next: 'Show example result' },
  { title: 'Example result', payment: 'Example payment if the sale confirms' },
]

export function ExploreDemo() {
  const [index, setIndex] = useState(0)
  const title = useRef<HTMLHeadingElement>(null)
  const step = steps[index]
  function advance(value: number) {
    setIndex(value)
    title.current?.focus()
  }

  return <div className="tunas-frame tunas-page tunas-sell-page">
    <h1 className="tunas-page-title">Explore demo</h1>
    <section className="tunas-paper-ticket tunas-sale-card">
      <p className="text-sm text-muted-foreground">Example · No wallet needed</p>
      <h2 ref={title} tabIndex={-1} className="tunas-section-title">{step.title}</h2>
      <div className="grid gap-2">
        <DisplayAmount value="0.000398" unit="WETH" />
        <p className="text-sm text-muted-foreground">{step.payment}</p>
      </div>
      <Terms rows={[
        ['You sell', '0.0004 of 0.002 units'],
        ['You keep', '80% of the original request'],
      ]} />
      {step.next ? <Button className="tunas-first-action" onClick={() => advance(index + 1)}>{step.next}</Button>
        : <Link className="tunas-first-action tunas-action-link" href="/app">Back to Sell rights</Link>}
      {index > 0 && step.next && <Button variant="ghost" onClick={() => advance(index - 1)}>Back</Button>}
      <p className="text-sm text-muted-foreground">Your wallet won’t open in this example.</p>
    </section>
  </div>
}
