import type { Metadata } from "next";
import "./globals.css";

import { withBasePath } from "@/lib/base-path";

export const metadata: Metadata = {
  title: "ScholarView",
  description: "Distributed peer review and discussion app on AT Protocol",
  // src/app/favicon.ico is emitted automatically by Next.js as the ICO fallback.
  icons: {
    // Metadata icon URLs are not basePath-aware; prefix for GitHub Pages subpaths.
    icon: [{ url: withBasePath("/favicon.svg"), type: "image/svg+xml", sizes: "any" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
