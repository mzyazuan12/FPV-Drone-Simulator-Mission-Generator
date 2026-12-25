import type { Metadata } from "next";
import { Suspense } from "react";

import Forge from "@/components/forge";

export const metadata: Metadata = { title: "SimForge workshop" };

export default function Page() {
  return <Suspense><Forge /></Suspense>;
}
