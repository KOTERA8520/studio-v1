import { NextRequest, NextResponse } from 'next/server';

export function middleware(req: NextRequest) {
  const host = (req.headers.get('host') || '').toLowerCase().split(':')[0];
  const { pathname } = req.nextUrl;

  if (host === 'bot.kotera.or.kr') {
    if (pathname === '/') {
      const url = req.nextUrl.clone();
      url.pathname = '/kotera-widget';
      return NextResponse.rewrite(url);
    }
    if (pathname === '/kotera-widget') {
      const url = req.nextUrl.clone();
      url.pathname = '/';
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
