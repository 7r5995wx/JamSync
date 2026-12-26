import type { Metadata } from "next";
import { DM_Sans, Instrument_Serif, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700"],
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["400"],
  style: ["normal", "italic"],
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "JamSync — Listen Together. Vibe Together.",
  description:
    "Hi-fi real-time browser-tab audio console and synchronized listening lounge powered by low-latency stereo Opus WebRTC.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${dmSans.variable} ${instrumentSerif.variable} ${ibmPlexMono.variable}`}>
      <body className="min-h-screen bg-[#101214] font-sans text-[#F2EDE2] antialiased selection:bg-[#DF9E42] selection:text-[#111315]">
        {children}
      </body>
    </html>
  );
}
