import './globals.css';
import React from 'react';

export const metadata = {
  title: '웹소설·콘티·숏폼 원스톱 스튜디오 v1.1',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
