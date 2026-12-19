import type { Metadata } from "next";

export const metadata: Metadata = { title: "Mayoi Wrapped" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
