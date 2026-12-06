import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "JamSync — Listen Together. Vibe Together.",
  description:
    "Real-time audio sharing and listening party platform powered by Spring Boot, LiveKit SFU, and WebRTC.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="font-sans min-h-screen bg-[#07080d] text-slate-100 antialiased studio-grid-bg">
        {children}
      </body>
    </html>
  );
}
