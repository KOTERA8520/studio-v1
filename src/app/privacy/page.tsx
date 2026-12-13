import React from 'react';
import Link from 'next/link';

export const metadata = {
  title: '개인정보처리방침 | 엔스튜디오 (N-Studio)',
  description: '사단법인 한국기술개발협회가 운영하는 엔스튜디오 플랫폼의 개인정보처리방침입니다.',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 py-16 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-slate-900/80 border border-slate-800 rounded-2xl p-8 sm:p-10 shadow-xl">
        <div className="border-b border-slate-800 pb-6 mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">개인정보처리방침</h1>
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
          <p>
            사단법인 한국기술개발협회(이하 &quot;협회&quot;)는 「개인정보 보호법」 제30조에 따라 &apos;엔스튜디오
            (N-Studio, https://ai.kotera.or.kr)&apos; 플랫폼 이용자의 개인정보를 보호하고 권익을 보장하기 위하여
            다음과 같이 개인정보처리방침을 수립·공개합니다.
          </p>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">
              제1조 (개인정보의 처리 목적 및 자체 DB 미보유 원칙)
            </h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                플랫폼 운영기관인 협회는 <strong>별도의 자체 회원 데이터베이스(DB)를 일체 구축·저장하지 않으며</strong>,
                Google OAuth 인증을 통한 최소한의 세션 식별 및 출판파트너사의 유료 상품 발송·결제 연동을 위해서만
                개인정보를 처리합니다.
              </li>
              <li>
                구체적인 처리 목적은 다음과 같습니다.
                <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-slate-400">
                  <li>
                    <strong>Google 계정 연동 로그인:</strong> 이용자 본인 식별 및 엔스 포인트 충전 연동
                  </li>
                  <li>
                    <strong>유료 결제 및 디지털 상품 발송 지원:</strong> 출판상점 전자책 구매 시 인증번호 이메일
                    발송, 신용카드 결제요청(카카오톡) 전송, 무통장입금 확인
                  </li>
                </ul>
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제2조 (처리하는 개인정보의 항목)</h2>
            <p className="mb-2">
              협회는 별도 회원가입 절차 없이 아래 최소 항목만을 인증 및 결제 시점에만 처리합니다.
            </p>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                <strong>Google 로그인 연동 시:</strong> Google 계정 이메일 주소, 프로필 식별값(OIDC 토큰 기반 일시
                식별)
              </li>
              <li>
                <strong>유료 결제(출판상점 구매 및 엔스 포인트 충전) 시:</strong> 성명(또는 입금자명),
                휴대전화번호(결제요청 발송 및 입금 확인용), 이메일 주소(전자책 인증번호 발송용), 결제 승인 내역
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">
              제3조 (개인정보의 제3자 제공 및 출판파트너사 연동)
            </h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>협회는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.</li>
              <li>
                다만, 이용자가 출판상점에서 특정 출판파트너사(엔스튜디오 등 제휴 출판·교육 사업자)의 유료 저작물을
                구매하거나 포인트를 충전하는 경우에 한하여,{' '}
                <strong>
                  상품 발송(인증번호 전송), 결제 정산 및 고객 상담(환불 등) 이행을 위해 필요한 최소한의 정보(성명,
                  연락처, 이메일, 구매내역)
                </strong>
                가 해당 출판파트너사 및 결제대행사에 제공됩니다.
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제4조 (개인정보의 보유 및 이용기간)</h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                협회는 별도의 회원 DB를 운영하지 않으므로 무료 서비스 이용자의 개인정보를 서버에 영구 보관하지
                않습니다.
              </li>
              <li>
                유료 결제가 발생한 경우, 거래 당사자인 출판파트너사 및 관련 법령(「전자상거래 등에서의 소비자보호에
                관한 법률」, 「국세기본법」)에 따라 아래 기간 동안 거래 기록이 보존됩니다.
                <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-slate-400">
                  <li>계약 또는 청약철회 등에 관한 기록: 5년</li>
                  <li>대금결제 및 재화 등의 공급에 관한 기록: 5년</li>
                  <li>소비자의 불만 또는 분쟁처리에 관한 기록: 3년</li>
                </ul>
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">
              제5조 (정보주체의 권리·의무 및 행사방법)
            </h2>
            <ol className="list-decimal list-inside space-y-2">
              <li>
                이용자는 언제든지 Google 계정 설정에서 &apos;엔스튜디오&apos; 앱의 연결(액세스 권한)을 해제할 수
                있습니다.
              </li>
              <li>
                플랫폼의 기술적 무결성 정책에 따라 시스템 내에서 회원정보나 포인트 내역의 임의 수정·조작은 불가하며,
                결제 내역 조회 및 법령상 보존 정보에 대한 열람·삭제·정정 요구는 아래 문의처를 통해 접수하실 수
                있습니다.
              </li>
            </ol>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">제6조 (개인정보의 안전성 확보조치)</h2>
            <p>
              협회는 별도 회원 DB를 보유하지 않는 무저장(Stateless) 기반 설계를 채택하여 개인정보 유출 위험을
              원천적으로 차단하고 있으며, 전 구간 SSL/TLS 암호화 통신(HTTPS)을 적용하고 있습니다.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-400 mb-2">
              제7조 (개인정보 보호책임자 및 문의처)
            </h2>
            <ul className="list-disc list-inside space-y-1 text-slate-300">
              <li>
                <strong>플랫폼 운영기관:</strong> 사단법인 한국기술개발협회
              </li>
              <li>
                <strong>플랫폼 주소:</strong> https://ai.kotera.or.kr
              </li>
              <li>
                <strong>문의 이메일:</strong> kotera8520@gmail.com (또는 noah@kotera.or.kr)
              </li>
            </ul>
            <p className="text-xs text-slate-400 mt-2">
              ※ 개별 출판·교육 저작물의 환불 및 콘텐츠 문의는 해당 상품 상세페이지에 표기된 각 출판파트너사 고객센터를
              통해 직접 처리됩니다.
            </p>
          </section>

          <section className="pt-4 border-t border-slate-800 text-slate-400 text-sm">
            <p>
              <strong>부칙:</strong> 본 개인정보처리방침은 2026년 12월 13일부터 적용됩니다.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
