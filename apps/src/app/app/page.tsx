import { CashOut } from "@/components/tunas/cash-out"
import { AlphaMarket } from "@/components/tunas/alpha-market"
import { isAlpha } from "@/lib/tunas/client"

export default function Page() {
  return isAlpha ? <AlphaMarket /> : <CashOut />
}
