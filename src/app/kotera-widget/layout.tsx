import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'AI기업R&D지도사 도우미 | (사)한국기술개발협회',
  description:
    '『정책자금 핵심전략』 기반 정책자금·R&D기획·기업R&D지도사 교육연수 실시간 AI 상담',
  openGraph: {
    title: 'AI기업R&D지도사 도우미 | (사)한국기술개발협회',
    description:
      '정부 R&D 출연금, 정책금융(K값·CCRS), 매칭펀딩 R&D 기획지원사업 실시간 AI 상담',
  },
};

export default function KoteraWidgetLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
