import { CommandPalette } from "@/components/command-palette"
import { TunasProvider } from "@/components/tunas/provider"
import { AppHeader } from "@/components/tunas/shared"
import "@/components/tunas/transaction-ui.css"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <TunasProvider>
      <div className="tunas-app">
        <AppHeader />
        <CommandPalette />
        <main>{children}</main>
      </div>
    </TunasProvider>
  )
}
