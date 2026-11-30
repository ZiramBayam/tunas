import { CommandPalette } from "@/components/command-palette"
import { TunasProvider } from "@/components/tunas/provider"
import { AppHeader, TransactionProgress } from "@/components/tunas/shared"
import "@/components/tunas/transaction-ui.css"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <TunasProvider>
      <div className="tunas-app">
        <a className="tunas-skip" href="#tunas-main">Skip to content</a>
        <AppHeader />
        <CommandPalette />
        <main id="tunas-main" tabIndex={-1}>{children}</main>
        <TransactionProgress />
      </div>
    </TunasProvider>
  )
}
