import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GifAk — X (Twitter) GIF'lerini WhatsApp Sticker'a Çevir",
  description:
    "X (Twitter) gönderi bağlantısını yapıştır; GIF, kısa video veya fotoğrafı anında 512×512 WhatsApp sticker (.webp) olarak hazırla.",
  openGraph: {
    title: "GifAk — X'ten WhatsApp Sticker Oluştur",
    description:
      "X linkini yapıştır, anında 512×512 (<500 KB) hareketli WhatsApp sticker'ı al.",
    type: "website",
    locale: "tr_TR",
  },
};

export const viewport: Viewport = {
  themeColor: "#128C4A",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="studio-canvas antialiased selection:bg-[#128C4A] selection:text-white">
        {children}
      </body>
    </html>
  );
}
