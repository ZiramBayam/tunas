import { CommandPalette } from "@/components/command-palette"
import { TunasProvider } from "@/components/tunas/provider"
import { AppHeader } from "@/components/tunas/shared"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <TunasProvider>
      <AppHeader />
      <CommandPalette />
      <main className="flex flex-1 flex-col">{children}</main>
    </TunasProvider>
  )
}
