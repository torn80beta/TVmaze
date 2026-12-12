import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { initializeTheme } from "./theme";

export const metadata: Metadata = {
  title: "TV Show Catalog",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initializeTheme }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
