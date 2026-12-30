/**
 * @file layout.tsx
 * @description Root layout component
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono } from "next/font/google";
import { GoogleAnalytics } from "@next/third-parties/google";
import "./globals.css";
import { defaultSiteUrl } from "@/lib/hostRouting";

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-plex"
});

export const metadata: Metadata = {
  metadataBase: new URL(defaultSiteUrl()),
  title: "0xterm",
  description: "Matrix-style Web3 Terminal Interface"
};

// viewport-fit=cover so safe-area insets apply on notched devices (issue #49).
// No maximumScale — pinch-zoom stays enabled.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content"
};

const GA_ID = process.env.NEXT_PUBLIC_GA_ID?.trim() || "";

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={plexMono.variable}>
      <body>
        {children}
        {GA_ID ? <GoogleAnalytics gaId={GA_ID} /> : null}
      </body>
    </html>
  );
}
