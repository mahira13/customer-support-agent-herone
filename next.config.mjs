/** @type {import('next').NextConfig} */
const nextConfig = {
  // rules/*.md and data/*.json are read at runtime by the API routes
  // tests/results/*.json and FIXES.md are shown on the dashboard ("Testergebnisse")
  outputFileTracingIncludes: {
    "/api/**": ["./rules/**", "./data/**", "./tests/results/**"],
    "/fixes": ["./FIXES.md"],
  },
};
export default nextConfig;
