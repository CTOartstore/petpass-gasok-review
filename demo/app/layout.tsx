import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FDM 반려동물 민증 Pet Pass · GASOK MVP",
  description: "FDM 슈퍼앱의 반려동물 기록을 보호자 동의로 새 병원에서 검증하는 GIWA MVP 데모입니다.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
