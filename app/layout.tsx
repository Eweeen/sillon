import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sillon — L’agenda du rap francophone",
  description: "Retrouve les sorties rap francophones, explore la discographie par année et programme tes rappels.",
  applicationName: "Sillon",
  appleWebApp: { capable: true, title: "Sillon", statusBarStyle: "black" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#141512" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="fr"><body>{children}</body></html>;
}
