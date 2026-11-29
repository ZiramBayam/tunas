"use client"

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { ArrowLeftRightIcon, WalletIcon, LandmarkIcon } from 'lucide-react'

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const { setTheme } = useTheme()
  useEffect(() => {
    const down = (event: KeyboardEvent) => { if (event.key === 'k' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); setOpen(value => !value) } }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [])
  return <CommandDialog open={open} onOpenChange={setOpen} title="Navigate Tunas" description="Find a page or change the theme"><Command><CommandInput placeholder="Search Tunas…" /><CommandList><CommandEmpty>No results.</CommandEmpty><CommandGroup heading="Pages">{[
    { label: 'Sell rights', href: '/app', icon: ArrowLeftRightIcon },
    { label: 'Claims', href: '/app/claims', icon: WalletIcon },
    { label: 'Reserve', href: '/app/reserve', icon: LandmarkIcon },
  ].map(item => <CommandItem key={item.href} onSelect={() => { setOpen(false); router.push(item.href) }}><item.icon className="mr-2 size-4" />{item.label}</CommandItem>)}</CommandGroup><CommandGroup heading="Theme">{[['Light', 'light'], ['Dark', 'dark'], ['System', 'system']].map(([label, theme]) => <CommandItem key={theme} onSelect={() => { setTheme(theme); setOpen(false) }}>{label}</CommandItem>)}</CommandGroup></CommandList></Command></CommandDialog>
}
