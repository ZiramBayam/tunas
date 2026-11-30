import type { Metadata } from 'next'
import { ExploreDemo } from '@/components/tunas/explore-demo'

export const metadata: Metadata = {
  title: 'Tunas · Withdrawal walkthrough',
  description: 'Follow a funded Uniswap v4 bid from a partial Lido withdrawal sale through final payout. No wallet required.',
}

export default function DemoPage() {
  return <ExploreDemo />
}
