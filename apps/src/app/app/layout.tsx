"use client"

import { usePathname } from "next/navigation"
import { CommandPalette } from "@/components/command-palette"
import { TunasProvider } from "@/components/tunas/provider"
import { AppHeader, TransactionProgress } from "@/components/tunas/shared"
import "@/components/tunas/transaction-ui.css"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const walkthrough = ['/app/demo', '/app/epoch'].includes(usePathname().replace(/\/$/, ''))
  const content = (
      <div className="tunas-app">
        <a className="tunas-skip" href="#tunas-main">Skip to content</a>
        <AppHeader />
        {!walkthrough && <CommandPalette />}
        <main id="tunas-main" tabIndex={-1}>{children}</main>
        {!walkthrough && <TransactionProgress />}
      </div>
  )
  return walkthrough ? content : <TunasProvider>{content}</TunasProvider>
}
