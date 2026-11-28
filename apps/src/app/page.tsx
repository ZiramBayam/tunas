import type { Metadata } from "next";
import Landing from "@/components/landing/landing";

export const metadata: Metadata = {
  title: "Tunas · Cash out a portion",
  description: "Sell part of your Lido withdrawal right for WETH and keep your share of the actual payout.",
  openGraph: {
    title: "Tunas · Cash out a portion",
    description: "Sell part of your Lido withdrawal right for WETH and keep your share of the actual payout.",
    type: "website",
  },
};

export default function Home() {
  return <Landing />;
}
