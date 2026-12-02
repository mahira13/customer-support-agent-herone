import type { Metadata } from "next";
import "./globals.css";
import { brand } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Support-Agent · ${brand().displayName} (${brand().chip})`,
  description: `KI-Support-Agent mit Routing und Compliance-Check · ${brand().disclaimer}`,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
