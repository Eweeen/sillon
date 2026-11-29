import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Sillon — L’agenda du rap francophone", short_name: "Sillon",
    description: "Le calendrier des sorties du rap francophone.", lang: "fr", start_url: "/", scope: "/",
    display: "standalone", background_color: "#141512", theme_color: "#141512",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
