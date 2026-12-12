/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: '/',
          has: [
            {
              type: 'host',
              value: 'bot.kotera.or.kr',
            },
          ],
          destination: '/kotera-widget',
        },
      ],
    };
  },
};

export default nextConfig;
