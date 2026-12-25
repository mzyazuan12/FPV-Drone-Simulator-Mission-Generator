import "@fontsource-variable/archivo/standard.css";
import "./globals.css";

import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "SimForge",
  description: "Describe a drone race in plain English. SimForge lays out the course and flies it in a physics simulator.",
};

export const viewport: Viewport = { themeColor: "#000000", colorScheme: "dark" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
