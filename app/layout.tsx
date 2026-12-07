import type { Metadata } from "next";
import { Inter, Sora } from "next/font/google";
import { Shell } from "./ui/shell";
import "./globals.css";

const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const head = Sora({ subsets: ["latin"], weight: ["600","700"], variable: "--font-head" });
export const metadata: Metadata = { title: "VoiceDesk AI", description: "Voice AI CRM operations" };
// Applies the saved theme before the first paint so the page does not flash.
const theme = `try{document.documentElement.dataset.theme=localStorage.getItem("voicedesk.theme")||(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${body.variable} ${head.variable}`} suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: theme }}/></head>
    <body><Shell/>{children}</body>
  </html>;
}
