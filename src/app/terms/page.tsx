import React from 'react';
import Link from 'next/link';

export const metadata = {
  title: '서비스 이용약관 | 엔스튜디오 (N-Studio)',
  description: '사단법인 한국기술개발협회가 운영하는 엔스튜디오 플랫폼의 서비스 이용약관입니다.',
};

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 py-16 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-slate-900/80 border border-slate-800 rounded-2xl p-8 sm:p-10 shadow-xl">
        <div className="border-b border-slate-800 pb-6 mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">엔스튜디오 서비스 이용약관</h1>
            <p className="text-sm text-slate-400 mt-2">시행일자: 2026년 12월 13일</p>
          </div>
          <Link
            href="/"
            className="text-sm px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
          >
            홈으로
          </Link>
        </div>

        <div className="space-y-8 text-sm sm:text-base leading-relaxed text-slate-300">
          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제1조 (목적)</h2>
            <p>
              본 약관은 사단법인 한국기술개발협회(이하 &quot;협회&quot;)가 구축·운영하는 AI 콘텐츠 자동 생성 전산
              플랫폼 &apos;엔스튜디오(N-Studio, https://ai.kotera.or.kr, 이하 &quot;플랫폼&quot;)&apos;의 이용 조건 및
              절차, 플랫폼 운영자인 협회와 출판·콘텐츠 사업 제휴사(이하 &quot;출판파트너사&quot;), 그리고 이용자 간의
              권리·의무 및 책임범위를 규정함을 목적으로 합니다.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제2조 (플랫폼의 구조 및 역할 분담)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                <strong>협회의 역할 (기술 플랫폼 제공):</strong> 협회는 텍스트·이미지·동영상 자동 생성 AI 전산
                플랫폼을 구축하고, 이용자에게 기본 AI 제작 기능을 <strong>전면 무료</strong>로 제공하며 시스템 안정성
                및 계정 연동을 관리합니다. 협회는 출판업 라이선스를 보유하지 않은 기술 플랫폼 운영기관으로서 개별
                저작물의 출판·유통 당사자가 아닙니다.
              </li>
              <li>
                <strong>출판파트너사의 역할 (전자출판 및 유료 콘텐츠 공급):</strong> 플랫폼 내 &apos;출판상점&apos;을
                통한 웹소설, 웹툰, 숏폼영상, 자기계발 저작물, 교육교재 및 교육영상 등 전자출판물의 발행·판매 및 유료
                기능(엔스 포인트 충전 등)의 사업적 운영은 협회와 플랫폼 이용 및 사업제휴 계약을 체결한 적법한
                전자출판·콘텐츠 사업자(엔스튜디오 등 각 제휴사)가 독립적인 주체로서 수행합니다.
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제3조 (무료 이용 원칙 및 유료 결제 항목)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>플랫폼의 기본 AI 생성 도구는 모든 이용자에게 무료로 제공됩니다.</li>
              <li>
                유료 결제는 다음 각 호에 해당하는 경우에 한하여 진행되며, 각 유료 항목의 판매 및 공급 주체는 해당
                상품·서비스에 명시된 출판파트너사입니다.
                <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-slate-400">
                  <li>
                    <strong>출판상점 상품 구매:</strong> 출판파트너사가 등록·발행한 전자책, 웹툰, 교육콘텐츠 등
                    디지털 저작물 구매
                  </li>
                  <li>
                    <strong>엔스(N&apos;s) 포인트 충전:</strong> 유료 저작물 열람 또는 심화 기능을 이용하기 위한 전용
                    포인트 충전
                  </li>
                </ul>
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제4조 (계정 연동 및 데이터 무결성 원칙)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                본 플랫폼은 별도의 자체 회원 데이터베이스(DB)를 구축·운영하지 않으며, Google 계정 연동(Google
                OAuth)을 통해 이용자를 식별합니다.
              </li>
              <li>
                시스템 보안 및 데이터 무결성 보장을 위하여, 협회·출판파트너사·이용자 모두 플랫폼 내에서 회원정보나
                충전된 엔스 포인트를 임의로 수정·조작할 수 없습니다.
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제5조 (유료 결제, 환불 및 책임의 귀속)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                출판상점 상품 구매 및 엔스 포인트 충전에 따른 대금 결제, 전자책 인증번호 발송, 청약철회(환불) 및
                저작물 내용에 관한 민원·법적 책임은 해당 저작물 및 상품을 공급·판매하는{' '}
                <strong>각 출판파트너사</strong>에 귀속됩니다.
              </li>
              <li>
                전자책 등 디지털 콘텐츠는 구매 완료 후 인증번호 발송 또는 열람·다운로드가 개시된 경우
                「전자상거래 등에서의 소비자보호에 관한 법률」에 따라 청약철회가 제한될 수 있습니다.
              </li>
              <li>
                협회는 전산 플랫폼의 기술적 제공자로서 시스템 오류나 접속 장애의 복구에 최선을 다하며, 협회의 고의
                또는 중대한 과실로 인한 시스템 장애가 아닌 한 출판파트너사와 이용자 간에 발생한 개별 저작물 거래 및
                콘텐츠 내용에 대하여는 책임을 지지 않습니다.
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제6조 (이용자의 의무 및 저작권 보호)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                이용자는 플랫폼 내 유료 저작물 및 출판파트너사의 콘텐츠를 무단 복제·배포·전송하거나 영리 목적으로
                재판매하여서는 안 됩니다.
              </li>
              <li>
                이용자가 플랫폼의 무료 AI 도구를 활용하여 직접 창작한 결과물의 활용에 관한 책임은 이용자 본인에게
                있으며, 타인의 지식재산권이나 관련 법령을 침해하여서는 안 됩니다.
              </li>
            </ol>
          </section>

          <section className="pt-4 border-t border-slate-800 text-slate-400 text-sm">
            <p>
              <strong>부칙:</strong> 본 약관은 2026년 12월 13일부터 시행합니다.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
