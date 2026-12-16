import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./style.css";
import "./paper.css";

export const metadata: Metadata = {
  title: "Cortex · Knowledge library",
  description: "Connect notes and saved sources in private workspaces.",
  icons: { icon: "/static/mark.svg?v=fold" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
