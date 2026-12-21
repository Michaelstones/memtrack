import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MemTrack — Solana Meme Intelligence Terminal",
  description:
    "Live Solana & Pump.fun token scanner with RugCheck safety scoring, deduplicated webhook alerts, and quick-trade terminal links.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased bg-zinc-950 text-zinc-100">
        {children}
      </body>
    </html>
  );
}
