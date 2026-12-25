import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: false,
};

export default config;
